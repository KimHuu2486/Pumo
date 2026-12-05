// Purpose: Executable evidence for VN-56 Epic 1 test cases (registration, OTP, login, lockout, role portals, password reset).
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Epic 1 test cases TC-E1-01..07 run against PostgreSQL via Identity services.</summary>
public sealed class Epic1TestCaseTests : PostgresWorkflowTests
{
    private const string Password = "PumoTest!2026";

    /// <summary>TC-E1-01: Registration with the correct OTP creates an account that can log in.</summary>
    [PostgresFact]
    public async Task TC_E1_01_RegisterWithCorrectOtpCreatesAccount()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var challenge = await verification.RequestCodeAsync("tc01@example.com", "TC01", Password, false, default);
        var account = await verification.ConfirmCodeAsync("tc01@example.com", challenge!.Code, null, false, default);
        Assert.NotEqual(Guid.Empty, account.Id);
        Assert.NotNull(await sessions.LoginAsync("tc01@example.com", Password, false, default));
    }

    /// <summary>TC-E1-02: Registering an existing email is rejected.</summary>
    [PostgresFact]
    public async Task TC_E1_02_RegisterExistingEmailIsRejected()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var challenge = await verification.RequestCodeAsync("tc02@example.com", "TC02", Password, false, default);
        await verification.ConfirmCodeAsync("tc02@example.com", challenge!.Code, null, false, default);
        var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.RequestCodeAsync("tc02@example.com", "TC02", Password, false, default));
        Assert.Equal("Email đã được sử dụng.", error.Message);
    }

    /// <summary>TC-E1-03: Three wrong OTP attempts invalidate the code even if the right code is entered next.</summary>
    [PostgresFact]
    public async Task TC_E1_03_ThreeWrongOtpAttemptsInvalidateCode()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var challenge = await verification.RequestCodeAsync("tc03@example.com", "TC03", Password, false, default);
        var wrong = challenge!.Code == "000000" ? "111111" : "000000";
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
                verification.ConfirmCodeAsync("tc03@example.com", wrong, null, false, default));
            Assert.Equal("Mã xác thực sai hoặc hết hạn.", error.Message);
        }

        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync("tc03@example.com", challenge.Code, null, false, default));
    }

    /// <summary>TC-E1-04: Login with the correct email and password creates a User session.</summary>
    [PostgresFact]
    public async Task TC_E1_04_LoginWithCorrectCredentialsCreatesSession()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var challenge = await verification.RequestCodeAsync("tc04@example.com", "TC04", Password, false, default);
        await verification.ConfirmCodeAsync("tc04@example.com", challenge!.Code, null, false, default);
        var session = await sessions.LoginAsync("tc04@example.com", Password, false, default);
        Assert.NotNull(session);
        Assert.Equal("User", session!.Role);
    }

    /// <summary>TC-E1-05: Five wrong passwords lock the User account temporarily, even for the correct password.</summary>
    [PostgresFact]
    public async Task TC_E1_05_FiveWrongPasswordsLockUserTemporarily()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var challenge = await verification.RequestCodeAsync("tc05@example.com", "TC05", Password, false, default);
        await verification.ConfirmCodeAsync("tc05@example.com", challenge!.Code, null, false, default);
        for (var attempt = 0; attempt < 5; attempt++)
        {
            Assert.Null(await sessions.LoginAsync("tc05@example.com", "Wrong!Password1", false, default));
        }

        var error = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            sessions.LoginAsync("tc05@example.com", Password, false, default));
        Assert.Equal("Tài khoản tạm thời bị khóa 15 phút do nhập sai mật khẩu quá nhiều lần.", error.Message);
    }

    /// <summary>TC-E1-06: Mod account is rejected at the User portal and accepted at the Mod portal; User is rejected at the Mod portal.</summary>
    [PostgresFact]
    public async Task TC_E1_06_RolePortalsRejectTheWrongRole()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        await moderation.EnsureBootstrapModeratorAsync("tc06mod@pumo.vn", "PumoMod!2026", "TC06 Mod", default);
        var challenge = await verification.RequestCodeAsync("tc06user@example.com", "TC06", Password, false, default);
        await verification.ConfirmCodeAsync("tc06user@example.com", challenge!.Code, null, false, default);
        Assert.Null(await sessions.LoginAsync("tc06mod@pumo.vn", "PumoMod!2026", false, default));
        Assert.NotNull(await sessions.LoginAsync("tc06mod@pumo.vn", "PumoMod!2026", true, default));
        Assert.Null(await sessions.LoginAsync("tc06user@example.com", Password, true, default));
    }

    /// <summary>TC-E1-07: A normal User resets the password with OTP, old password stops working, new one works.</summary>
    [PostgresFact]
    public async Task TC_E1_07_UserResetsPasswordWithOtp()
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var challenge = await verification.RequestCodeAsync("tc07@example.com", "TC07", Password, false, default);
        await verification.ConfirmCodeAsync("tc07@example.com", challenge!.Code, null, false, default);
        var reset = await verification.RequestCodeAsync("tc07@example.com", null, null, true, default);
        await verification.ConfirmCodeAsync("tc07@example.com", reset!.Code, "Recovered!2026", true, default);
        Assert.Null(await sessions.LoginAsync("tc07@example.com", Password, false, default));
        Assert.NotNull(await sessions.LoginAsync("tc07@example.com", "Recovered!2026", false, default));
    }
}
