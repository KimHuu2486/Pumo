// Purpose: Define Ledger persistence and bank gateway ports plus FluentValidation input rules.
using FluentValidation;
using Pumo.Shared.Validation;

namespace Pumo.Ledger;

/// <summary>Page of external bank movements together with a flag indicating whether provider pagination truncated older entries.</summary>
public sealed record BankMovementPage(IReadOnlyList<BankMovement> Movements, bool IsTruncated = false);

/// <summary>Provider-neutral gateway port for reading linked bank/e-wallet accounts and movements.</summary>
public interface IBankGateway
{
    Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct);
    Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct);
    Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct);

    /// <summary>Lists movements together with provider pagination truncation metadata.</summary>
    async Task<BankMovementPage> ListMovementPageAsync(string id, CancellationToken ct) =>
        new(await ListMovementsAsync(id, ct), IsTruncated: false);
}

/// <summary>Development simulator port for provisioning demo accounts in XePay without coupling API to Infrastructure.</summary>
public interface IBankSimulatorGateway
{
    Task<LinkedAccount> OpenAccountAsync(Guid ownerId, string institution, string name, long openingBalanceVnd, CancellationToken ct);
}

/// <summary>OAuth 2.0 token bundle issued by an external Open Banking provider.</summary>
public sealed record OAuthTokenSet(string AccessToken, string? RefreshToken, DateTimeOffset ExpiresAt);

/// <summary>Public status projection of a user's SePay OAuth 2.0 connection.</summary>
public sealed record SePayConnectionStatus(
    bool OAuthEnabled,
    bool XePayEnabled,
    bool Connected,
    DateTimeOffset? ConnectedAt,
    bool WebhookRegistered);

/// <summary>Symmetric authenticated-encryption port for storing OAuth tokens safely at rest.</summary>
public interface ITokenProtector
{
    string Protect(string plaintext);
    string Unprotect(string protectedText);
}

/// <summary>HTTP client port encapsulating SePay OAuth 2.0 authorization, token refresh, account/transaction queries and webhook setup.</summary>
public interface ISePayOAuthClient
{
    string BuildAuthorizeUrl(string redirectUri, string state);
    Task<OAuthTokenSet> ExchangeCodeAsync(string code, string redirectUri, CancellationToken ct);
    Task<OAuthTokenSet> RefreshTokenAsync(string refreshToken, CancellationToken ct);
    Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(string accessToken, CancellationToken ct);
    Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string accessToken, string accountNumber, CancellationToken ct);

    /// <summary>Lists SePay transactions together with whether the 500-item pagination ceiling was hit.</summary>
    async Task<BankMovementPage> ListMovementPageAsync(string accessToken, string accountNumber, CancellationToken ct) =>
        new(await ListMovementsAsync(accessToken, accountNumber, ct), IsTruncated: false);

    Task<string?> EnsureWebhookAsync(string accessToken, string webhookUrl, string webhookApiKey, CancellationToken ct, string? rotationIds = null);
    Task<bool> DeleteWebhookAsync(string accessToken, string webhookId, CancellationToken ct);
}

/// <summary>Persistence port for source wallets, purpose wallets, ledger entries and financial aggregations.</summary>
public interface ILedgerStore
{
    /// <summary>Persists an OAuth nonce and removes expired nonce records.</summary>
    Task AddOAuthSessionAsync(SePayOAuthSession session, DateTimeOffset now, CancellationToken ct) => throw new NotSupportedException();
    /// <summary>Loads an OAuth nonce for consumption under the owner's bank-connection lock.</summary>
    Task<SePayOAuthSession?> FindOAuthSessionAsync(string stateHash, CancellationToken ct) => throw new NotSupportedException();
    /// <summary>Deletes a consumed OAuth nonce.</summary>
    Task RemoveOAuthSessionAsync(SePayOAuthSession session, CancellationToken ct) => throw new NotSupportedException();
    /// <summary>Checks a namespaced provider event across all wallets, including unlinked and deleted history.</summary>
    Task<bool> OwnerProviderMovementExistsAsync(Guid owner, string provider, string eventId, CancellationToken ct) => throw new NotSupportedException();
    /// <summary>Batch checks namespaced provider events across all owner history, including unlinked and deleted wallets.</summary>
    Task<HashSet<string>> FindExistingOwnerProviderEventIdsAsync(Guid owner, string provider, IReadOnlyCollection<string> providerEventIds, CancellationToken ct) => throw new NotSupportedException();
    Task<BankConnection?> FindBankConnectionAsync(Guid userId, string provider, CancellationToken ct);
    Task<BankConnection?> FindBankConnectionReadOnlyAsync(Guid userId, string provider, CancellationToken ct);
    Task AddBankConnectionAsync(BankConnection connection, CancellationToken ct);
    Task RemoveBankConnectionAsync(BankConnection connection, CancellationToken ct);

