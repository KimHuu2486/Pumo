// Purpose: Domain entities representing shared group expenses and per-member debts inside Telegram group chats.
namespace Pumo.Pumi;

/// <summary>One shared bill recorded in a Telegram group chat, with the payer absorbing any integer rounding remainder.</summary>
public sealed class TelegramGroupExpense
{
    public Guid Id { get; set; }
    public string TelegramChatId { get; set; } = "";
    public string? MessageDedupKey { get; set; }
    public string PayerTelegramUserId { get; set; } = "";
    public string PayerDisplayName { get; set; } = "";
    public string Description { get; set; } = "";
    public long TotalAmountVnd { get; set; }
    public int ParticipantCount { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public List<TelegramGroupExpenseShare> Shares { get; set; } = [];
}

/// <summary>One non-payer participant's share owed to the payer for a <see cref="TelegramGroupExpense"/>.</summary>
public sealed class TelegramGroupExpenseShare
{
    public Guid Id { get; set; }
    public Guid ExpenseId { get; set; }
    public string TelegramChatId { get; set; } = "";
    public string DebtorKey { get; set; } = "";
    public string DebtorDisplayName { get; set; } = "";
    public bool IsNamed { get; set; }
    public long AmountVnd { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public string? SettledByTelegramUserId { get; set; }
    public string? SettledByName { get; set; }
}
