// Purpose: Implement EF Core persistence, Brevo HTTPS email adapter, background workers and DI wiring for Notifications.
using System.Linq.Expressions;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Mail;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Http.Resilience;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Polly.CircuitBreaker;
using Polly.Timeout;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Ledger;

namespace Pumo.Notifications;

/// <summary>EF Core DbContext owning the 'notifications' PostgreSQL schema.</summary>
public sealed class NotificationsDbContext(
    DbContextOptions<NotificationsDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<NotificationPreference> Preferences => Set<NotificationPreference>();
    public DbSet<EmailDelivery> Deliveries => Set<EmailDelivery>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("notifications");

        var notification = modelBuilder.Entity<Notification>().ToTable("notifications");
        notification.HasIndex(x => new { x.UserId, x.DeduplicationKey }).IsUnique();
        notification.HasIndex(x => new { x.UserId, x.CreatedAt });
        notification.HasIndex(x => new { x.TargetType, x.UserId })
            .HasDatabaseName("ix_notifications_active_target_owners")
            .HasFilter("\"ConditionActive\"");
        notification.Property(x => x.Kind).HasMaxLength(50);
        notification.Property(x => x.DeduplicationKey).HasMaxLength(240);
        notification.Property(x => x.Title).HasMaxLength(200);
        notification.Property(x => x.Message).HasMaxLength(2000);
        notification.Property(x => x.TargetType).HasMaxLength(50);

        modelBuilder.Entity<NotificationPreference>().ToTable("notification_preferences").HasKey(x => new { x.UserId, x.Kind });
        modelBuilder.Entity<NotificationPreference>().Property(x => x.Kind).HasMaxLength(50);

        var delivery = modelBuilder.Entity<EmailDelivery>().ToTable("email_deliveries");
        delivery.HasIndex(x => x.NotificationId).IsUnique();
        delivery.HasIndex(x => new { x.Status, x.NextAttemptAt });
        delivery.HasOne<Notification>().WithMany().HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Restrict);
        delivery.Property(x => x.Status).HasMaxLength(20)
            .HasConversion(status => EmailDeliveryStatusCodes.Format(status), code => EmailDeliveryStatusCodes.Parse(code));
        delivery.Property(x => x.LastError).HasMaxLength(100);
    }
}

/// <summary>PostgreSQL/EF Core implementation of INotificationStore.</summary>
internal sealed class EfNotificationStore(NotificationsDbContext db) : INotificationStore
{
    public Task<List<NotificationSummary>> ListAsync(Guid ownerId, int limit, int offset, CancellationToken ct) =>
        db.Notifications.AsNoTracking()
            .Where(x => x.UserId == ownerId)
            .OrderByDescending(x => x.CreatedAt)
            .ThenByDescending(x => x.Id)
            .Skip(offset)
            .Take(limit)
            .Select(x => new NotificationSummary(
                x.Id, x.Kind, x.Title, x.Message, x.TargetType, x.TargetId,
                x.ConditionActive, x.CreatedAt, x.ReadAt))
            .ToListAsync(ct);

