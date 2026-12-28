// Purpose: Verify Identity OTP flows stay consistent under concurrent requests on real PostgreSQL.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Concurrency tests for OTP request and confirmation (advisory lock per email).</summary>
public sealed class IdentityConcurrencyTests : PostgresWorkflowTests
{
    private const int Parallel = 10;
    private const string Password = "PumoTest!2026";

    /// <summary>Runs one operation per task, each in its own scope, and collects results or exceptions.</summary>
    private async Task<List<(T? Result, Exception? Error)>> RunConcurrentlyAsync<T>(Func<VerificationService, Task<T>> work)
    {
        var tasks = Enumerable.Range(0, Parallel).Select(_ => Task.Run(async () =>
        {
            await using var scope = services.CreateAsyncScope();
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            try { return ((T?)await work(verification), (Exception?)null); }
            catch (Exception ex) { return (default(T), ex); }
        }));
        return [.. await Task.WhenAll(tasks)];
    }

    /// <summary>Verifies 10 concurrent code requests for one email yield exactly one challenge and no unexpected errors.</summary>
    [PostgresFact]
    public async Task ConcurrentOtpRequests_AllowExactlyOnePerClientPerWindow()
    {
        var outcomes = await RunConcurrentlyAsync(v =>
            v.RequestCodeAsync("race-otp@example.com", "Race", Password, false, default));

        Assert.DoesNotContain(outcomes, o => o.Error is not null and not IdentityRuleException);
        Assert.Single(outcomes, o => o.Result is not null);
        Assert.Equal(Parallel - 1, outcomes.Count(o => o.Result is null && o.Error is IdentityRuleException));
    }

    /// <summary>Verifies 10 concurrent confirmations with the same valid code create exactly one account.</summary>
    [PostgresFact]
    public async Task ConcurrentConfirmWithSameCode_CreatesSingleAccount()
    {
        const string email = "race-confirm@example.com";
        await using var setup = services.CreateAsyncScope();
        var challenge = await setup.ServiceProvider.GetRequiredService<VerificationService>()
            .RequestCodeAsync(email, "Race", Password, false, default);

        var outcomes = await RunConcurrentlyAsync(v => v.ConfirmCodeAsync(email, challenge!.Code, null, false, default));

        Assert.DoesNotContain(outcomes, o => o.Error is not null and not IdentityRuleException);
        Assert.Equal(1, outcomes.Count(o => o.Error is null));
        Assert.Equal(Parallel - 1, outcomes.Count(o => o.Error is IdentityRuleException));
    }

    /// <summary>Verifies concurrent wrong codes exhaust the challenge so the right code no longer works.</summary>
    [PostgresFact]
    public async Task ConcurrentWrongCodes_ConsumeChallenge()
    {
        const string email = "race-wrong@example.com";
        await using var setup = services.CreateAsyncScope();
        var verification = setup.ServiceProvider.GetRequiredService<VerificationService>();
        var challenge = await verification.RequestCodeAsync(email, "Race", Password, false, default);
        var wrong = challenge!.Code == "000000" ? "111111" : "000000";

        var outcomes = await RunConcurrentlyAsync(v => v.ConfirmCodeAsync(email, wrong, null, false, default));

        Assert.DoesNotContain(outcomes, o => o.Error is not IdentityRuleException);
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            verification.ConfirmCodeAsync(email, challenge.Code, null, false, default));
    }

    /// <summary>Verifies 10 concurrent wrong passwords serialize cleanly and trigger the temporary lockout.</summary>
    [PostgresFact]
    public async Task ConcurrentFailedLogins_SerializeAndTriggerTemporaryLockout()
    {
        const string email = "race-login@example.com";
        await using var setup = services.CreateAsyncScope();
        await setup.ServiceProvider.GetRequiredService<VerificationService>().RequestCodeAsync(email, "Race", Password, false, default)
            .ContinueWith(async t => await setup.ServiceProvider.GetRequiredService<VerificationService>()
                .ConfirmCodeAsync(email, (await t)!.Code, null, false, default)).Unwrap();

        var tasks = Enumerable.Range(0, Parallel).Select(_ => Task.Run(async () =>
        {
            await using var scope = services.CreateAsyncScope();
            var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
            try { return (await sessions.LoginAsync(email, "Sai-mat-khau!2026", false, default), (Exception?)null); }
            catch (Exception ex) { return (null, ex); }
        }));
        var outcomes = await Task.WhenAll(tasks);

        Assert.DoesNotContain(outcomes, o => o.Item2 is not null and not IdentityRuleException);
        Assert.DoesNotContain(outcomes, o => o.Item1 is not null);

        await using var check = services.CreateAsyncScope();
        await Assert.ThrowsAsync<IdentityRuleException>(() =>
            check.ServiceProvider.GetRequiredService<SessionService>().LoginAsync(email, Password, false, default));
    }

    /// <summary>Verifies 10 concurrent first Google sign-ins create one account and one known device without key conflicts.</summary>
    [PostgresFact]
    public async Task ConcurrentFirstGoogleSignIn_CreatesSingleAccountAndDevice()
    {
        const string email = "race-google@gmail.com";
        var tasks = Enumerable.Range(0, Parallel).Select(_ => Task.Run(async () =>
        {
            await using var scope = services.CreateAsyncScope();
            var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();
            try { return (await sessions.LoginGoogleAsync("race-sub", email, "Race", true, "device-1", default), (Exception?)null); }
            catch (Exception ex) { return (null, ex); }
        }));
        var outcomes = await Task.WhenAll(tasks);

        Assert.DoesNotContain(outcomes, o => o.Item2 is not null);
        Assert.Equal(Parallel, outcomes.Count(o => o.Item1 is not null));
        Assert.Single(outcomes.Select(o => o.Item1!.AccountId).Distinct());

        await using var check = services.CreateAsyncScope();
        var db = check.ServiceProvider.GetRequiredService<IdentityDbContext>();
        Assert.Equal(1, await db.Accounts.CountAsync(a => a.Email == email));
        Assert.Equal(1, await db.KnownDevices.CountAsync());
    }
}
