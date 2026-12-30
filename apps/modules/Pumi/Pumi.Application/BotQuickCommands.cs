// Purpose: Read wallet and budget snapshots for the private Zalo and Telegram chats without calling AI.
using System.Globalization;
using System.Text;
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

/// <summary>Shared read-only bot commands. Only the owner of the verified chat binding supplies the query scope.</summary>
internal static class BotQuickCommands
{
    internal static async Task<string> BalanceAsync(Guid owner, ILedgerQueryFacade ledger, CancellationToken ct)
    {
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

        var total = active.Sum(w => w.ConfirmedBalanceVnd ?? w.BalanceVnd);
        var sb = new StringBuilder();
        sb.Append("💰 Tổng số dư ví nguồn: ").Append(FormatVnd(total));
        foreach (var w in active.Take(10))
        {
            sb.Append("\n• ").Append(w.Name).Append(": ").Append(FormatVnd(w.ConfirmedBalanceVnd ?? w.BalanceVnd));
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
        sb.Append($"\nĐã chi: {FormatVnd(totalSpent)} / {FormatVnd(totalAllocated)} ({pct}%)");
        sb.Append(totalRemaining < 0
            ? $"\nVượt ngân sách: {FormatVnd(-totalRemaining)}"
            : $"\nCòn lại: {FormatVnd(totalRemaining)}");
        sb.Append('\n');

        foreach (var line in budgeted.Take(10))
        {
            var name = purposeNames.GetValueOrDefault(line.PurposeId, "Ví mục đích");
            if (line.RemainingVnd < 0)
            {
                sb.Append($"\n🚨 {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (vượt {FormatVnd(-line.RemainingVnd)})");
            }
            else if (line.SpentVnd * 100m / line.AllocatedVnd >= 80m)
            {
                sb.Append($"\n⚠️ {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (còn {FormatVnd(line.RemainingVnd)})");
            }
            else
            {
                sb.Append($"\n• {name}: {FormatVnd(line.SpentVnd)} / {FormatVnd(line.AllocatedVnd)} (còn {FormatVnd(line.RemainingVnd)})");
            }
        }

        if (budgeted.Count > 10)
        {
            sb.Append($"\n• … và {budgeted.Count - 10} mục khác");
        }

        return sb.ToString();
    }

    private static string FormatVnd(long amount)
    {
        var formatted = amount.ToString("#,0", CultureInfo.InvariantCulture).Replace(',', '.');
        return $"{formatted} ₫";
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
