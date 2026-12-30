// Purpose: Verify all 13 notification kinds and registration warning render safe, consistent Pumo HTML emails.
using Pumo.BuildingBlocks;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class NotificationEmailFormatterTests
{
    [Fact]
    public void FormatNotification_CoversEverySupportedKindWithCtaAndSettingsLink()
    {
        var sentAt = new DateTimeOffset(2026, 12, 30, 4, 15, 0, TimeSpan.Zero); // 11:15 VN
        foreach (var kind in NotificationKinds.All)
        {
            var context = new ClaimedDeliveryContext(
                Guid.NewGuid(),
                1,
                Guid.NewGuid(),
                kind,
                $"Tiêu đề {kind}",
                "Tiền nhà · 3.500.000 đ · đến hạn 30/12/2026",
                true,
                true);

            var formatted = NotificationEmailFormatter.FormatNotification(context, "https://staging.pumo.uk/", sentAt);

            Assert.StartsWith("Pumo – ", formatted.Subject, StringComparison.Ordinal);
            Assert.Contains("Quản lý thông báo qua email", formatted.HtmlBody, StringComparison.Ordinal);
            Assert.Contains("https://staging.pumo.uk/#/settings", formatted.HtmlBody, StringComparison.Ordinal);
            Assert.Contains("https://staging.pumo.uk/#/", formatted.TextBody, StringComparison.Ordinal);
            Assert.Contains("11:15 30/12/2026", formatted.HtmlBody, StringComparison.Ordinal);
            Assert.Contains("&bull;", formatted.HtmlBody, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void FormatNotification_EncodesDynamicHtmlAndPreventsScriptInjection()
    {
        var context = new ClaimedDeliveryContext(
            Guid.NewGuid(),
            1,
            Guid.NewGuid(),
            NotificationKinds.SyncError,
            "Cảnh báo <script>alert(1)</script>",
            "Ví \"MB\" & <img src=x onerror=alert(1)>",
            true,
            true);

        var formatted = NotificationEmailFormatter.FormatNotification(context, "https://pumo.uk");

        Assert.DoesNotContain("<script>", formatted.HtmlBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<img src=x", formatted.HtmlBody, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("&lt;script&gt;alert(1)&lt;/script&gt;", formatted.HtmlBody, StringComparison.Ordinal);
        Assert.Contains("&quot;MB&quot; &amp;", formatted.HtmlBody, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null, "https://pumo.uk")]
    [InlineData("", "https://pumo.uk")]
    [InlineData("javascript:alert(1)", "https://pumo.uk")]
    [InlineData("ftp://pumo.uk", "https://pumo.uk")]
    [InlineData("https://staging.pumo.uk/", "https://staging.pumo.uk")]
    [InlineData("http://127.0.0.1:5173/", "http://127.0.0.1:5173")]
    public void NormalizeAppBaseUrl_OnlyAllowsSafeAbsoluteUrls(string? raw, string expected)
    {
        Assert.Equal(expected, NotificationEmailFormatter.NormalizeAppBaseUrl(raw));
    }

    [Fact]
    public void FormatRegistrationWarning_UsesUnifiedSecurityTemplate()
    {
        var formatted = NotificationEmailFormatter.FormatRegistrationWarning("https://pumo.uk/");

        Assert.Equal("Pumo – Có người đăng ký bằng email của bạn", formatted.Subject);
        Assert.Contains("Bảo mật", formatted.HtmlBody, StringComparison.Ordinal);
        Assert.Contains("https://pumo.uk/#/login", formatted.HtmlBody, StringComparison.Ordinal);
        Assert.Contains("https://pumo.uk/#/recover", formatted.HtmlBody, StringComparison.Ordinal);
        Assert.Contains("Lưu ý bảo mật:", formatted.HtmlBody, StringComparison.Ordinal);
    }

    [Fact]
    public async Task EmailDeliveryProcessor_DispatchesHtmlViaSendWithHtmlAsync()
    {
        var userId = Guid.NewGuid();
        var deliveryId = Guid.NewGuid();
        var store = new SingleDeliveryStore(new ClaimedDeliveryContext(
            deliveryId, 1, userId, NotificationKinds.BudgetExceeded,
            "Ngân sách đã hết hoặc vượt hạn mức", "Ăn uống: đã dùng 2.100.000 đ / 2.000.000 đ.", true, true));
        var sender = new CapturingHtmlEmailSender();
        var processor = new EmailDeliveryProcessor(
            new NoOpUnitOfWork(), store, sender, new SingleDirectory(userId, "user@example.com"), TimeProvider.System);

        Assert.True(await processor.ProcessNextAsync());
        Assert.Equal("Pumo – Ngân sách đã hết hoặc vượt hạn mức", sender.LastSubject);
        Assert.NotNull(sender.LastHtml);
        Assert.Contains("https://pumo.uk/#/budgets", sender.LastHtml, StringComparison.Ordinal);
        Assert.Contains("2.100.000", sender.LastHtml, StringComparison.Ordinal);
        Assert.Equal(EmailDeliveryStatus.Sent, store.FinalStatus);
    }

    private sealed class CapturingHtmlEmailSender : IEmailSender
    {
        public bool IsConfigured => true;
        public string? LastSubject { get; private set; }
        public string? LastHtml { get; private set; }

        public Task SendAsync(Guid deliveryId, string recipient, string subject, string message, CancellationToken ct) =>
            Task.CompletedTask;

        public Task SendWithHtmlAsync(Guid deliveryId, string recipient, string subject, string message, string html, CancellationToken ct)
        {
            LastSubject = subject;
            LastHtml = html;
            return Task.CompletedTask;
        }
    }

    private sealed class SingleDirectory(Guid userId, string email) : IIdentityDirectory
    {
        public Task<string?> FindEmailAsync(Guid id, CancellationToken ct = default) =>
            Task.FromResult(id == userId ? email : null);
    }

    private sealed class NoOpUnitOfWork : IUnitOfWork
    {
        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> action, System.Data.IsolationLevel isolationLevel = System.Data.IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            action(ct);
        public Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> action, System.Data.IsolationLevel isolationLevel = System.Data.IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            action(ct);
        public Task AcquireOwnerLockAsync(Guid ownerId, int @namespace, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int @namespace, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class SingleDeliveryStore(ClaimedDeliveryContext context) : INotificationStore
    {
        private bool _claimed;
        public EmailDeliveryStatus? FinalStatus { get; private set; }

        public Task<List<NotificationSummary>> ListAsync(Guid ownerId, int limit, int offset, CancellationToken ct) => Task.FromResult<List<NotificationSummary>>([]);
        public Task<int> MarkReadAsync(Guid ownerId, Guid? notificationId, DateTimeOffset readAt, CancellationToken ct) => Task.FromResult(0);
        public Task<Dictionary<string, bool>> GetSavedPreferencesAsync(Guid ownerId, CancellationToken ct) => Task.FromResult<Dictionary<string, bool>>([]);
        public Task UpsertPreferenceAsync(Guid ownerId, string kind, bool enabled, CancellationToken ct) => Task.CompletedTask;
        public Task<bool> UpsertDeduplicatedNotificationAsync(NotificationRequest request, DateTimeOffset now, CancellationToken ct) => Task.FromResult(false);
        public Task ResolveByTargetAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct) => Task.CompletedTask;
        public Task<List<Guid>> ListActiveTargetOwnersAsync(string targetType, CancellationToken ct) => Task.FromResult<List<Guid>>([]);
        public Task<List<EmailDeliverySummary>> ListDeliveriesAsync(Guid ownerId, CancellationToken ct) => Task.FromResult<List<EmailDeliverySummary>>([]);
        public Task<Guid?> ClaimNextDueDeliveryAsync(Guid leaseToken, DateTimeOffset now, DateTimeOffset leaseUntil, CancellationToken ct)
        {
            if (_claimed) return Task.FromResult<Guid?>(null);
            _claimed = true;
            return Task.FromResult<Guid?>(context.DeliveryId);
        }
        public Task<ClaimedDeliveryContext> GetClaimedDeliveryContextAsync(Guid deliveryId, CancellationToken ct) => Task.FromResult(context);
        public Task CompleteDeliveryAttemptAsync(Guid deliveryId, Guid leaseToken, EmailDeliveryStatus status, DateTimeOffset? sentAt, DateTimeOffset nextAttemptAt, string? lastError, CancellationToken ct)
        {
            FinalStatus = status;
            return Task.CompletedTask;
        }
    }
}