    public Task<int> MarkReadAsync(Guid ownerId, Guid? notificationId, DateTimeOffset readAt, CancellationToken ct) =>
        db.Notifications
            .Where(x => x.UserId == ownerId && x.ReadAt == null &&
                        (notificationId == null || x.Id == notificationId))
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.ReadAt, readAt), ct);

    public Task<Dictionary<string, bool>> GetSavedPreferencesAsync(Guid ownerId, CancellationToken ct) =>
        db.Preferences.AsNoTracking()
            .Where(x => x.UserId == ownerId)
            .ToDictionaryAsync(x => x.Kind, x => x.EmailEnabled, ct);

    public async Task UpsertPreferenceAsync(Guid ownerId, string kind, bool enabled, CancellationToken ct)
    {
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO notifications.notification_preferences ("UserId", "Kind", "EmailEnabled")
            VALUES ({ownerId}, {kind}, {enabled}) ON CONFLICT ("UserId", "Kind")
            DO UPDATE SET "EmailEnabled" = EXCLUDED."EmailEnabled"
            """, ct);

        if (!enabled)
        {
            await CancelDeliveriesAsync(ownerId, x => x.Kind == kind, ct);
        }
    }

    public async Task<Dictionary<string, string>?> GetActiveNotificationSnapshotAsync(Guid ownerId, CancellationToken ct)
    {
        var activeRows = await db.Notifications.AsNoTracking()
            .Where(x => x.UserId == ownerId && x.ConditionActive)
            .Select(x => new { x.DeduplicationKey, x.Title, x.Message })
            .ToListAsync(ct);

        var snapshot = new Dictionary<string, string>(activeRows.Count, StringComparer.Ordinal);
        foreach (var row in activeRows)
        {
            snapshot[row.DeduplicationKey] = $"{row.Title}\n{row.Message}";
        }

        return snapshot;
    }

    public async Task<bool> UpsertDeduplicatedNotificationAsync(NotificationRequest request, DateTimeOffset now, CancellationToken ct)
    {
        if (!request.Active)
        {
            await DeactivateAndCancelAsync(request.UserId, x => x.DeduplicationKey == request.DeduplicationKey, ct);
            return false;
        }

        if (request.TargetType == "occurrence")
        {
            await DeactivateAndCancelAsync(
                request.UserId,
                x => x.TargetType == "occurrence" && x.TargetId == request.TargetId && x.Kind != request.Kind,
                ct);
        }
        else if (request.TargetType == "unclassified")
        {
            await DeactivateAndCancelAsync(
                request.UserId,
                x => x.TargetType == "unclassified" && x.TargetId == request.TargetId && x.DeduplicationKey != request.DeduplicationKey,
                ct);
        }

        var id = Guid.NewGuid();
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO notifications.notifications
                ("Id", "UserId", "Kind", "DeduplicationKey", "Title", "Message", "TargetType", "TargetId", "ConditionActive", "CreatedAt")
            VALUES ({id}, {request.UserId}, {request.Kind}, {request.DeduplicationKey}, {request.Title}, {request.Message},
                {request.TargetType}, {request.TargetId}, true, {now})
            ON CONFLICT ("UserId", "DeduplicationKey") DO NOTHING
            """, ct);

        if (inserted == 0)
        {
            var rearmed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE notifications.notifications
                SET "ConditionActive" = true,
                    "CreatedAt" = {now},
                    "ReadAt" = NULL,
                    "Title" = {request.Title},
                    "Message" = {request.Message}
                WHERE "UserId" = {request.UserId}
                  AND "DeduplicationKey" = {request.DeduplicationKey}
                  AND NOT "ConditionActive"
                """, ct);

            if (rearmed > 0)
            {
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT INTO notifications.email_deliveries
                        ("Id", "NotificationId", "Status", "Attempts", "NextAttemptAt", "LeaseToken", "LeaseUntil", "SentAt", "LastError")
                    SELECT {Guid.NewGuid()}, n."Id", 'pending', 0, {now}, NULL, NULL, NULL, NULL
                    FROM notifications.notifications n
                    WHERE n."UserId" = {request.UserId}
                      AND n."DeduplicationKey" = {request.DeduplicationKey}
                      AND EXISTS (SELECT 1 FROM notifications.notification_preferences
                          WHERE "UserId" = {request.UserId} AND "Kind" = {request.Kind} AND "EmailEnabled")
                    ON CONFLICT ("NotificationId") DO UPDATE
                    SET "Status" = 'pending',
                        "Attempts" = 0,
                        "NextAttemptAt" = EXCLUDED."NextAttemptAt",
                        "LeaseToken" = NULL,
                        "LeaseUntil" = NULL,
                        "SentAt" = NULL,
                        "LastError" = NULL
                    """, ct);
                return true;
            }

            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE notifications.notifications
                SET "Title" = {request.Title},
                    "Message" = {request.Message}
                WHERE "UserId" = {request.UserId}
                  AND "DeduplicationKey" = {request.DeduplicationKey}
                  AND "ConditionActive"
                  AND ("Title" <> {request.Title} OR "Message" <> {request.Message})
                """, ct);
            return false;
        }
        else
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO notifications.email_deliveries ("Id", "NotificationId", "Status", "Attempts", "NextAttemptAt")
                SELECT {Guid.NewGuid()}, {id}, 'pending', 0, {now}
                WHERE EXISTS (SELECT 1 FROM notifications.notification_preferences
                    WHERE "UserId" = {request.UserId} AND "Kind" = {request.Kind} AND "EmailEnabled")
                """, ct);
            return true;
        }
    }

    public Task ResolveByTargetAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct) =>
        DeactivateAndCancelAsync(userId, x => x.TargetType == targetType && x.TargetId == targetId, ct);

    public Task ResolveByTargetsAsync(Guid userId, string targetType, IReadOnlyCollection<Guid> targetIds, CancellationToken ct)
    {
        if (targetIds.Count == 0)
        {
            return Task.CompletedTask;
        }

        var nullableIds = targetIds.Select(static id => (Guid?)id).ToArray();
        return DeactivateAndCancelAsync(userId, x => x.TargetType == targetType && nullableIds.Contains(x.TargetId), ct);
    }

    public Task<List<Guid>> ListActiveTargetOwnersAsync(string targetType, CancellationToken ct) =>
        db.Notifications.AsNoTracking()
            .Where(x => x.TargetType == targetType && x.ConditionActive)
            .Select(x => x.UserId)
            .Distinct()
            .ToListAsync(ct);

    public Task<List<EmailDeliverySummary>> ListDeliveriesAsync(Guid ownerId, CancellationToken ct) =>
        (from d in db.Deliveries.AsNoTracking()
         join n in db.Notifications on d.NotificationId equals n.Id
         where n.UserId == ownerId
         orderby n.CreatedAt descending
         select new EmailDeliverySummary(
             d.Id, d.NotificationId, EmailDeliveryStatusCodes.Format(d.Status),
             d.Attempts, d.NextAttemptAt, d.SentAt, d.LastError))
        .Take(200)
        .ToListAsync(ct);

    public async Task<Guid?> ClaimNextDueDeliveryAsync(
        Guid leaseToken,
        DateTimeOffset now,
        DateTimeOffset leaseUntil,
        CancellationToken ct)
    {
        await db.Deliveries
            .Where(x => x.Status == EmailDeliveryStatus.Sending && x.LeaseUntil <= now && x.Attempts >= 8)
            .ExecuteUpdateAsync(u => u
                .SetProperty(x => x.Status, EmailDeliveryStatus.Failed)
                .SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.LastError, "LeaseExpired"), ct);

        var candidate = await db.Deliveries.FromSqlInterpolated($"""
            SELECT * FROM notifications.email_deliveries
            WHERE (("Status" = 'pending' AND "NextAttemptAt" <= {now})
                OR ("Status" = 'sending' AND "LeaseUntil" <= {now})) AND "Attempts" < 8
            ORDER BY "NextAttemptAt", "Id" LIMIT 1 FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);

        var delivery = candidate.SingleOrDefault();
        if (delivery is null)
        {
            return null;
        }

        delivery.Claim(leaseToken, leaseUntil);
        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
        return delivery.Id;
    }

    public async Task<ClaimedDeliveryContext> GetClaimedDeliveryContextAsync(Guid deliveryId, CancellationToken ct)
    {
        var claimed = await db.Deliveries.AsNoTracking().SingleAsync(x => x.Id == deliveryId, ct);
        var notice = await db.Notifications.AsNoTracking().SingleAsync(x => x.Id == claimed.NotificationId, ct);
        var enabled = await db.Preferences.AnyAsync(
            x => x.UserId == notice.UserId && x.Kind == notice.Kind && x.EmailEnabled, ct);

        return new ClaimedDeliveryContext(
            deliveryId, claimed.Attempts, notice.UserId, notice.Kind,
            notice.Title, notice.Message, notice.ConditionActive, enabled);
    }

    public Task CompleteDeliveryAttemptAsync(
        Guid deliveryId,
        Guid leaseToken,
        EmailDeliveryStatus status,
        DateTimeOffset? sentAt,
        DateTimeOffset nextAttemptAt,
        string? lastError,
        CancellationToken ct) =>
        db.Deliveries
            .Where(x => x.Id == deliveryId && x.LeaseToken == leaseToken && x.Status == EmailDeliveryStatus.Sending)
            .ExecuteUpdateAsync(u => u
                .SetProperty(x => x.Status, status)
                .SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null)
                .SetProperty(x => x.SentAt, sentAt)
                .SetProperty(x => x.NextAttemptAt, nextAttemptAt)
                .SetProperty(x => x.LastError, lastError), ct);

    private async Task DeactivateAndCancelAsync(
        Guid userId,
        Expression<Func<Notification, bool>> predicate,
        CancellationToken ct)
    {
        var deactivated = await db.Notifications
            .Where(x => x.UserId == userId && x.ConditionActive)
            .Where(predicate)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.ConditionActive, false), ct);
        if (deactivated > 0)
        {
            await CancelDeliveriesAsync(userId, x => !x.ConditionActive, ct);
        }
    }

    private Task<int> CancelDeliveriesAsync(
        Guid userId,
        Expression<Func<Notification, bool>> notificationFilter,
        CancellationToken ct)
    {
        var matching = db.Notifications.Where(n => n.UserId == userId).Where(notificationFilter);
        return db.Deliveries
            .Where(d => (d.Status == EmailDeliveryStatus.Pending || d.Status == EmailDeliveryStatus.Failed) &&
                        matching.Any(n => n.Id == d.NotificationId))
            .ExecuteUpdateAsync(u => u.SetProperty(d => d.Status, EmailDeliveryStatus.Cancelled), ct);
    }
}

/// <summary>Brevo HTTPS transactional email adapter (port 443, compatible with cloud hosts that block outbound SMTP).</summary>
public sealed class BrevoEmailSender(IHttpClientFactory httpClients, IOptions<EmailOptions> options) : IEmailSender
{
    internal const string HttpClientName = "BrevoEmail";

    public string AppBaseUrl => NotificationEmailFormatter.NormalizeAppBaseUrl(options.Value.AppUrl);

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(options.Value.ApiKey) &&
        MailAddress.TryCreate(options.Value.From, out _) &&
        Uri.TryCreate(options.Value.BaseUrl, UriKind.Absolute, out var uri) &&
        (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp);

    private static readonly System.Text.Json.JsonSerializerOptions MailJson = new(System.Text.Json.JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
    };

    public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct) =>
        SendCoreAsync(deliveryId, recipient, subject, message, null, ct);

    public Task SendWithHtmlAsync(Guid deliveryId, string recipient, string subject, string message, string html, CancellationToken ct) =>
        SendCoreAsync(deliveryId, recipient, subject, message, html, ct);

    private async Task SendCoreAsync(Guid deliveryId, string recipient, string subject, string message, string? html, CancellationToken ct)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("Brevo HTTPS email is not configured (requires Notifications:Email:ApiKey and Notifications:Email:From).");
        }

        var config = options.Value;
        using var request = new HttpRequestMessage(HttpMethod.Post, config.BaseUrl.Trim())
        {
            Content = JsonContent.Create(new
            {
                sender = new
                {
                    name = string.IsNullOrWhiteSpace(config.FromName) ? "Pumo" : config.FromName.Trim(),
                    email = config.From!.Trim()
                },
                to = new[] { new { email = recipient.Trim() } },
                subject,
                textContent = message,
                htmlContent = html,
                headers = new Dictionary<string, string>
                {
                    ["X-Pumo-Delivery-Id"] = deliveryId.ToString()
                }
            }, options: MailJson)
        };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Add("api-key", config.ApiKey!.Trim());

        var client = httpClients.CreateClient(HttpClientName);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, timeout.Token);
        }
        catch (Exception error) when (error is TimeoutRejectedException or BrokenCircuitException)
        {
            throw new HttpRequestException("Brevo email API timed out or circuit is open.", error);
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                var excerpt = await HttpResponseErrorReader.ReadExcerptAsync(response, timeout.Token);
                throw new HttpRequestException($"Brevo email API failed with HTTP {(int)response.StatusCode}{excerpt}");
            }
        }
    }
}

/// <summary>Hosted background worker draining leased outbound email deliveries.</summary>
public sealed class EmailDeliveryWorker(
    IServiceScopeFactory scopes,
    TimeProvider clock,
    ILogger<EmailDeliveryWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10), clock);
        try
        {
            do
            {
                try
                {
                    for (var batch = 0; batch < 20; batch++)
                    {
                        await using var scope = scopes.CreateAsyncScope();
                        if (!await scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>().ProcessNextAsync(stoppingToken))
                        {
                            break;
                        }
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception error)
                {
                    logger.LogError(error, "Unable to process notification email deliveries.");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Graceful host shutdown.
        }
    }
}

/// <summary>Hosted background worker generating daily unclassified transaction digests with per-owner fault isolation.</summary>
public sealed class UnclassifiedDigestWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<UnclassifiedDigestWorker> logger)
    : LeaderPeriodicWorker(scopes, leaderLock, clock, logger, "worker:unclassified-digest", TimeSpan.FromMinutes(15))
{
    /// <inheritdoc />
    protected override async Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        var owners = await services.GetRequiredService<UnclassifiedDigestProcessor>().ResolveSweepOwnersAsync(stoppingToken);
        await ExecutePerOwnerAsync(
            owners,
            (sp, owner, ct) => sp.GetRequiredService<UnclassifiedDigestProcessor>().ProcessOwnerAsync(owner, ct),
            stoppingToken);
    }
}

/// <summary>DI registration entry point for the Notifications bounded context.</summary>
public static class NotificationsModule
{
    public static IServiceCollection AddNotificationsModule(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddModuleDbContext<NotificationsDbContext>("notifications");
        services.AddScoped<INotificationStore, EfNotificationStore>();
        services.AddScoped<NotificationService>();
        services.AddScoped<INotificationPublisher>(sp => sp.GetRequiredService<NotificationService>());
        services.AddScoped<EmailDeliveryProcessor>();
        services.Configure<EmailOptions>(configuration.GetSection("Notifications:Email"));
        services.AddHttpClient(BrevoEmailSender.HttpClientName, client =>
        {
            client.DefaultRequestHeaders.UserAgent.ParseAdd("Pumo-Api/1.0");
            client.Timeout = Timeout.InfiniteTimeSpan;
        }).AddStandardResilienceHandler(options =>
        {
            options.AttemptTimeout.Timeout = TimeSpan.FromSeconds(15);
            options.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(15);
            options.CircuitBreaker.SamplingDuration = TimeSpan.FromSeconds(30);
            // Non-idempotent transactional email POST: durable backoff retries are owned by EmailDeliveryProcessor.
            options.Retry.ShouldHandle = _ => ValueTask.FromResult(false);
        });
        services.AddSingleton<IEmailSender, BrevoEmailSender>();
        services.AddHostedService<EmailDeliveryWorker>();
        services.AddScoped<UnclassifiedDigestProcessor>();
        services.AddHostedService<UnclassifiedDigestWorker>();
        return services;
    }
}
