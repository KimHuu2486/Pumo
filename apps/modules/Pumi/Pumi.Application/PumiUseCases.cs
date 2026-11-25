// Purpose: Define Pumi AI/NLP recognition and persistence ports, validators and draft confirmation workflows.
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Pluggable Strategy/Adapter port for NLP/AI transaction extraction (Heuristic or Gemini AI service).</summary>
public interface IPumiTextRecognizer
{
    Task<(long? AmountVnd, bool? IsExpense)> RecognizeAsync(string text, CancellationToken ct = default);
}

public sealed record ReceiptRecognition(long? AmountVnd, bool? IsExpense, DateOnly? Date, string? Merchant);
public interface IReceiptRecognizer
{
    Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct);
}

/// <summary>Persistence port for Pumi transaction drafts and daily usage counts.</summary>
public interface IDraftStore
{
    Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct);
    Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct);
    Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct);
    Task AddDraftAsync(Draft draft, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}

/// <summary>Persistence port for non-draft Pumi assistant responses (clarify, Q&amp;A, compare, budget suggestions).</summary>
public interface IPumiInteractionStore
{
    Task<PumiInteraction?> FindByRequestAsync(Guid userId, Guid requestId, CancellationToken ct);
    Task<int> CountOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct);
    Task AddAsync(PumiInteraction interaction, CancellationToken ct);
    Task SaveChangesAsync(CancellationToken ct);
}

internal sealed record RecognizeTextInput(Guid RequestId, string? Text);

internal sealed class RecognizeTextInputValidator : AbstractValidator<RecognizeTextInput>
{
    public RecognizeTextInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.Text).Cascade(CascadeMode.Stop).NotEmpty()
            .Must(text => !text!.Contains('\0'))
            .WithMessage("Nội dung chứa ký tự không hợp lệ.")
            .Must(text => text!.Trim().Length <= 500)
            .WithMessage("Nội dung tối đa 500 ký tự.");
    }
}