    Task<SourceWallet?> FindLifecycleWalletAsync(Guid owner, Guid id, CancellationToken ct);
    Task<bool> HasSourceHistoryAsync(Guid owner, Guid id, CancellationToken ct);
    Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct);
    Task ExpireArchivesAsync(DateTimeOffset cutoff, CancellationToken ct);
    Task<long> SumConfirmedBalanceAsync(Guid userId, CancellationToken ct);
    Task<Dictionary<Guid, long>> SumPurposeSpendingAsync(Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, CancellationToken ct);
    Task<Dictionary<Guid, string>> GetPurposeNamesAsync(Guid userId, CancellationToken ct);
    Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct);
    Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct);

    Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct);
    /// <summary>Lists non-deleted goal expense entries owned by the user within the UTC interval.</summary>
    Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct);
    Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct);
    Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct);
    Task<(int SourceCount, int PurposeCount)> CountWalletsAsync(Guid userId, CancellationToken ct);
    Task<bool> SourceNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct);
    Task<bool> PurposeNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct);
    Task<bool> LinkedAccountOrNameExistsAsync(string provider, string providerAccountId, Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct);
    Task<HashSet<string>> FindLinkedAccountIdsAsync(string provider, IReadOnlyCollection<string> accountIds, CancellationToken ct);
    Task<Guid?> FindOwnerByLinkedAccountAsync(string provider, string providerAccountId, CancellationToken ct);
    Task<string?> FindLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct);

    Task<SourceWallet?> FindSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct);
    Task<List<SourceWallet>> ListActiveLinkedWalletsAsync(Guid userId, string provider, CancellationToken ct) =>
        Task.FromResult<List<SourceWallet>>([]);
    Task<SourceWallet?> FindLinkedWalletByAccountAsync(string provider, string providerAccountId, CancellationToken ct);
    Task<Dictionary<Guid, SourceWallet>> FindManualWalletsByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct);
    Task<PurposeWallet?> FindPurposeWalletAsync(Guid userId, Guid purposeId, CancellationToken ct);
    Task<List<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct);
    Task<List<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct);
    Task AddSourceWalletAsync(SourceWallet wallet, CancellationToken ct);
    Task AddPurposeWalletAsync(PurposeWallet wallet, CancellationToken ct);
    Task<bool> HasAnyEntriesForPurposeAsync(Guid userId, Guid purposeId, CancellationToken ct) => Task.FromResult(false);
    void RemovePurposeWallet(PurposeWallet wallet) { }
    Task<List<ClassificationRuleSummary>> ListClassificationRulesAsync(Guid userId, CancellationToken ct) => Task.FromResult<List<ClassificationRuleSummary>>([]);
    Task<ClassificationRule?> FindClassificationRuleByPatternAsync(Guid userId, string normalizedPattern, bool isExpense, CancellationToken ct) => Task.FromResult<ClassificationRule?>(null);
    Task<ClassificationRule?> FindClassificationRuleByIdAsync(Guid userId, Guid ruleId, CancellationToken ct) => Task.FromResult<ClassificationRule?>(null);
    Task<int> CountClassificationRulesAsync(Guid userId, CancellationToken ct) => Task.FromResult(0);
    Task AddClassificationRuleAsync(ClassificationRule rule, CancellationToken ct) => Task.CompletedTask;
    void RemoveClassificationRule(ClassificationRule rule) { }

    Task<LedgerEntry?> FindEntryAsync(Guid userId, Guid entryId, CancellationToken ct);
    Task<LedgerEntry?> FindEntryIncludingDeletedByRequestAsync(Guid userId, Guid requestId, CancellationToken ct);
    Task<List<LedgerEntry>> FindEntriesByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct);
    /// <summary>Loads an owner's transfer legs, including soft-deleted rows for idempotent deletion.</summary>
    Task<List<LedgerEntry>> FindTransferLegsIncludingDeletedAsync(Guid userId, Guid transferId, CancellationToken ct);
    Task<bool> ProviderMovementExistsAsync(Guid walletId, string providerEventId, CancellationToken ct);
    Task<HashSet<string>> FindExistingProviderEventIdsAsync(Guid walletId, IReadOnlyCollection<string> providerEventIds, CancellationToken ct);
    /// <summary>Loads all stored provider entries for one owner's wallet after a confirmation cutoff, including soft-deleted history.</summary>
    Task<List<LedgerEntry>> ListStoredProviderEntriesAfterAsync(Guid userId, Guid walletId, DateTimeOffset after, CancellationToken ct) => throw new NotSupportedException();
    Task<bool> TransferIncomingLegExistsAsync(Guid userId, Guid transferId, Guid toWalletId, CancellationToken ct);
    Task<bool> ManualTransferCounterpartExistsAsync(Guid userId, Guid transferId, Guid excludeEntryId, Guid manualWalletId, CancellationToken ct);
    Task<int> CountManualEntriesCreatedInRangeAsync(Guid userId, DateTimeOffset dayStartUtc, DateTimeOffset dayEndUtc, CancellationToken ct);
    Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, int offset, CancellationToken ct, bool? isClassified = null);
    /// <summary>Searches non-transfer entries in a UTC window with optional note, wallet, direction and amount filters.</summary>
    Task<List<EntrySummary>> SearchEntriesAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        string? keyword,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        bool? isExpense,
        long? minAmountVnd,
        long? maxAmountVnd,
        int limit,
        CancellationToken ct,
        bool? isClassified = null) => Task.FromResult<List<EntrySummary>>([]);
    /// <summary>Aggregates non-transfer entries by Vietnam day, wallet and classification.</summary>
    Task<List<DailySpending>> AggregateDailyAsync(Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, CancellationToken ct);

    Task<List<SpendingGroup>> AggregateScopedReportAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        CancellationToken ct);
    Task AddEntryAsync(LedgerEntry entry, CancellationToken ct);
    Task AddEntriesAsync(IEnumerable<LedgerEntry> entries, CancellationToken ct);

    Task SaveChangesAsync(CancellationToken ct);
}

