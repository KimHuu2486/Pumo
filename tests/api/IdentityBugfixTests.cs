// Purpose: Regression tests for Epic 1 bugs 01, 06 and 07 (issue #123).
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Regression tests for password change and OTP confirmation fixes.</summary>
public sealed class IdentityBugfixTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";
    private const string NewPassword = "PumoNew!2026";

    /// <summary>BUG-01: changing the password clears temporary login lockout.</summary>
    [PostgresFact]
    public async Task ChangePassword_ClearsFailedLoginLockout()
    {
        const string email = "bug01@example.com";
        var userId = await RegisterVerifiedUserAsync(email, "Bug01", Password);
        await using var scope = services.CreateAsyncScope();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();
        for (var i = 0; i < 5; i++)
        {
            try { await sessions.LoginAsync(email, "sai-mat-khau", false, default); } catch (IdentityRuleException) { }
        }

        await accounts.ChangePasswordAsync(userId, Password, NewPassword, default);
        Assert.NotNull(await sessions.LoginAsync(email, NewPassword, false, default));
    }

    /// <summary>BUG-06: Google-only accounts are told to use OTP instead of a bogus current-password error.</summary>
    [PostgresFact]
    public async Task ChangePassword_ForAccountWithoutPassword_PointsToOtpFlow()
    {
        await using var scope = services.CreateAsyncScope();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();
        var session = await sessions.LoginGoogleAsync("bug06-sub", "bug06@gmail.com", "Bug06", true, "browser", default);
        var ex = await Assert.ThrowsAsync<IdentityRuleException>(() =>
            accounts.ChangePasswordAsync(session!.AccountId, "", NewPassword, default));
        Assert.Contains("Quên mật khẩu", ex.Message);
    }

    /// <summary>BUG-07: malformed codes do not burn attempts and surrounding spaces are trimmed.</summary>
    [PostgresFact]
    public async Task ConfirmCode_MalformedInputDoesNotBurnAttempts_AndTrimsSpaces()
    {
        const string email = "bug07@example.com";
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var issued = await verification.RequestCodeAsync(email, "Bug07", Password, false, default);
        foreach (var bad in new[] { "12ab", "", "12345", "1234567", "abcdef", "１２３４５６" })
        {
            var error = await Assert.ThrowsAsync<FluentValidation.ValidationException>(() =>
                verification.ConfirmCodeAsync(email, bad, null, false, default));

            Assert.Contains(error.Errors, failure => failure.PropertyName == "Code");
        }

        var account = await verification.ConfirmCodeAsync(email, " " + issued!.Code + " ", null, false, default);
        Assert.Equal(email, account.Email);
    }

    [PostgresFact]
    public async Task RequestCode_WhenDeliveryFails_PreservesPreviousOtp()
    {
        const string email = "bug02@example.com";

        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider
            .GetRequiredService<VerificationService>();

        var first = await verification.RequestCodeAsync(
            email, "Bug02", Password, false, default);

        Assert.NotNull(first);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            verification.RequestCodeAsync(
                email, "Bug02", Password, false, default,
                deliver: (_, _) => Task.FromException(
                    new InvalidOperationException("Email delivery failed")), clientKey: "second"));

        var account = await verification.ConfirmCodeAsync(
            email, first!.Code, null, false, default);

        Assert.Equal(email, account.Email);
    }

    [PostgresFact]
    public async Task RequestCode_ConcurrentDelivery_KeepsNewestOtp()
    {
        const string email = "bug02-concurrent@example.com";

        await using var scope1 = services.CreateAsyncScope();
        await using var scope2 = services.CreateAsyncScope();

        var first = scope1.ServiceProvider.GetRequiredService<VerificationService>();
        var second = scope2.ServiceProvider.GetRequiredService<VerificationService>();

        var started = new TaskCompletionSource<bool>(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource<bool>(
            TaskCreationOptions.RunContinuationsAsynchronously);

        var older = first.RequestCodeAsync(
            email, "Bug02", Password, false, default,
            deliver: async (_, ct) =>
            {
                started.TrySetResult(true);
                await release.Task.WaitAsync(ct);
            });

        await started.Task.WaitAsync(TimeSpan.FromSeconds(10));

        try
        {
            var newer = await second.RequestCodeAsync(
                email, "Bug02", NewPassword, false, default,
                deliver: (_, _) => Task.CompletedTask, clientKey: "second");

            Assert.NotNull(newer);

            release.TrySetResult(true);
            await older.WaitAsync(TimeSpan.FromSeconds(10));

            await using var scope3 = services.CreateAsyncScope();
            var verification = scope3.ServiceProvider
                .GetRequiredService<VerificationService>();

            var account = await verification.ConfirmCodeAsync(
                email, newer!.Code, null, false, default);

            Assert.Equal(email, account.Email);
        }
        finally
        {
            release.TrySetResult(true);
        }
    }
}