/// <summary>Application service managing Pumi draft creation, daily quota enforcement and confirmation state.</summary>
public sealed class DraftService(
    IDraftStore store,
    IPumiTextRecognizer recognizer,
    TimeProvider clock,
    IPumiInteractionStore? interactions = null)
{
    internal const int DailyQuota = 15;

    public async Task<DraftSummary> ReadAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        Describe(await FindAsync(userId, id, ct));

    public async Task<int> CountTodayAsync(Guid userId, CancellationToken ct = default)
    {
        var today = BusinessCalendar.Today(clock);
        var draftCount = await store.CountDraftsOnDateAsync(userId, today, ct);
        var interactionCount = interactions is null ? 0 : await interactions.CountOnDateAsync(userId, today, ct);
        return draftCount + interactionCount;
    }

    public async Task<DraftSummary> RecognizeAsync(Guid userId, Guid requestId, string input, CancellationToken ct = default)
    {
        var text = ValidateInput(requestId, input);
        if (await CheckBeforeRecognizeAsync(userId, requestId, text, isReceipt: false, ct) is { } existing)
        {
            return existing;
        }

        var extracted = await ExtractAsync(text, null, null, null, ct);
        return await PersistRecognizedAsync(userId, requestId, text, isReceipt: false, extracted, ct);
    }

    internal static string ValidateInput(Guid requestId, string input)
    {
        new RecognizeTextInputValidator().ValidateAndThrow(new RecognizeTextInput(requestId, input));
        return input.Trim();
    }

    internal async Task<DraftSummary?> CheckBeforeRecognizeAsync(
        Guid userId,
        Guid requestId,
        string text,
        bool isReceipt,
        CancellationToken ct)
    {
        var previous = await store.FindDraftByRequestAsync(userId, requestId, ct);
        if (previous is not null)
        {
            if (previous.Text != text || previous.ExpiresAt.HasValue != isReceipt)
            {
                throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
            }

            return Describe(previous);
        }

        if (interactions is not null && await interactions.FindByRequestAsync(userId, requestId, ct) is not null)
        {
            throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
        }

        if (await CountTodayAsync(userId, ct) >= DailyQuota)
        {
            throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
        }

        return null;
    }

    internal async Task<ReceiptRecognition> ExtractAsync(
        string text,
        IReceiptRecognizer? receipts,
        string? mime,
        byte[]? bytes,
        CancellationToken ct)
    {
        if (receipts is not null)
        {
            return await receipts.RecognizeReceiptAsync(mime!, bytes!, ct);
        }

        var (amountVnd, isExpense) = await recognizer.RecognizeAsync(text, ct);
        return new ReceiptRecognition(amountVnd, isExpense, null, null);
    }

    internal async Task<DraftSummary> PersistRecognizedAsync(
        Guid userId,
        Guid requestId,
        string text,
        bool isReceipt,
        ReceiptRecognition extracted,
        CancellationToken ct,
        string? note = null,
        DateOnly? occurredDate = null,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        Guid? goalId = null,
        IReadOnlyList<string>? missingFields = null,
        IReadOnlyList<PumiNamedOption>? candidateSourceWallets = null,
        IReadOnlyList<PumiNamedOption>? candidatePurposeWallets = null,
        IReadOnlyList<PumiNamedOption>? candidateGoals = null,
        string? candidatesJson = null)
    {
        if (await CheckBeforeRecognizeAsync(userId, requestId, text, isReceipt, ct) is { } existing)
        {
            return existing;
        }

        var date = BusinessCalendar.Today(clock);
        var draft = new Draft
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            RequestId = requestId,
            Text = text,
            Merchant = extracted.Merchant,
            ReceiptDate = extracted.Date,
            ExpiresAt = isReceipt ? clock.GetUtcNow().AddHours(24) : null,
            AmountVnd = extracted.AmountVnd,
            BusinessDate = date,
            IsExpense = extracted.IsExpense,
            Note = note,
            OccurredDate = occurredDate,
            SourceWalletId = sourceWalletId,
            PurposeWalletId = purposeWalletId,
            GoalId = goalId,
            CandidatesJson = candidatesJson
        };

        await store.AddDraftAsync(draft, ct);
        await store.SaveChangesAsync(ct);
        return Describe(draft, missingFields, candidateSourceWallets, candidatePurposeWallets, candidateGoals);
    }

    public async Task EnsureConfirmableAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        var draft = await FindAsync(userId, id, ct);
        if (!draft.TransactionId.HasValue)
        {
            draft.EnsureConfirmable(clock.GetUtcNow());
        }
    }

    public async Task<DraftSummary> ConfirmAsync(Guid userId, Guid id, Guid transactionId, CancellationToken ct = default)
    {
        var draft = await FindAsync(userId, id, ct);
        draft.EnsureConfirmable(clock.GetUtcNow());
        draft.Confirm(transactionId);
        await store.SaveChangesAsync(ct);
        return Describe(draft);
    }

    /// <summary>Confirms a draft and persists the exact Ledger transaction details for idempotent replay inspection.</summary>
    public async Task<DraftSummary> ConfirmWithDetailsAsync(
        Guid userId,
        Guid id,
        EntrySummary entry,
        CancellationToken ct = default)
    {
        var draft = await FindAsync(userId, id, ct);
        draft.EnsureConfirmable(clock.GetUtcNow());
        var occurredDate = DateOnly.FromDateTime(entry.OccurredAt.ToOffset(BusinessCalendar.Offset).DateTime);
        draft.ConfirmWithDetails(
            entry.Id,
            entry.SourceWalletId,
            entry.PurposeWalletId,
            entry.GoalId,
            entry.IsExpense,
            entry.AmountVnd,
            occurredDate,
            entry.Note);
        await store.SaveChangesAsync(ct);
        return Describe(draft);
    }

    public async Task CancelAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        var draft = await FindAsync(userId, id, ct);
        draft.Cancel();
        await store.SaveChangesAsync(ct);
    }

    private async Task<Draft> FindAsync(Guid userId, Guid id, CancellationToken ct) =>
        await store.FindDraftAsync(userId, id, ct)
        ?? throw new DraftRuleException("Không tìm thấy bản nháp.");

    internal static DraftSummary Describe(
        Draft draft,
        IReadOnlyList<string>? missingFields = null,
        IReadOnlyList<PumiNamedOption>? candidateSourceWallets = null,
        IReadOnlyList<PumiNamedOption>? candidatePurposeWallets = null,
        IReadOnlyList<PumiNamedOption>? candidateGoals = null) =>
        new(
            draft.Id,
            draft.AmountVnd,
            draft.IsExpense,
            draft.Cancelled,
            draft.TransactionId,
            draft.ReceiptDate,
            draft.Merchant,
            draft.ExpiresAt,
            draft.Note,
            draft.OccurredDate,
            draft.SourceWalletId,
            draft.PurposeWalletId,
            draft.GoalId,
            missingFields,
            candidateSourceWallets,
            candidatePurposeWallets,
            candidateGoals);
}

