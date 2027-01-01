// Purpose: Verify PostgreSQL Identity workflows for Google subject binding, OTP attempts, roles, password resets and Mod bootstrap.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for the Identity bounded context.</summary>
public sealed class IdentityWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Only the initiating session can bind the OTP, preserving account ownership and login methods.</summary>
    [PostgresFact]
    public async Task EmailLinkIsSessionBoundAndPreservesIdentity()
    {
        await using var scope = services.CreateAsyncScope();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();
        var first = (await sessions.LoginZaloAsync("email-link", "Member", "browser", default))!;
        var other = (await sessions.LoginZaloAsync("email-link", "Member", "phone", default))!;
        const string email = "test-link@gmail.com";
        VerificationCode? sent = null;
        await verification.RequestEmailLinkAsync(first.AccountId, first.Id, email,
            (otp, _) => { sent = otp; return Task.CompletedTask; }, default);
        Assert.True(sent!.IsEmailLink);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmEmailLinkAsync(other.AccountId, other.Id, email, sent.Code, null, default));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, sent.Code, null, false));
        var linked = await verification.ConfirmEmailLinkAsync(first.AccountId, first.Id, email, sent.Code, "SecureTest!42", default);
        Assert.Equal(first.AccountId, linked.Id);
        Assert.Equal(email, linked.Email);
        Assert.True(linked.HasPassword);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmEmailLinkAsync(first.AccountId, first.Id, email, sent.Code, null, default));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            accounts.LinkGoogleAsync(linked.Id, "google-link", "other@gmail.com", default));
        await accounts.LinkGoogleAsync(linked.Id, "google-link", email, default);
        Assert.Equal(linked.Id, (await sessions.LoginGoogleAsync("google-link", email, "Member", true, "google", default))!.AccountId);
        Assert.Equal(linked.Id, (await sessions.LoginAsync(email, "SecureTest!42", false))!.AccountId);
        Assert.Equal(linked.Id, (await sessions.LoginZaloAsync("email-link", "Member", "again", default))!.AccountId);
    }

    /// <summary>Telegram accounts cannot take an existing address or reuse exhausted codes.</summary>
    [PostgresFact]
    public async Task TelegramEmailLinkRejectsTakenAddressesAndExhaustedCodes()
    {
        await using var scope = services.CreateAsyncScope();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var user = (await sessions.LoginTelegramAsync("716234", "Member", "phone", default))!;
        const string taken = "existing-link@gmail.com";
        await sessions.LoginGoogleAsync("already-linked", taken, "Existing", true, "browser", default);
        VerificationCode? sent = null;
        Task Deliver(VerificationCode otp, CancellationToken _) { sent = otp; return Task.CompletedTask; }
        await verification.RequestEmailLinkAsync(user.AccountId, user.Id, taken, Deliver, default);
        Assert.Null(sent);
        const string email = "new-link@example.com";
        await verification.RequestEmailLinkAsync(user.AccountId, user.Id, email, Deliver, default);
        var wrong = sent!.Code == "123456" ? "123457" : "123456";
        for (var i = 0; i < 3; i++)
            await Assert.ThrowsAsync<IdentityRuleException>(() =>
                verification.ConfirmEmailLinkAsync(user.AccountId, user.Id, email, wrong, null, default));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmEmailLinkAsync(user.AccountId, user.Id, email, sent.Code, null, default));
    }

    /// <summary>Verifies Google login binds verified subjects and rejects conflicting identities.</summary>
    [PostgresFact]
    public async Task GoogleLoginBindsVerifiedSubjectAndRejectsConflictingIdentities()
    {
        await using var scope = services.CreateAsyncScope();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        const string email = "user@gmail.com";
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            sessions.LoginGoogleAsync("one", email, "User", false, "browser", default));
        var first = await sessions.LoginGoogleAsync("one", email, "User", true, "browser", default);
        Assert.NotNull(first);
        Assert.Null(await sessions.LoginGoogleAsync("two", email, "User", true, "browser", default));
        var next = await sessions.LoginGoogleAsync("one", "changed@gmail.com", "User", true, "browser", default);
        Assert.Equal(first.AccountId, next!.AccountId);
        Assert.NotEqual(first.Id, next.Id);
    }

    /// <summary>Verifies the third incorrect OTP attempt permanently invalidates the challenge.</summary>
    [PostgresFact]
    public async Task ThirdIncorrectOtpAttemptInvalidatesTheChallenge()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var challenge = await verification.RequestCodeAsync("otp-attempts@example.com", "OTP", "PumoTest!2026", false, default);
        var wrongCode = challenge!.Code == "000000" ? "111111" : "000000";
        for (var attempt = 0; attempt < 3; attempt++)
        {
            await Assert.ThrowsAsync<IdentityRuleException>(() =>
                verification.ConfirmCodeAsync(challenge.Email, wrongCode, null, false, default));
        }

        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(challenge.Email, challenge.Code, null, false, default));
    }

    /// <summary>Verifies User and Mod role codes authorize only matching portals and lock revokes sessions.</summary>
    [PostgresFact]
    public async Task AccountRoleCodesRoundTripAndAuthorizeOnlyMatchingSessions()
    {
        Guid userId;
        Guid modId;
        await using (var setup = services.CreateAsyncScope())
        {
            var verification = setup.ServiceProvider.GetRequiredService<VerificationService>();
            var userCode = await verification.RequestCodeAsync("role-user@example.com", "User role", "PumoTest!2026", false, default);
            var modCode = await verification.RequestCodeAsync("role-mod@example.com", "Mod role", "PumoTest!2026", false, default);
            var userAccount = await verification.ConfirmCodeAsync(userCode!.Email, userCode.Code, null, false, default);
            var modAccount = await verification.ConfirmCodeAsync(modCode!.Email, modCode.Code, null, false, default);
            userId = userAccount.Id;
            modId = modAccount.Id;
            var db = setup.ServiceProvider.GetRequiredService<IdentityDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"""UPDATE identity.accounts SET "Role" = 'Mod' WHERE "Id" = {modId}""");
        }

        await using var scope = services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<SessionService>();
        Assert.Null(await service.LoginAsync("role-user@example.com", "PumoTest!2026", true, default));
        Assert.Null(await service.LoginAsync("role-mod@example.com", "PumoTest!2026", false, default));
        var user = await service.LoginAsync("role-user@example.com", "PumoTest!2026", false, default);
        var mod = await service.LoginAsync("role-mod@example.com", "PumoTest!2026", true, default);
        Assert.Equal("User", user!.Role);
        Assert.Equal("Mod", mod!.Role);
        Assert.True(await service.IsActiveAsync(userId, user.Id, "User", default));
        Assert.False(await service.IsActiveAsync(userId, user.Id, "Mod", default));
        Assert.False(await service.IsActiveAsync(userId, user.Id, "Unknown", default));
        Assert.True(await service.IsActiveAsync(modId, mod.Id, "Mod", default));
        Assert.Equal(userId, Assert.Single(await scope.ServiceProvider.GetRequiredService<ModerationService>().SearchAsync("role-", default)).Id);
        Assert.True((await scope.ServiceProvider.GetRequiredService<ModerationService>().SetLockAsync(modId, userId, true, "Kiểm tra tài khoản", default)).Locked);
        Assert.False(await service.IsActiveAsync(userId, user.Id, "User", default));
    }

    /// <summary>Verifies changing and resetting passwords each revoke all existing sessions.</summary>
    [PostgresFact]
    public async Task ChangingAndResettingPasswordEachRevokeExistingSessions()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();
        const string email = "recovery@example.com";
        const string original = "Original!2026";
        const string changed = "Changed!2026";
        const string recovered = "Recovered!2026";

        var registration = await verification.RequestCodeAsync(email, "Recovery", original, false, default);
        var account = await verification.ConfirmCodeAsync(email, registration!.Code, null, false, default);
        var first = await sessions.LoginAsync(email, original, false, default);
        Assert.NotNull(first);

        await accounts.ChangePasswordAsync(account.Id, original, changed, default);
        Assert.False(await sessions.IsActiveAsync(account.Id, first.Id, first.Role, default));
        Assert.Null(await sessions.LoginAsync(email, original, false, default));
        var second = await sessions.LoginAsync(email, changed, false, default);
        Assert.NotNull(second);

        var reset = await verification.RequestCodeAsync(email, null, null, true, default);
        await verification.ConfirmCodeAsync(email, reset!.Code, recovered, true, default);
        Assert.False(await sessions.IsActiveAsync(account.Id, second.Id, second.Role, default));
        Assert.Null(await sessions.LoginAsync(email, changed, false, default));
        Assert.NotNull(await sessions.LoginAsync(email, recovered, false, default));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, reset.Code, recovered, true, default));
    }

    /// <summary>Verifies bootstrap Moderator seeding is idempotent and never promotes an existing User account.</summary>
    [PostgresFact]
    public async Task EnsureBootstrapModeratorSeedsModAccountIdempotentlyWithoutPromotingExistingUser()
    {
        await using var scope = services.CreateAsyncScope();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();

        var first = await moderation.EnsureBootstrapModeratorAsync("mod@pumo.vn", "PumoMod!2026", "Quản trị viên Pumo", default);
        var second = await moderation.EnsureBootstrapModeratorAsync("MOD@pumo.vn", "OtherPass!2026", "Quản trị viên Pumo", default);
        Assert.NotNull(first);
        Assert.Equal("Mod", first.Role);
        Assert.Equal(first.Id, second?.Id);
        Assert.NotNull(await sessions.LoginAsync("mod@pumo.vn", "PumoMod!2026", true, default));

        var userChallenge = await verification.RequestCodeAsync("member@pumo.vn", "Member", "PumoTest!2026", false, default);
        await verification.ConfirmCodeAsync("member@pumo.vn", userChallenge!.Code, null, false, default);
        Assert.Null(await moderation.EnsureBootstrapModeratorAsync("member@pumo.vn", "PumoMod!2026", "Not Mod", default));
    }

    /// <summary>TC-004..TC-008 (FR-1-02): new-device alert, uniform login failure, temporary lockout, OTP reset recovery and Mod lock.</summary>
    [PostgresFact]
    public async Task EmailLoginFlowCoversNewDeviceUniformFailureLockoutResetAndModLock()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var notifications = scope.ServiceProvider.GetRequiredService<NotificationService>();
        const string password = "PumoTest!2026";
        const string wrong = "Wrong!Password1";
        const string deviceA = "aaaaaaaabbbbbbbbccccccccdddddddd";
        const string deviceB = "11111111222222223333333344444444";

        async Task<AccountSummary> RegisterAsync(string email)
        {
            var challenge = await verification.RequestCodeAsync(email, "FR102", password, false, default);
            return await verification.ConfirmCodeAsync(email, challenge!.Code, null, false, default);
        }

        // TC-004: the first device gives no alert; a different device gives exactly one new-device notification.
        var userA = await RegisterAsync("fr102-a@example.com");
        Assert.NotNull(await sessions.LoginAsync("fr102-a@example.com", password, false, default, deviceA));
        Assert.DoesNotContain(await notifications.ListAsync(userA.Id, 20, 0, default), n => n.Kind == NotificationKinds.NewDevice);
        Assert.NotNull(await sessions.LoginAsync("fr102-a@example.com", password, false, default, deviceB));
        Assert.Single(await notifications.ListAsync(userA.Id, 20, 0, default), n => n.Kind == NotificationKinds.NewDevice);

        // TC-005: four wrong passwords fail like an unknown email and the fifth attempt with the right password still succeeds.
        Assert.Null(await sessions.LoginAsync("fr102-nobody@example.com", wrong, false, default));
        for (var attempt = 0; attempt < 4; attempt++)
        {
            Assert.Null(await sessions.LoginAsync("fr102-a@example.com", wrong, false, default));
        }

        Assert.NotNull(await sessions.LoginAsync("fr102-a@example.com", password, false, default));

        // TC-006: five wrong passwords start the 15-minute lock; the right password is then refused with the lock message.
        var userB = await RegisterAsync("fr102-b@example.com");
        var activeSession = await sessions.LoginAsync("fr102-b@example.com", password, false, default);
        Assert.NotNull(activeSession);
        for (var attempt = 0; attempt < 5; attempt++)
        {
            Assert.Null(await sessions.LoginAsync("fr102-b@example.com", wrong, false, default));
        }

        var locked = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            sessions.LoginAsync("fr102-b@example.com", password, false, default));
        Assert.Equal("Tài khoản tạm thời bị khóa 15 phút do nhập sai mật khẩu quá nhiều lần.", locked.Message);

        // TC-007: OTP password reset lifts the temporary lock at once and revokes the old session.
        var reset = await verification.RequestCodeAsync("fr102-b@example.com", null, null, true, default);
        await verification.ConfirmCodeAsync("fr102-b@example.com", reset!.Code, "Recovered!2026", true, default);
        Assert.False(await sessions.IsActiveAsync(userB.Id, activeSession!.Id, activeSession.Role, default));
        Assert.NotNull(await sessions.LoginAsync("fr102-b@example.com", "Recovered!2026", false, default));

        // TC-008: a User locked by a Moderator cannot sign in again.
        var mod = await moderation.EnsureBootstrapModeratorAsync("fr102-mod@pumo.vn", "PumoMod!2026", "FR102 Mod", default);
        await moderation.SetLockAsync(mod!.Id, userB.Id, true, "Khóa kiểm thử", default);
        Assert.Null(await sessions.LoginAsync("fr102-b@example.com", "Recovered!2026", false, default));
    }
}
