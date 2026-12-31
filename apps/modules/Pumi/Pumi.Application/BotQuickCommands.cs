// Purpose: Read wallet and budget snapshots for the private Zalo and Telegram chats without calling AI.
using System.Globalization;
using System.Text;
using Pumo.Ledger;
using Pumo.Planning;
using static Pumo.Pumi.PumiMessageFormatter;

namespace Pumo.Pumi;

/// <summary>Shared read-only bot commands. Only the owner of the verified chat binding supplies the query scope.</summary>
internal static class BotQuickCommands
{
    internal static async Task<string> BalanceAsync(Guid owner, ILedgerQueryFacade ledger, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var wallets = await ledger.ListSourceWalletsAsync(owner, ct);
        var unclassified = await ledger.CountUnclassifiedEntriesAsync(owner, ct);

        var active = wallets
            .Where(w => w.ArchivedAt is null && w.DeletedAt is null)
            .OrderByDescending(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd)
            .ToList();

        if (active.Count == 0)
        {
            return "Bạn chưa có ví nguồn nào đang hoạt động. Mở Pumo để tạo ví nhé.";
        }

        var isPendingReconcile = (WalletSummary w) =>
            w.AwaitingReconciliation || (w.ExcludeBalanceUntil is { } until && until > now);
        var total = active
            .Where(w => w.ExcludeBalanceUntil is null || w.ExcludeBalanceUntil <= now)
            .Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
        var sb = new StringBuilder();
        sb.Append("💰 Tổng số dư ví nguồn: ").Append(FormatVnd(total)).Append('\n');
        foreach (var w in active.Take(10))
        {
            sb.Append("\n• ").Append(BotReplyFormatter.SingleLine(w.Name));
            if (isPendingReconcile(w))
            {
                sb.Append(" · Chờ đối soát");
            }
            else
            {
                sb.Append(" · ").Append(FormatVnd(w.ConfirmedBalanceVnd ?? w.BalanceVnd));
            }
        }

        if (active.Count > 10)
        {
            sb.Append($"\n• … và {active.Count - 10} ví khác");
        }

        if (unclassified > 0)
        {
            sb.Append($"\n\n⚠️ Có {unclassified} giao dịch chờ phân loại trên Pumo.");
        }

        return sb.ToString();
    }

    internal static async Task<string> BudgetAsync(Guid owner, ILedgerQueryFacade ledger, IPlanningQueryFacade planning, CancellationToken ct)
    {
        var overview = await planning.GetBudgetOverviewAsync(owner, ct);

        if (overview.Budget is null)
        {
            return "Chưa có kỳ ngân sách đang mở. Mở Pumo → Ngân sách để bắt đầu kỳ mới nhé.";
        }

        var budgeted = overview.Budget.Lines
            .Where(l => l.AllocatedVnd > 0)
            .OrderByDescending(l => l.SpentVnd)
            .ToList();

        if (budgeted.Count == 0)
        {
            return "Kỳ hiện tại chưa có ví mục đích nào được phân bổ ngân sách.";
        }

        var purposes = await ledger.ListPurposeWalletsAsync(owner, ct);
        var purposeNames = purposes.ToDictionary(p => p.Id, p => p.Name);
        var totalAllocated = budgeted.Sum(l => l.AllocatedVnd);
        var totalSpent = budgeted.Sum(l => l.SpentVnd);
        var totalRemaining = totalAllocated - totalSpent;
        var pct = Math.Round(totalSpent * 100m / totalAllocated);
        var start = overview.Budget.StartOn.ToString("dd/MM", CultureInfo.InvariantCulture);
        var end = overview.Budget.EndOnExclusive.AddDays(-1).ToString("dd/MM", CultureInfo.InvariantCulture);

        var sb = new StringBuilder();
        sb.Append($"📊 Ngân sách kỳ {start} – {end}");
        sb.Append($"\n\nĐã chi: {FormatVnd(totalSpent)} / {FormatVnd(totalAllocated)} ({pct}%)");
        sb.Append(totalRemaining < 0
            ? $"\nVượt ngân sách: {FormatVnd(-totalRemaining)}"
            : $"\nCòn lại: {FormatVnd(totalRemaining)}");
        sb.Append("\n\nTheo ví mục đích");

        foreach (var line in budgeted.Take(10))
        {
            var name = BotReplyFormatter.SingleLine(purposeNames.GetValueOrDefault(line.PurposeId, "Ví mục đích"));
            var marker = line.RemainingVnd < 0 ? "🚨"
                : line.SpentVnd * 100m / line.AllocatedVnd >= 80m ? "⚠️" : "•";
            var status = line.RemainingVnd < 0 ? $"vượt {FormatVnd(-line.RemainingVnd)}" : $"còn {FormatVnd(line.RemainingVnd)}";
            sb.Append($"\n{marker} {name} · {status}\n   Đã chi {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)}");
        }

        if (budgeted.Count > 10)
        {
            sb.Append($"\n• … và {budgeted.Count - 10} mục khác");
        }

        return sb.ToString();
    }

    internal static string NormalizeSlashCommand(string lower)
    {
        if (!lower.StartsWith('/'))
        {
            return lower;
        }

        var spaceIndex = lower.IndexOf(' ');
        var token = spaceIndex >= 0 ? lower[..spaceIndex] : lower;
        var atIndex = token.IndexOf('@');
        return atIndex >= 0 ? token[..atIndex] : token;
    }
}