/// <summary>Application workflow coordinating Pumi draft recognition and ledger/goal confirmation via Contracts.</summary>
public sealed class DraftWorkflow(
    IUnitOfWork unitOfWork,
    DraftService drafts,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    IPlanningCommandFacade planningCommands,
    IReceiptRecognizer? receiptRecognizer = null)
{
    /// <summary>Returns whether a receipt OCR recognizer is configured for the current host.</summary>
    public bool CanRecognizeReceipts => receiptRecognizer is not null;

    /// <summary>Recognizes a receipt image using the configured receipt OCR port.</summary>
    public Task<DraftSummary> RecognizeReceiptAsync(
        Guid userId,
        Guid requestId,
        string mime,
        byte[] bytes,
        CancellationToken ct = default)
    {
        if (receiptRecognizer is null)
        {
            throw new InvalidOperationException("Chưa cấu hình Gemini để nhận diện hóa đơn.");
        }

        return RecognizeReceiptAsync(userId, requestId, mime, bytes, receiptRecognizer, ct);
    }

    public Task<DraftSummary> RecognizeReceiptAsync(Guid userId, Guid requestId, string mime, byte[] bytes, IReceiptRecognizer receipts, CancellationToken ct)
    {
        var fingerprint = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
        return RecognizeAsync(userId, requestId, fingerprint, ct, receipts, mime, bytes);
    }

    public async Task<DraftSummary> RecognizeAsync(Guid userId, Guid requestId, string text, CancellationToken ct = default,
        IReceiptRecognizer? receipts = null, string? mime = null, byte[]? bytes = null)
    {
        var trimmed = DraftService.ValidateInput(requestId, text);
        var isReceipt = receipts is not null;

        if (!await ledgerQueries.HasManualWalletAsync(userId, ct))
        {
            throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
        }

        if (await drafts.CheckBeforeRecognizeAsync(userId, requestId, trimmed, isReceipt, ct) is { } existing)
        {
            return existing;
        }

        // Execute external AI/NLP recognition outside PostgreSQL transactions and advisory locks.
        var extracted = await drafts.ExtractAsync(trimmed, receipts, mime, bytes, ct);

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            if (!await ledgerQueries.HasManualWalletAsync(userId, token))
            {
                throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
            }

            return await drafts.PersistRecognizedAsync(userId, requestId, trimmed, isReceipt, extracted, token);
        }, ct: ct);
    }

    public Task CancelAsync(Guid userId, Guid draftId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            await drafts.CancelAsync(userId, draftId, token);
        }, ct: ct);

    public Task<DraftSummary> ConfirmAsync(
        Guid userId,
        Guid draftId,
        Guid sourceWalletId,
        Guid? purposeWalletId,
        Guid? goalId,
        bool isExpense,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note,
        CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            var current = await drafts.ReadAsync(userId, draftId, token);
            if (current.Cancelled)
            {
                throw new DraftRuleException("Bản nháp đã hủy.");
            }

            if (current.TransactionId is Guid existingTransactionId)
            {
                var recorded = await ledgerQueries.GetEntryAsync(userId, existingTransactionId, token);
                if (!MatchesRecordedEntry(recorded, sourceWalletId, purposeWalletId, goalId, isExpense, amountVnd, occurredAt, note))
                {
                    throw new DraftRuleException("Bản nháp đã được xác nhận với giao dịch khác; không thể ghi đè số liệu đã lưu.");
                }

                var occurredDate = DateOnly.FromDateTime(recorded.OccurredAt.ToOffset(BusinessCalendar.Offset).DateTime);
                return current with
                {
                    SourceWalletId = recorded.SourceWalletId,
                    PurposeWalletId = recorded.PurposeWalletId,
                    GoalId = recorded.GoalId,
                    IsExpense = recorded.IsExpense,
                    AmountVnd = recorded.AmountVnd,
                    OccurredDate = occurredDate,
                    Note = recorded.Note
                };
            }

            await drafts.EnsureConfirmableAsync(userId, draftId, token);

            var entry = await ledgerCommands.RecordManualEntryInTransactionAsync(
                new RecordManualEntryCommand(
                    userId, draftId, sourceWalletId, purposeWalletId, isExpense, amountVnd, occurredAt, note, goalId),
                token);

            if (goalId is Guid selectedGoalId)
            {
                await planningCommands.ApplyGoalExpenseInTransactionAsync(userId, selectedGoalId, entry.Id, entry.AmountVnd, token);
            }

            return await drafts.ConfirmWithDetailsAsync(userId, draftId, entry, token);
        }, ct: ct);

    private static bool MatchesRecordedEntry(
        EntrySummary recorded,
        Guid sourceWalletId,
        Guid? purposeWalletId,
        Guid? goalId,
        bool isExpense,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note)
    {
        static DateTimeOffset NormalizeUtc10(DateTimeOffset value) =>
            new(value.UtcTicks - value.UtcTicks % 10, TimeSpan.Zero);

        static string? NormalizeNote(string? value) =>
            string.IsNullOrWhiteSpace(value) ? null : value.Trim();

        return !recorded.TransferId.HasValue &&
               recorded.SourceWalletId == sourceWalletId &&
               recorded.PurposeWalletId == purposeWalletId &&
               recorded.GoalId == goalId &&
               recorded.IsExpense == isExpense &&
               recorded.AmountVnd == amountVnd &&
               NormalizeUtc10(recorded.OccurredAt) == NormalizeUtc10(occurredAt) &&
               string.Equals(NormalizeNote(recorded.Note), NormalizeNote(note), StringComparison.Ordinal);
    }
}