internal sealed record ManualEntryInput(
    Guid RequestId,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note,
    bool IsExpense,
    Guid? PurposeWalletId,
    Guid? GoalId);

internal sealed record ManualTransferInput(
    Guid RequestId,
    Guid FromWalletId,
    Guid ToWalletId,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note);

internal sealed record ManualEditInput(long? AmountVnd, DateTimeOffset? OccurredAt, string? Note);
internal sealed record WalletAppearanceInput(string Color, string Icon);
internal sealed record ReportRangeInput(DateOnly StartOn, DateOnly EndOnExclusive);

internal sealed class ReportRangeInputValidator : AbstractValidator<ReportRangeInput>
{
    public ReportRangeInputValidator()
    {
        RuleFor(input => input.StartOn).GreaterThanOrEqualTo(new DateOnly(1900, 1, 1));
        RuleFor(input => input.EndOnExclusive).GreaterThan(input => input.StartOn);
    }
}

internal sealed class SourceTypeValidator : TextInputValidator
{
    public SourceTypeValidator() : base("SourceType") =>
        RuleFor(type => type)
            .Must(type => type is "cash" or "bank" or "ewallet")
            .WithMessage("Loại ví nguồn không hợp lệ.")
            .OverridePropertyName("SourceType");
}

/// <summary>Shared bounds for user-entered transaction timestamps (U206/U207: not after the current time).</summary>
internal static class OccurredAtRules
{
    /// <summary>Earliest accepted transaction timestamp.</summary>
    internal static readonly DateTimeOffset MinOccurredAt = new(1900, 1, 1, 0, 0, 0, TimeSpan.Zero);

