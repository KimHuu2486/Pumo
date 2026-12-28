// Purpose: PostgreSQL regression tests for issue #110 Identity hardening (lockout oracle, reset eligibility, OTP data wipe, atomic device label).
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Regression tests for the Identity hardening port (#110).</summary>
public sealed class IdentityHardeningTests : PostgresWorkflowTests
{
    private const string Password = "PumoTest!2026";

    /// <summary>Wrong passwords during an active temporary lockout return null and never extend LockoutUntil.</summary>
    [PostgresFact]
    public async Task WrongPasswordDuringTemporaryLockoutReturnsNullAndDoesNotExtendLock()
    {
        const string email = "t110-lock@example.com";
        await using (var setup = services.CreateAsyncScope())
        {
            var verification = setup.ServiceProvider.GetRequiredService<VerificationService>();
            var challenge = await verification.RequestCodeAsync(email, "T110 Lock", Password, false, default);
            await verification.ConfirmCodeAsync(email, challenge!.Code, null, false, default);
            var sessions = setup.ServiceProvider.GetRequiredService<SessionService>();
            for (var attempt = 0; attempt < Account.MaxFailedLoginAttempts; attempt++)
            {
                Assert.Null(await sessions.LoginAsync(email, "Wrong!Password1", false, default));
            }
        }

        DateTimeOffset? lockedUntil;
        await using (var read = services.CreateAsyncScope())
        {
            var db = read.ServiceProvider.GetRequiredService<IdentityDbContext>();
            lockedUntil = (await db.Accounts.AsNoTracking().SingleAsync(x => x.Email == email)).LockoutUntil;
        }

        Assert.NotNull(lockedUntil);
        await using (var probe = services.CreateAsyncScope())
        {
            var sessions = probe.ServiceProvider.GetRequiredService<SessionService>();
            Assert.Null(await sessions.LoginAsync(email, "Wrong!Password2", false, default));
            Assert.Null(await sessions.LoginAsync(email, "Wrong!Password3", false, default));
            await Assert.ThrowsAsync<IdentityRuleException>(() => sessions.LoginAsync(email, Password, false, default));
        }

        await using var verify = services.CreateAsyncScope();
        var after = (await verify.ServiceProvider.GetRequiredService<IdentityDbContext>()
            .Accounts.AsNoTracking().SingleAsync(x => x.Email == email)).LockoutUntil;
        Assert.Equal(lockedUntil, after);
    }

    /// <summary>Device and account lockouts persist across requests and are both cleared by OTP recovery.</summary>
    [PostgresFact]
    public async Task DeviceLockoutPersistsIndependentlyUntilOtpRecovery()
    {
        const string email = "device-lock@example.com";
        const string deviceId = "home";
        Guid accountId;
        await using (var setup = services.CreateAsyncScope())
        {
            var verification = setup.ServiceProvider.GetRequiredService<VerificationService>();
            var registration = await verification.RequestCodeAsync(email, "Owner", Password, false);
            accountId = (await verification.ConfirmCodeAsync(email, registration!.Code, null, false)).Id;
            var sessions = setup.ServiceProvider.GetRequiredService<SessionService>();
            Assert.NotNull(await sessions.LoginAsync(email, Password, false, deviceId: deviceId));
        }

        for (var i = 0; i < Account.MaxFailedLoginAttempts; i++)
        {
            await using var attempt = services.CreateAsyncScope();
            var sessions = attempt.ServiceProvider.GetRequiredService<SessionService>();
            Assert.Null(await sessions.LoginAsync(email, "Wrong!2026", false, deviceId: deviceId));
        }

        await using (var check = services.CreateAsyncScope())
        {
            var db = check.ServiceProvider.GetRequiredService<IdentityDbContext>();
            var device = await db.KnownDevices.AsNoTracking().SingleAsync(x => x.AccountId == accountId);
            Assert.Equal(5, device.FailedLoginAttempts);
            Assert.NotNull(device.LockoutUntil);
            Assert.Equal(0, (await db.Accounts.AsNoTracking().SingleAsync(x => x.Id == accountId)).FailedLoginAttempts);
            var sessions = check.ServiceProvider.GetRequiredService<SessionService>();
            await Assert.ThrowsAsync<IdentityRuleException>(() => sessions.LoginAsync(email, Password, false, deviceId: deviceId));
            for (var i = 0; i < Account.MaxFailedLoginAttempts; i++)
            {
                Assert.Null(await sessions.LoginAsync(email, "Wrong!2026", false));
            }
        }

        await using (var recovery = services.CreateAsyncScope())
        {
            var db = recovery.ServiceProvider.GetRequiredService<IdentityDbContext>();
            Assert.NotNull((await db.Accounts.AsNoTracking().SingleAsync(x => x.Id == accountId)).LockoutUntil);
            var verification = recovery.ServiceProvider.GetRequiredService<VerificationService>();
            var reset = await verification.RequestCodeAsync(email, null, null, true);
            await verification.ConfirmCodeAsync(email, reset!.Code, "Recovered!2026", true);
        }

        await using var read = services.CreateAsyncScope();
        var persisted = read.ServiceProvider.GetRequiredService<IdentityDbContext>();
        var account = await persisted.Accounts.SingleAsync(x => x.Id == accountId);
        var browser = await persisted.KnownDevices.SingleAsync(x => x.AccountId == accountId);
        Assert.Equal(0, account.FailedLoginAttempts);
        Assert.Null(account.LockoutUntil);
        Assert.Equal(0, browser.FailedLoginAttempts);
        Assert.Null(browser.LockoutUntil);
    }

    /// <summary>Password-reset OTP requests are silently ignored for Moderator and locked User accounts.</summary>
    [PostgresFact]
    public async Task PasswordResetRequestIsIgnoredForModeratorAndLockedUser()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var mod = await moderation.EnsureBootstrapModeratorAsync("t110mod@pumo.vn", "PumoMod!2026", "T110 Mod", default);
        var challenge = await verification.RequestCodeAsync("t110-locked@example.com", "T110 Locked", Password, false, default);
        var user = await verification.ConfirmCodeAsync("t110-locked@example.com", challenge!.Code, null, false, default);

        Assert.Null(await verification.RequestCodeAsync("t110mod@pumo.vn", null, null, true, default));
        Assert.NotNull(await verification.RequestCodeAsync("t110-locked@example.com", null, null, true, default));
        await moderation.SetLockAsync(mod!.Id, user.Id, true, "Khóa kiểm thử", default);
        Assert.Null(await verification.RequestCodeAsync("t110-locked@example.com", null, null, true, default));
    }

    /// <summary>A reset OTP issued before the account was locked cannot be confirmed afterwards.</summary>
    [PostgresFact]
    public async Task ResetConfirmationFailsWhenAccountWasLockedAfterIssue()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var mod = await moderation.EnsureBootstrapModeratorAsync("t110mod2@pumo.vn", "PumoMod!2026", "T110 Mod 2", default);
        var registration = await verification.RequestCodeAsync("t110-late@example.com", "T110 Late", Password, false, default);
        var user = await verification.ConfirmCodeAsync("t110-late@example.com", registration!.Code, null, false, default);
        var reset = await verification.RequestCodeAsync("t110-late@example.com", null, null, true, default);
        Assert.NotNull(reset);
        await moderation.SetLockAsync(mod!.Id, user.Id, true, "Khóa kiểm thử", default);

        var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync("t110-late@example.com", reset!.Code, "Recovered!2026", true, default));
        Assert.Equal("Mã xác thực sai hoặc hết hạn.", error.Message);
        Assert.Null(await sessions.LoginAsync("t110-late@example.com", "Recovered!2026", false, default));
    }

    /// <summary>Delivery supersedes only one binding, then registration wipes every browser's pending data.</summary>
    [PostgresFact]
    public async Task RegistrationDeliveryAndConfirmationRespectBrowserBindings()
    {
        const string email = "bound@example.com";
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var db = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        var owner = await verification.RequestCodeAsync(email, "Owner", Password, false,
            deliver: (_, _) => Task.CompletedTask, clientKey: "one", deviceId: "browser");
        var other = await verification.RequestCodeAsync(email, "Other", "OtherPass!2026", false,
            deliver: (_, _) => Task.CompletedTask, clientKey: "two");
        Assert.NotNull(owner);
        Assert.NotNull(other);
        Assert.Equal(2, await db.Challenges.CountAsync(x => x.Email == email && !x.Consumed && !x.DeliveryPending));
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, other.Code, null, false, deviceId: "third"));
        Assert.All(await db.Challenges.AsNoTracking().Where(x => x.Email == email).ToListAsync(),
            row => Assert.Equal(0, row.Attempts));

        var account = await verification.ConfirmCodeAsync(email, owner.Code, null, false, deviceId: "browser");
        Assert.Equal("Owner", account.Name);
        var persisted = await db.Accounts.AsNoTracking().SingleAsync(x => x.Id == account.Id);
        Assert.True(scope.ServiceProvider.GetRequiredService<IPasswordHasherPort>().Verify(persisted.PasswordHash, Password));
        Assert.All(await db.Challenges.AsNoTracking().Where(x => x.Email == email).ToListAsync(), row =>
        {
            Assert.True(row.Consumed);
            Assert.Null(row.PendingName);
            Assert.Null(row.PendingPasswordHash);
        });
    }

    /// <summary>Pending password hash and name are wiped when an OTP is exhausted or superseded.</summary>
    [PostgresFact]
    public async Task OtpPendingDataIsWipedWhenChallengeIsExhaustedOrSuperseded()
    {
        const string exhausted = "t110-wipe-a@example.com";
        const string superseded = "t110-wipe-b@example.com";
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var challenge = await verification.RequestCodeAsync(exhausted, "Wipe A", Password, false, default);
            var wrong = challenge!.Code == "000000" ? "111111" : "000000";
            for (var attempt = 0; attempt < 3; attempt++)
            {
                await Assert.ThrowsAsync<IdentityRuleException>(() =>
                    verification.ConfirmCodeAsync(exhausted, wrong, null, false, default));
            }

            await verification.RequestCodeAsync(superseded, "Wipe B", Password, false, default, clientKey: "first");
            await verification.RequestCodeAsync(superseded, "Wipe B", Password, false, default);
        }

        await using var read = services.CreateAsyncScope();
        var db = read.ServiceProvider.GetRequiredService<IdentityDbContext>();
        var exhaustedRows = await db.Challenges.AsNoTracking().Where(x => x.Email == exhausted).ToListAsync();
        Assert.All(exhaustedRows, row =>
        {
            Assert.True(row.Consumed);
            Assert.Null(row.PendingPasswordHash);
            Assert.Null(row.PendingName);
        });

        var supersededRows = await db.Challenges.AsNoTracking().Where(x => x.Email == superseded)
            .OrderBy(x => x.CreatedAt).ToListAsync();
        Assert.Equal(2, supersededRows.Count);
        Assert.True(supersededRows[0].Consumed);
        Assert.Null(supersededRows[0].PendingPasswordHash);
        Assert.Null(supersededRows[0].PendingName);
        Assert.False(supersededRows[1].Consumed);
        Assert.NotNull(supersededRows[1].PendingPasswordHash);
    }

    /// <summary>The device label is persisted in the same transaction that creates the session.</summary>
    [PostgresFact]
    public async Task LoginPersistsDeviceLabelAtomicallyWithTheSession()
    {
        const string email = "t110-device@example.com";
        Guid sessionId;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
            var challenge = await verification.RequestCodeAsync(email, "T110 Device", Password, false, default);
            await verification.ConfirmCodeAsync(email, challenge!.Code, null, false, default);
            var session = await sessions.LoginAsync(email, Password, false, default, deviceLabel: "Safari trên iPhone");
            sessionId = session!.Id;
        }

        await using var read = services.CreateAsyncScope();
        var stored = await read.ServiceProvider.GetRequiredService<IdentityDbContext>()
            .Sessions.AsNoTracking().SingleAsync(x => x.Id == sessionId);
        Assert.Equal("Safari trên iPhone", stored.DeviceLabel);
    }
}
