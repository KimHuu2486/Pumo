// Purpose: Verify PostgreSQL transactional deduplication, email lease concurrency, backoff dead-letter and leader workers for Notifications.
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for the Notifications bounded context.</summary>
public sealed class NotificationWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Verifies concurrent notification publication deduplicates into one inbox item and one delivery.</summary>
    [PostgresFact]
    public async Task ConcurrentPublicationDeduplicatesAndReadStateIsOwned()
    {
        var owner = Guid.NewGuid();
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<NotificationService>().SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
        }

        await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => PublishAsync(Request(owner))));
        await using var read = services.CreateAsyncScope();
        var service = read.ServiceProvider.GetRequiredService<NotificationService>();
        var notice = Assert.Single(await service.ListAsync(owner, 20, 0, default));
        Assert.Single(await service.DeliveriesAsync(owner, default));
        Assert.Equal(0, await service.MarkReadAsync(Guid.NewGuid(), notice.Id, default));
        Assert.Equal(1, await service.MarkReadAsync(owner, notice.Id, default));
        Assert.Equal(0, await service.MarkReadAsync(owner, notice.Id, default));
    }

    /// <summary>Verifies two concurrent email delivery processors claim and send a due delivery only once.</summary>
    [PostgresFact]
    public async Task TwoWorkersClaimOneEmailOnlyOnce()
    {
        var owner = Guid.NewGuid();
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<NotificationService>().SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
        }

        await PublishAsync(Request(owner));
        async Task Process()
        {
            await using var scope = services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>().ProcessNextAsync(default);
        }
        await Task.WhenAll(Process(), Process());
        Assert.Single(sender.Sent);
    }

    /// <summary>Verifies authenticated Notifications HTTP endpoints persist preferences, read state and queued deliveries.</summary>
    [PostgresFact]
    public async Task AuthenticatedApiPersistsPreferencesAndReadState()
    {
        Guid owner;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("api@example.com", "API user", "PumoTest!2026", false, default);
            owner = (await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default)).Id;
        }
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        var login = await client.PostAsJsonAsync("/api/v1/identity/login", new
        {
            email = "api@example.com",
            password = "PumoTest!2026"
        });
        login.EnsureSuccessStatusCode();
        var session = await login.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        var preference = await client.PutAsJsonAsync("/api/v1/notifications/preferences/due", new
        {
            emailEnabled = true
        });
        Assert.Equal(HttpStatusCode.NoContent, preference.StatusCode);
        var preferences = await client.GetFromJsonAsync<NotificationPreferenceSummary[]>("/api/v1/notifications/preferences");
        Assert.True(Assert.Single(preferences!, x => x.Kind == NotificationKinds.Due).EmailEnabled);
        await PublishAsync(Request(owner));
        var notifications = await client.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        var notice = Assert.Single(notifications!);
        var read = await client.PutAsJsonAsync("/api/v1/notifications/read", new
        {
            notificationId = notice.Id
        });
        Assert.Equal(HttpStatusCode.NoContent, read.StatusCode);
        Assert.NotNull(Assert.Single((await client.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications"))!).ReadAt);
        var deliveries = await client.GetFromJsonAsync<EmailDeliverySummary[]>("/api/v1/notifications/email-deliveries");
        Assert.Equal("pending", Assert.Single(deliveries!).Status);
    }

    /// <summary>Verifies THUC-BUG-01: re-arming a resolved notification refreshes CreatedAt, clears ReadAt, and re-queues email delivery when enabled.</summary>
    [PostgresFact]
    public async Task RearmingResolvedNotification_RefreshesCreatedAt_ClearsReadAt_AndRequeuesEmailDeliveryWhenEnabled()
    {
        var owner = Guid.NewGuid();
        var periodId = Guid.NewGuid();
        var walletId = Guid.NewGuid();

        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            await service.SetPreferenceAsync(owner, NotificationKinds.FundsShortfall, true, default);
        }

        // 1. Publish at T1, send email, mark read, and resolve (ConditionActive = false)
        var fundsKey = $"funds:{periodId}";
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.FundsShortfall, fundsKey,
            "Thiếu hụt nguồn tiền", "Đợt 1", "period", periodId));

        DateTimeOffset t1CreatedAt;
        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            var processor = scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>();
            Assert.True(await processor.ProcessNextAsync(default));
            Assert.Single(sender.Sent);
            Assert.Equal("sent", Assert.Single(await service.DeliveriesAsync(owner, default)).Status);

            var firstNotice = Assert.Single(await service.ListAsync(owner, 20, 0, default));
            t1CreatedAt = firstNotice.CreatedAt;
            Assert.Equal(1, await service.MarkReadAsync(owner, firstNotice.Id, default));
            await service.ResolveAsync(owner, "period", periodId, default);
        }

        // 2. Publish an unrelated notification after T1 so T1 would sink below it if CreatedAt were not refreshed
        await Task.Delay(30);
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.NewDevice, $"device:{Guid.NewGuid()}",
            "Thiết bị mới", "Đăng nhập trình duyệt mới", "account", owner));

        // 3. Re-arm funds:periodId at T2 > T1: floats to index 0, clears ReadAt, and resets email_deliveries to pending
        await Task.Delay(30);
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.FundsShortfall, fundsKey,
            "Thiếu hụt nguồn tiền", "Đợt 2 tái phát", "period", periodId));

        DateTimeOffset t2CreatedAt;
        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            var processor = scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>();
            var list = await service.ListAsync(owner, 20, 0, default);
            Assert.Equal(2, list.Count);
            Assert.Equal(NotificationKinds.FundsShortfall, list[0].Kind);
            Assert.Equal("Đợt 2 tái phát", list[0].Message);
            Assert.True(list[0].ConditionActive);
            Assert.Null(list[0].ReadAt);
            Assert.True(list[0].CreatedAt > t1CreatedAt);
            Assert.True(list[0].CreatedAt > list[1].CreatedAt);
            t2CreatedAt = list[0].CreatedAt;

            var delivery = Assert.Single(await service.DeliveriesAsync(owner, default));
            Assert.Equal("pending", delivery.Status);
            Assert.Equal(0, delivery.Attempts);
            Assert.Null(delivery.SentAt);
            Assert.Null(delivery.LastError);

            Assert.True(await processor.ProcessNextAsync(default));
            Assert.Equal(2, sender.Sent.Count);
            Assert.Equal("sent", Assert.Single(await service.DeliveriesAsync(owner, default)).Status);

            // Mark read while STILL ConditionActive == true, then update message -> CreatedAt & ReadAt stay untouched and no 3rd email is queued
            Assert.Equal(1, await service.MarkReadAsync(owner, list[0].Id, default));
        }

        await Task.Delay(30);
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.FundsShortfall, fundsKey,
            "Thiếu hụt nguồn tiền", "Đợt 2 cập nhật số tiền", "period", periodId));

        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            var updated = (await service.ListAsync(owner, 20, 0, default)).Single(x => x.Kind == NotificationKinds.FundsShortfall);
            Assert.Equal("Đợt 2 cập nhật số tiền", updated.Message);
            Assert.Equal(t2CreatedAt, updated.CreatedAt);
            Assert.NotNull(updated.ReadAt);
            Assert.Equal("sent", Assert.Single(await service.DeliveriesAsync(owner, default)).Status);
        }

        // 4. Notification originally created while emailEnabled == false, resolved, then emailEnabled == true before re-arm -> inserts new pending delivery
        var syncKey = $"sync:{walletId}:2026-12-04";
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.SyncError, syncKey,
            "Lỗi đồng bộ", "Mất kết nối lần 1", "wallet", walletId));
        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            Assert.Single(await service.DeliveriesAsync(owner, default)); // Only FundsShortfall has a delivery row
            await service.ResolveAsync(owner, "wallet", walletId, default);
            await service.SetPreferenceAsync(owner, NotificationKinds.SyncError, true, default);
        }

        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.SyncError, syncKey,
            "Lỗi đồng bộ", "Mất kết nối lần 2", "wallet", walletId));
        await using (var scope = services.CreateAsyncScope())
        {
            var service = scope.ServiceProvider.GetRequiredService<NotificationService>();
            var deliveries = await service.DeliveriesAsync(owner, default);
            Assert.Equal(2, deliveries.Count);
            Assert.Equal("pending", deliveries[0].Status);
        }
    }

    /// <summary>Verifies #126 Section 2.2: upcoming-&gt;due-&gt;overdue SQL superseding and immediate email cancellation when disabling preference over HTTP.</summary>
    [PostgresFact]
    public async Task OccurrenceTransitionSupersedesPriorNotice_AndDisablingPreferenceCancelsPendingEmailOverHttp()
    {
        Guid owner;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("transition@example.com", "Transition User", "PumoTest!2026", false, default);
            owner = (await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default)).Id;
        }

        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        var login = await client.PostAsJsonAsync("/api/v1/identity/login", new
        {
            email = "transition@example.com",
            password = "PumoTest!2026"
        });
        login.EnsureSuccessStatusCode();
        var session = await login.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());

        foreach (var kind in new[] { NotificationKinds.Upcoming, NotificationKinds.Due, NotificationKinds.Overdue })
        {
            var prefResp = await client.PutAsJsonAsync($"/api/v1/notifications/preferences/{kind}", new { emailEnabled = true });
            Assert.Equal(HttpStatusCode.NoContent, prefResp.StatusCode);
        }

        var occurrenceId = Guid.NewGuid();
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.Upcoming, $"occurrence:{occurrenceId}:upcoming",
            "Khoản định kỳ sắp đến hạn", "Tiền nhà sắp đến hạn", "occurrence", occurrenceId));
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.Due, $"occurrence:{occurrenceId}:due",
            "Khoản định kỳ đến hạn hôm nay", "Tiền nhà đến hạn hôm nay", "occurrence", occurrenceId));
        await PublishAsync(new NotificationRequest(
            owner, NotificationKinds.Overdue, $"occurrence:{occurrenceId}:overdue",
            "Khoản định kỳ đã quá hạn", "Tiền nhà đã quá hạn", "occurrence", occurrenceId));

        var notices = await client.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        Assert.False(notices!.Single(x => x.Kind == NotificationKinds.Upcoming).ConditionActive);
        Assert.False(notices!.Single(x => x.Kind == NotificationKinds.Due).ConditionActive);
        var overdueNotice = notices!.Single(x => x.Kind == NotificationKinds.Overdue);
        Assert.True(overdueNotice.ConditionActive);

        var deliveriesBeforeDisable = await client.GetFromJsonAsync<EmailDeliverySummary[]>("/api/v1/notifications/email-deliveries");
        Assert.Equal("pending", deliveriesBeforeDisable!.Single(d => d.NotificationId == overdueNotice.Id).Status);
        Assert.All(
            deliveriesBeforeDisable!.Where(d => d.NotificationId != overdueNotice.Id),
            d => Assert.Equal("cancelled", d.Status));

        // Disabling email preference for overdue immediately cancels the pending delivery in PostgreSQL
        var disableOverdue = await client.PutAsJsonAsync("/api/v1/notifications/preferences/overdue", new { emailEnabled = false });
        Assert.Equal(HttpStatusCode.NoContent, disableOverdue.StatusCode);

        var deliveriesAfterDisable = await client.GetFromJsonAsync<EmailDeliverySummary[]>("/api/v1/notifications/email-deliveries");
        Assert.All(deliveriesAfterDisable!, d => Assert.Equal("cancelled", d.Status));
    }

    /// <summary>Verifies #126 Section 2.2: 8-attempt exponential backoff lifecycle transitioning to failed dead-letter on PostgreSQL.</summary>
    [PostgresFact]
    public async Task EmailDeliveryProcessor_RetriesEightTimesWithExponentialBackoff_ThenTransitionsToFailedDeadLetter()
    {
        var owner = Guid.NewGuid();
        var fakeClock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero));
        var failingSender = new AlwaysFailingEmailSender();

        await using (var scope = services.CreateAsyncScope())
        {
            var uow = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
            var store = scope.ServiceProvider.GetRequiredService<INotificationStore>();
            var service = new NotificationService(uow, store, fakeClock);
            await service.SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
            await service.PublishAsync(Request(owner), default);
        }

        for (var attempt = 1; attempt <= 8; attempt++)
        {
            await using var scope = services.CreateAsyncScope();
            var uow = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
            var store = scope.ServiceProvider.GetRequiredService<INotificationStore>();
            var recipients = scope.ServiceProvider.GetRequiredService<IIdentityDirectory>();
            var processor = new EmailDeliveryProcessor(uow, store, failingSender, recipients, fakeClock);

            Assert.True(await processor.ProcessNextAsync(default));

            var snapshot = Assert.Single(await store.ListDeliveriesAsync(owner, default));
            Assert.Equal(attempt, snapshot.Attempts);
            Assert.Equal(nameof(HttpRequestException), snapshot.LastError);

            if (attempt < 8)
            {
                Assert.Equal("pending", snapshot.Status);
                var expectedBackoffSeconds = Math.Min(3600, 30 * (int)Math.Pow(2, attempt - 1));
                fakeClock.Advance(TimeSpan.FromSeconds(expectedBackoffSeconds - 1));
                Assert.False(await processor.ProcessNextAsync(default));
                fakeClock.Advance(TimeSpan.FromSeconds(1));
            }
            else
            {
                Assert.Equal("failed", snapshot.Status);
            }
        }

        Assert.Equal(8, failingSender.Attempts);

        // Dead-lettered 'failed' delivery is never re-claimed even 24 hours later
        fakeClock.Advance(TimeSpan.FromHours(24));
        await using (var finalScope = services.CreateAsyncScope())
        {
            var uow = finalScope.ServiceProvider.GetRequiredService<IUnitOfWork>();
            var store = finalScope.ServiceProvider.GetRequiredService<INotificationStore>();
            var recipients = finalScope.ServiceProvider.GetRequiredService<IIdentityDirectory>();
            var processor = new EmailDeliveryProcessor(uow, store, failingSender, recipients, fakeClock);
            Assert.False(await processor.ProcessNextAsync(default));
        }
    }

    /// <summary>Verifies #126 Section 2.2: two competing LeaderPeriodicWorker instances elect a single non-pooled PostgreSQL leader and isolate per-owner exceptions.</summary>
    [PostgresFact]
    public async Task LeaderPeriodicWorker_ElectsSingleLeaderAcrossTwoInstances_AndIsolatesPerOwnerFailures()
    {
        var scopeFactory = services.GetRequiredService<IServiceScopeFactory>();
        var lockFactory = new PostgresAdvisoryLockConnectionFactory(testConnection);
        var leaderLockA = new PostgresWorkerLeaderLock(lockFactory, NullLogger<PostgresWorkerLeaderLock>.Instance);
        var leaderLockB = new PostgresWorkerLeaderLock(lockFactory, NullLogger<PostgresWorkerLeaderLock>.Instance);
        var lockName = $"worker:test:{Guid.NewGuid():N}";

        var owner1 = Guid.NewGuid();
        var failingOwner2 = Guid.NewGuid();
        var owner3 = Guid.NewGuid();
        Guid[] owners = [owner1, failingOwner2, owner3];

        var sweepEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseSweep = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var processedOwners = new ConcurrentBag<(string Replica, Guid Owner)>();
        var activeSweeps = 0;
        var maxConcurrentSweeps = 0;

        async Task RunSweepBodyAsync(ProbeLeaderWorker worker, string replica, CancellationToken ct)
        {
            var current = Interlocked.Increment(ref activeSweeps);
            Interlocked.Exchange(ref maxConcurrentSweeps, Math.Max(Volatile.Read(ref maxConcurrentSweeps), current));
            try
            {
                sweepEntered.TrySetResult();
                await releaseSweep.Task.WaitAsync(ct);
                await worker.RunOwnersAsync(
                    owners,
                    (_, owner, _) =>
                    {
                        if (owner == failingOwner2)
                        {
                            throw new InvalidOperationException("Simulated per-owner failure.");
                        }

                        processedOwners.Add((replica, owner));
                        return Task.CompletedTask;
                    },
                    ct);
            }
            finally
            {
                Interlocked.Decrement(ref activeSweeps);
            }
        }

        using var workerA = new ProbeLeaderWorker(scopeFactory, leaderLockA, clock, lockName, (w, ct) => RunSweepBodyAsync(w, "A", ct));
        using var workerB = new ProbeLeaderWorker(scopeFactory, leaderLockB, clock, lockName, (w, ct) => RunSweepBodyAsync(w, "B", ct));

        await workerA.StartAsync(CancellationToken.None);
        await sweepEntered.Task.WaitAsync(TimeSpan.FromSeconds(10));

        // Start replica B while replica A holds the dedicated non-pooled session advisory lock
        await workerB.StartAsync(CancellationToken.None);
        await Task.Delay(150);
        Assert.Equal(1, Volatile.Read(ref activeSweeps));

        releaseSweep.TrySetResult();
        await workerA.FirstSweepCompleted.WaitAsync(TimeSpan.FromSeconds(10));

        await workerB.StopAsync(CancellationToken.None);
        await workerA.StopAsync(CancellationToken.None);

        Assert.Equal(1, maxConcurrentSweeps);
        var completed = processedOwners.ToArray();
        Assert.Equal(2, completed.Length);
        Assert.Contains(completed, x => x.Owner == owner1);
        Assert.Contains(completed, x => x.Owner == owner3);
        Assert.DoesNotContain(completed, x => x.Owner == failingOwner2);
    }

    private sealed class AlwaysFailingEmailSender : IEmailSender
    {
        private int _attempts;
        public int Attempts => Volatile.Read(ref _attempts);
        public bool IsConfigured => true;

        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct)
        {
            Interlocked.Increment(ref _attempts);
            throw new HttpRequestException("Brevo email API failed with HTTP 502");
        }
    }

    private sealed class ProbeLeaderWorker(
        IServiceScopeFactory scopes,
        PostgresWorkerLeaderLock leaderLock,
        TimeProvider clock,
        string lockName,
        Func<ProbeLeaderWorker, CancellationToken, Task> onSweep)
        : LeaderPeriodicWorker(scopes, leaderLock, clock, NullLogger.Instance, lockName, TimeSpan.FromHours(1))
    {
        private readonly TaskCompletionSource _firstSweepCompleted = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task FirstSweepCompleted => _firstSweepCompleted.Task;

        public Task RunOwnersAsync(
            IEnumerable<Guid> owners,
            Func<IServiceProvider, Guid, CancellationToken, Task> action,
            CancellationToken ct) => ExecutePerOwnerAsync(owners, action, ct);

        protected override async Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken)
        {
            await onSweep(this, stoppingToken);
            _firstSweepCompleted.TrySetResult();
        }
    }
}
