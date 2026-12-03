// Purpose: Publish a consistent, deduplicated warning for every linked-wallet reconciliation transition.
using Pumo.Notifications;
using Pumo.Shared;

namespace Pumo.Ledger;

internal static class ReconciliationNotifications
{
    internal static Task PublishAsync(INotificationPublisher notices, SourceWallet wallet, TimeProvider clock, CancellationToken ct) =>
        notices.PublishAsync(new NotificationRequest(
            wallet.UserId,
            NotificationKinds.SyncError,
            $"sync:{wallet.Id}:{BusinessCalendar.Today(clock):yyyy-MM-dd}",
            "Đồng bộ ngân hàng cần kiểm tra",
            $"Ví {wallet.Name} cần đối soát. Hãy kiểm tra và xác nhận lại số dư hiện tại.",
            "source",
            wallet.Id), ct);
}
