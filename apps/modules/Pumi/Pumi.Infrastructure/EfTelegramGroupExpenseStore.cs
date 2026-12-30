// Purpose: EF Core persistence adapter for Telegram group expense splitting and debt settlement.
using Microsoft.EntityFrameworkCore;

namespace Pumo.Pumi;

/// <summary>EF Core implementation of <see cref="ITelegramGroupExpenseStore"/>.</summary>
internal sealed class EfTelegramGroupExpenseStore(PumiDbContext db) : ITelegramGroupExpenseStore
{
    public Task<TelegramGroupExpense?> FindByDedupKeyAsync(string chatId, string dedupKey, CancellationToken ct) =>
        db.TelegramGroupExpenses
            .AsNoTracking()
            .Include(x => x.Shares)
            .SingleOrDefaultAsync(x => x.TelegramChatId == chatId && x.MessageDedupKey == dedupKey, ct);

    public Task AddExpenseAsync(TelegramGroupExpense expense, CancellationToken ct) =>
        db.TelegramGroupExpenses.AddAsync(expense, ct).AsTask();

    public Task<List<TelegramGroupExpense>> ListOpenExpensesAsync(string chatId, int limit, CancellationToken ct) =>
        db.TelegramGroupExpenses
            .AsNoTracking()
            .Include(x => x.Shares)
            .Where(x => x.TelegramChatId == chatId && x.CancelledAt == null && x.Shares.Any(s => s.PaidAt == null))
            .OrderByDescending(x => x.CreatedAt)
            .Take(limit)
            .ToListAsync(ct);

    public async Task<(TelegramGroupExpenseShare Share, TelegramGroupExpense Expense)?> FindShareWithExpenseAsync(
        string chatId,
        Guid shareId,
        CancellationToken ct)
    {
        var share = await db.TelegramGroupExpenseShares
            .SingleOrDefaultAsync(x => x.Id == shareId && x.TelegramChatId == chatId, ct);
        if (share is null)
        {
            return null;
        }

        var expense = await db.TelegramGroupExpenses
            .Include(x => x.Shares)
            .SingleOrDefaultAsync(x => x.Id == share.ExpenseId && x.TelegramChatId == chatId, ct);
        return expense is null ? null : (share, expense);
    }

    public Task<TelegramGroupExpense?> FindExpenseAsync(string chatId, Guid expenseId, CancellationToken ct) =>
        db.TelegramGroupExpenses
            .Include(x => x.Shares)
            .SingleOrDefaultAsync(x => x.Id == expenseId && x.TelegramChatId == chatId, ct);

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}