    /// <summary>Clock-skew allowance between the client device and the server.</summary>
    internal static readonly TimeSpan FutureTolerance = TimeSpan.FromMinutes(5);

    /// <summary>Rejects default, pre-1900 or future timestamps for manual ledger writes.</summary>
    internal static void EnsureValid(DateTimeOffset occurredAt, DateTimeOffset now)
    {
        if (occurredAt == default || occurredAt < MinOccurredAt || occurredAt > now + FutureTolerance)
        {
            throw new LedgerRuleException("Ngày giờ giao dịch phải từ năm 1900 và không sau thời điểm hiện tại.");
        }
    }
}

internal sealed class ManualEntryInputValidator : AbstractValidator<ManualEntryInput>
{
    public ManualEntryInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.AmountVnd).GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.OccurredAt).NotEqual(default(DateTimeOffset));
        RuleFor(input => input.Note).MaximumLength(500)
            .Must(note => note is null || !note.Contains('\0'))
            .WithMessage("Ghi chú chứa ký tự không hợp lệ.");
        RuleFor(input => input.PurposeWalletId)
            .Must((input, purpose) => LedgerEntry.HasValidManualTarget(input.IsExpense, purpose, input.GoalId))
            .WithMessage("Khoản chi chỉ chọn một ví mục đích hoặc một mục tiêu; khoản thu không chọn cả hai.");
    }
}

internal sealed class ManualTransferInputValidator : AbstractValidator<ManualTransferInput>
{
    public ManualTransferInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.FromWalletId).NotEqual(input => input.ToWalletId)
            .WithMessage("Hai ví nguồn phải khác nhau.");
        RuleFor(input => input.AmountVnd).GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.OccurredAt).NotEqual(default(DateTimeOffset));
        RuleFor(input => input.Note).MaximumLength(500)
            .Must(note => note is null || !note.Contains('\0'))
            .WithMessage("Ghi chú chứa ký tự không hợp lệ.");
    }
}

internal sealed class ManualEditInputValidator : AbstractValidator<ManualEditInput>
{
    public ManualEditInputValidator()
    {
        RuleFor(input => input.AmountVnd).NotNull().GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.OccurredAt).NotNull().NotEqual(default(DateTimeOffset));
        RuleFor(input => input.Note).MaximumLength(500)
            .Must(note => note is null || !note.Contains('\0'))
            .WithMessage("Ghi chú chứa ký tự không hợp lệ.");
    }
}

internal sealed class WalletAppearanceInputValidator : AbstractValidator<WalletAppearanceInput>
{
    public WalletAppearanceInputValidator()
    {
        RuleFor(input => input.Color).Must(InputRules.IsValidHexColor)
            .WithMessage("Màu phải có dạng #RRGGBB.");
        RuleFor(input => input.Icon).Must(InputRules.IsValidAppearanceIcon)
            .WithMessage("Biểu tượng ví không hợp lệ.");
    }
}

internal sealed class BankMovementInputValidator : AbstractValidator<BankMovement>
{
    public BankMovementInputValidator()
    {
        RuleFor(input => input.Id).NotEmpty();
        RuleFor(input => input.AmountVnd).GreaterThan(0).LessThanOrEqualTo(InputRules.MaxVnd);
        RuleFor(input => input.BalanceAfterVnd).GreaterThanOrEqualTo(0).LessThanOrEqualTo(InputRules.MaxVnd);
    }
}
