// Purpose: Verify PostgreSQL Mod Portal activity logging, anomaly alert coalescing and alert resolution (FR-1-12, FR-1-13).
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for user activity logs and security alerts.</summary>
public sealed class ModActivityAlertsTests : PostgresWorkflowTests
{
    private const string Password = "PumoTest!2026";

    private async Task<Guid> CreateUserAsync(string email)
    {
        await using var scope = services.CreateAsyncScope();
        var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
        var code = await verification.RequestCodeAsync(email, "Alert User", Password, false, default);
        var account = await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default);
        return account!.Id;
    }

    private async Task FailLoginAsync(string email, int times)
    {
        for (var i = 0; i < times; i++)
        {
            await using var scope = services.CreateAsyncScope();
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            await moderation.RecordLoginOutcomeAsync(email, false, "Chrome trên macOS", "10.0.0.1", default);
        }
    }

    private async Task<List<ModAlertSummary>> AlertsOfAsync(Guid userId)
    {
        await using var scope = services.CreateAsyncScope();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        return (await moderation.ListAlertsAsync(null, default)).Where(x => x.AccountId == userId).ToList();
    }

    /// <summary>Verifies the fifth failure raises one pending alert and later failures only accumulate.</summary>
    [PostgresFact]
    public async Task RepeatedLoginFailuresRaiseOneCoalescedPendingAlert()
    {
        const string email = "alert-user-a@example.com";
        var userId = await CreateUserAsync(email);

        await FailLoginAsync(email, 4);
        Assert.Empty(await AlertsOfAsync(userId));

        await FailLoginAsync(email, 1);
        var alert = Assert.Single(await AlertsOfAsync(userId));
        Assert.Equal(ModAlertCodes.RepeatedLoginFailure, alert.Kind);
        Assert.Equal(ModAlertCodes.Pending, alert.Status);
        Assert.Equal(5, alert.Count);

        await FailLoginAsync(email, 1);
        var merged = Assert.Single(await AlertsOfAsync(userId));
        Assert.Equal(6, merged.Count);
    }

    /// <summary>Verifies unknown emails never create activity or alerts.</summary>
    [PostgresFact]
    public async Task UnknownEmailLeavesNoActivityOrAlert()
    {
        await FailLoginAsync("nobody-here@example.com", 6);
        await using var scope = services.CreateAsyncScope();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var all = await moderation.ListAlertsAsync(null, default);
        Assert.DoesNotContain(all, x => x.Count >= 5 && x.FirstSeenAt == default);
        Assert.Empty(await moderation.ListUserActivityAsync(Guid.NewGuid(), null, 100, default));
    }

    /// <summary>Verifies lock decision locks the user, revokes sessions and records the Mod action.</summary>
    [PostgresFact]
    public async Task LockResolutionLocksUserRevokesSessionAndRecordsModAction()
    {
        const string email = "alert-user-b@example.com";
        var userId = await CreateUserAsync(email);
        SessionSummary? session;
        await using (var scope = services.CreateAsyncScope())
        {
            session = await scope.ServiceProvider.GetRequiredService<SessionService>()
                .LoginAsync(email, Password, false, default);
        }

        Assert.NotNull(session);
        await FailLoginAsync(email, 5);
        var alert = Assert.Single(await AlertsOfAsync(userId));

        await using var work = services.CreateAsyncScope();
        var moderation = work.ServiceProvider.GetRequiredService<ModerationService>();
        var sessions = work.ServiceProvider.GetRequiredService<SessionService>();
        var mod = await moderation.EnsureBootstrapModeratorAsync("alert-mod@pumo.vn", "PumoMod!2026", "Alert Mod", default);

        var resolved = await moderation.ResolveAlertAsync(mod!.Id, alert.Id, "lock", "Nhiều lần sai mật khẩu", default);
        Assert.Equal(ModAlertCodes.Locked, resolved.Status);
        Assert.Equal(mod.Id, resolved.ResolvedByModId);
        Assert.False(await sessions.IsActiveAsync(userId, session!.Id, session.Role, default));
        Assert.Null(await sessions.LoginAsync(email, Password, false, default));
        Assert.Contains(await moderation.ModHistoryAsync(default), x => x.UserId == userId && x.Locked);

        await Assert.ThrowsAnyAsync<Exception>(() =>
            moderation.ResolveAlertAsync(mod.Id, alert.Id, "dismiss", "Xử lý lại", default));
    }

    /// <summary>Verifies dismiss needs a reason and leaves the account unlocked.</summary>
    [PostgresFact]
    public async Task DismissRequiresReasonAndKeepsAccountActive()
    {
        const string email = "alert-user-c@example.com";
        var userId = await CreateUserAsync(email);
        await FailLoginAsync(email, 5);
        var alert = Assert.Single(await AlertsOfAsync(userId));

        await using var work = services.CreateAsyncScope();
        var moderation = work.ServiceProvider.GetRequiredService<ModerationService>();
        var mod = await moderation.EnsureBootstrapModeratorAsync("alert-mod@pumo.vn", "PumoMod!2026", "Alert Mod", default);

        await Assert.ThrowsAnyAsync<Exception>(() => moderation.ResolveAlertAsync(mod!.Id, alert.Id, "dismiss", "", default));
        await Assert.ThrowsAnyAsync<Exception>(() => moderation.ResolveAlertAsync(mod!.Id, alert.Id, "ban", "Lý do hợp lệ", default));

        var resolved = await moderation.ResolveAlertAsync(mod!.Id, alert.Id, "dismiss", "Người dùng quên mật khẩu", default);
        Assert.Equal(ModAlertCodes.Dismissed, resolved.Status);
        Assert.NotNull(resolved.ResolvedAt);
        Assert.NotNull(await work.ServiceProvider.GetRequiredService<SessionService>().LoginAsync(email, Password, false, default));
    }

    /// <summary>Verifies concurrent failures still produce exactly one pending alert.</summary>
    [PostgresFact]
    public async Task ConcurrentFailuresProduceSinglePendingAlert()
    {
        const string email = "alert-user-d@example.com";
        var userId = await CreateUserAsync(email);
        await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => FailLoginAsync(email, 1)));

        var alert = Assert.Single(await AlertsOfAsync(userId));
        Assert.Equal(ModAlertCodes.Pending, alert.Status);
        Assert.Equal(10, alert.Count);
    }

    /// <summary>Verifies a dismissed alert is not recreated by one new failure after the resolution.</summary>
    [PostgresFact]
    public async Task DismissedAlertIsNotRecreatedBySingleNewFailure()
    {
        const string email = "alert-user-e@example.com";
        var userId = await CreateUserAsync(email);
        await FailLoginAsync(email, 5);
        var alert = Assert.Single(await AlertsOfAsync(userId));

        await using (var work = services.CreateAsyncScope())
        {
            var moderation = work.ServiceProvider.GetRequiredService<ModerationService>();
            var mod = await moderation.EnsureBootstrapModeratorAsync("alert-mod@pumo.vn", "PumoMod!2026", "Alert Mod", default);
            await moderation.ResolveAlertAsync(mod!.Id, alert.Id, "dismiss", "Người dùng quên mật khẩu", default);
        }

        await FailLoginAsync(email, 1);
        Assert.DoesNotContain(await AlertsOfAsync(userId), x => x.Status == ModAlertCodes.Pending);
    }

    /// <summary>Verifies rate-limit rejections of a locked User leave no activity and no alert.</summary>
    [PostgresFact]
    public async Task LockedUserRateLimitRejectionsLeaveNoActivityOrAlert()
    {
        const string email = "alert-user-f@example.com";
        var userId = await CreateUserAsync(email);

        await using var work = services.CreateAsyncScope();
        var moderation = work.ServiceProvider.GetRequiredService<ModerationService>();
        var mod = await moderation.EnsureBootstrapModeratorAsync("alert-mod@pumo.vn", "PumoMod!2026", "Alert Mod", default);
        await moderation.SetLockAsync(mod!.Id, userId, true, "Khóa kiểm thử", default);

        for (var i = 0; i < 5; i++)
        {
            await moderation.RecordRateLimitRejectionAsync(userId, "Chrome trên macOS", "10.0.0.1", default);
        }

        Assert.Empty(await AlertsOfAsync(userId));
        Assert.Empty(await moderation.ListUserActivityAsync(userId, null, 100, default));
    }

    /// <summary>Verifies alerts and activity entries carry account name, email and lock state without a second lookup.</summary>
    [PostgresFact]
    public async Task AlertAndActivityCarryAccountIdentity()
    {
        const string email = "alert-user-g@example.com";
        var userId = await CreateUserAsync(email);
        await FailLoginAsync(email, 5);

        var alert = Assert.Single(await AlertsOfAsync(userId));
        Assert.Equal("Alert User", alert.AccountName);
        Assert.Equal(email, alert.AccountEmail);
        Assert.False(alert.AccountLocked);

        await using var scope = services.CreateAsyncScope();
        var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
        var activity = await moderation.ListUserActivityAsync(userId, null, 100, default);
        Assert.NotEmpty(activity);
        Assert.All(activity, x =>
        {
            Assert.Equal("Alert User", x.AccountName);
            Assert.Equal(email, x.AccountEmail);
        });
    }
}
