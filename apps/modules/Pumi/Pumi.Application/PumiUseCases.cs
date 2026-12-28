// Purpose: Define Pumi AI/NLP recognition and persistence ports, validators and draft confirmation workflows.
using System.Text.Json;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Temporary provider limit. The operation can be submitted again with its original ID.</summary>
public sealed class PumiProviderBusyException(int seconds) : HttpRequestException("Pumi provider rate limited.")
{
    /// <summary>Bounded wait before another manual attempt.</summary>
    public int RetryAfterSeconds { get; } = Math.Clamp(seconds, 1, 60);
}

internal static class PumiQuotaGate
{
    private sealed class UserGate
    {
        public SemaphoreSlim Semaphore { get; } = new(1, 1);
        public int References { get; set; }
    }

    private static readonly Lock RegistryLock = new();
    private static readonly Dictionary<Guid, UserGate> Gates = [];

    public static async Task<T> RunSerializedAsync<T>(
        Guid userId,
        Func<CancellationToken, Task<T>> operation,
        CancellationToken ct)
    {
        UserGate gate;
        lock (RegistryLock)
        {
            if (!Gates.TryGetValue(userId, out gate!))
            {
                gate = new UserGate();
                Gates.Add(userId, gate);
            }
            gate.References++;
        }

        try
        {
            await gate.Semaphore.WaitAsync(ct);
            try
            {
                return await operation(ct);
            }
            finally
            {
                gate.Semaphore.Release();
            }
        }
        finally
        {
            lock (RegistryLock)
            {
                if (--gate.References == 0)
                {
                    Gates.Remove(userId);
                    gate.Semaphore.Dispose();
                }
            }
        }
    }
}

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

/// <summary>Persistence port for Pumi transaction drafts, assistant interactions and daily usage counts.</summary>
public interface IDraftStore
{
    Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct);
    Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct);
    Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct);
    Task AddDraftAsync(Draft draft, CancellationToken ct);
    Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct);
    Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct);
    Task AddInteractionAsync(PumiInteraction interaction, CancellationToken ct);
    /// <summary>Returns the latest turns of the owner's conversation since a moment, oldest first.</summary>
    Task<IReadOnlyList<PumiInteraction>> ListConversationAsync(Guid userId, Guid conversationId, DateTimeOffset since, int take, CancellationToken ct);
    /// <summary>Removes the conversation link from the owner's turns.</summary>
    Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct);
    /// <summary>Returns the owner's saved wording choices.</summary>
    Task<PumiStyle?> FindStyleAsync(Guid userId, CancellationToken ct);
    /// <summary>Creates or replaces the owner's wording choices.</summary>
    Task SaveStyleAsync(Guid userId, PumiStyle style, CancellationToken ct);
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
    TimeProvider clock)
{
    internal const int DailyQuota = 15;
    private static readonly RecognizeTextInputValidator TextValidator = new();

    internal DateOnly Today => BusinessCalendar.Today(clock);

    public async Task<DraftSummary> ReadAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        Describe(await FindAsync(userId, id, ct));

    public async Task<int> CountTodayAsync(Guid userId, CancellationToken ct = default)
    {
        var today = BusinessCalendar.Today(clock);
        return await store.CountDraftsOnDateAsync(userId, today, ct) +
               await store.CountInteractionsOnDateAsync(userId, today, ct);
    }

    internal static string ValidateInput(Guid requestId, string input)
    {
        TextValidator.ValidateAndThrow(new RecognizeTextInput(requestId, input));
        return input.Trim();
    }

    internal async Task<DraftSummary?> FindExistingRecognitionAsync(
        Guid userId,
        Guid requestId,
        string text,
        bool isReceipt,
        CancellationToken ct,
        string? rejectedFingerprint = null)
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

        var existingInteraction = await store.FindInteractionByRequestAsync(userId, requestId, ct);
        if (existingInteraction is not null)
        {
            if (rejectedFingerprint is not null &&
                string.Equals(existingInteraction.RequestFingerprint, rejectedFingerprint, StringComparison.Ordinal))
            {
                var saved = JsonSerializer.Deserialize<PumiAssistantResponse>(
                    existingInteraction.ResponseJson,
                    PumiEntityResolver.JsonOptions);
                throw new DraftRuleException(saved?.Message ?? "Không đọc được kết quả nhận diện. Vui lòng thử lại.");
            }

            throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
        }

        return null;
    }

    internal async Task<DraftSummary?> CheckBeforeRecognizeAsync(
        Guid userId,
        Guid requestId,
        string text,
        bool isReceipt,
        CancellationToken ct,
        string? rejectedFingerprint = null)
    {
        var existing = await FindExistingRecognitionAsync(userId, requestId, text, isReceipt, ct, rejectedFingerprint);
        if (existing is not null)
        {
            return existing;
        }

        if (await CountTodayAsync(userId, ct) >= DailyQuota)
        {
            throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
        }

        return null;
    }

    internal Task PersistRejectedAttemptAsync(
        IUnitOfWork unitOfWork,
        Guid userId,
        Guid requestId,
        string rejectedFingerprint,
        string promptText,
        string errorMessage,
        CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            if (await store.FindDraftByRequestAsync(userId, requestId, token) is not null ||
                await store.FindInteractionByRequestAsync(userId, requestId, token) is not null)
            {
                return;
            }

            if (await CountTodayAsync(userId, token) >= DailyQuota)
            {
                throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
            }

            var today = BusinessCalendar.Today(clock);
            var clarify = PumiMessageFormatter.BuildClarifyResponse(errorMessage, [], [], [], []);
            var json = JsonSerializer.Serialize(clarify, PumiEntityResolver.JsonOptions);
            var interaction = PumiInteraction.Create(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                rejectedFingerprint,
                promptText,
                json,
                today,
                clock.GetUtcNow());
            await store.AddInteractionAsync(interaction, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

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

    /// <summary>Confirms a draft and persists the exact Ledger transaction details for idempotent replay inspection.</summary>
    public async Task<DraftSummary> ConfirmWithDetailsAsync(
        Guid userId,
        Guid id,
        EntrySummary entry,
        CancellationToken ct = default)
    {
        var draft = await FindAsync(userId, id, ct);
        draft.EnsureConfirmable(clock.GetUtcNow());
        var occurredDate = BusinessCalendar.ToBusinessDate(entry.OccurredAt);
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

    internal async Task<Draft> FindAsync(Guid userId, Guid id, CancellationToken ct) =>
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
    /// <summary>Initialize read-only replay, quota and wallet queries before serving concurrent uploads.</summary>
    public async Task WarmReceiptQueriesAsync(CancellationToken ct)
    {
        // Random, non-persisted IDs exercise the same parameterized queries as a new upload.
        // Do not run recognition, acquire quota or create a draft during startup.
        var owner = Guid.NewGuid();
        await drafts.CheckBeforeRecognizeAsync(owner, Guid.NewGuid(), string.Empty, true, ct);
        await ledgerQueries.HasManualWalletAsync(owner, ct);
    }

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
        var rejectedFingerprint = PumiEntityResolver.ComputeFingerprint($"rejected:{(isReceipt ? "receipt" : "text")}:{trimmed}");

        if (await drafts.FindExistingRecognitionAsync(userId, requestId, trimmed, isReceipt, ct, rejectedFingerprint) is { } replay)
        {
            return replay;
        }

        return await PumiQuotaGate.RunSerializedAsync(userId, async gateCt =>
        {
            if (await drafts.CheckBeforeRecognizeAsync(userId, requestId, trimmed, isReceipt, gateCt, rejectedFingerprint) is { } existing)
            {
                return existing;
            }

            if (!await ledgerQueries.HasManualWalletAsync(userId, gateCt))
            {
                throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
            }

            // Execute external AI/NLP recognition outside PostgreSQL transactions and advisory locks.
            ReceiptRecognition extracted;
            try
            {
                if (!isReceipt && PumiEntityResolver.IsInternalTransferPhrase(PumiEntityResolver.Normalize(trimmed)))
                {
                    throw new DraftRuleException(PumiEntityResolver.InternalTransferClarifyMessage);
                }

                extracted = await drafts.ExtractAsync(trimmed, receipts, mime, bytes, gateCt);
                if (!isReceipt && extracted.AmountVnd is null && extracted.IsExpense is null)
                {
                    throw new DraftRuleException("Pumi chưa nhận ra giao dịch trong câu này. Hãy nêu số tiền hoặc nhập thủ công.");
                }
            }
            catch (DraftRuleException recognitionError)
            {
                await drafts.PersistRejectedAttemptAsync(
                    unitOfWork,
                    userId,
                    requestId,
                    rejectedFingerprint,
                    trimmed,
                    recognitionError.Message,
                    gateCt);
                throw;
            }

            string? note = null;
            DateOnly? occurredDate = null;
            if (!isReceipt)
            {
                var today = drafts.Today;
                var details = TransactionTextParser.ParseDetails(trimmed, today);
                note = details.Note;
                occurredDate = details.OccurredDate.HasValue && details.OccurredDate.Value > today
                    ? today
                    : details.OccurredDate;
            }

            return await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
                if (await drafts.FindExistingRecognitionAsync(userId, requestId, trimmed, isReceipt, token, rejectedFingerprint) is { } concurrentReplay)
                {
                    return concurrentReplay;
                }

                if (!await ledgerQueries.HasManualWalletAsync(userId, token))
                {
                    throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
                }

                return await drafts.PersistRecognizedAsync(
                    userId,
                    requestId,
                    trimmed,
                    isReceipt,
                    extracted,
                    token,
                    note: note,
                    occurredDate: occurredDate);
            }, ct: gateCt);
        }, ct);
    }

    public Task CancelAsync(Guid userId, Guid draftId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            var current = await drafts.ReadAsync(userId, draftId, token);
            if (current.Cancelled)
            {
                throw new DraftRuleException("Bản nháp đã hủy.");
            }

            if (current.TransactionId is Guid existingTransactionId)
            {
                EntrySummary? recorded = null;
                try
                {
                    recorded = await ledgerQueries.GetEntryAsync(userId, existingTransactionId, token);
                }
                catch (DomainRuleException)
                {
                    // The recorded manual transaction was soft-deleted after confirmation; compare against the persisted draft snapshot.
                }

                if (recorded is not null)
                {
                    if (!MatchesRecordedEntry(recorded, sourceWalletId, purposeWalletId, goalId, isExpense, amountVnd, occurredAt, note))
                    {
                        throw new DraftRuleException("Bản nháp đã được xác nhận với giao dịch khác; không thể ghi đè số liệu đã lưu.");
                    }

                    var occurredDate = BusinessCalendar.ToBusinessDate(recorded.OccurredAt);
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

                if (!MatchesConfirmedDraft(current, sourceWalletId, purposeWalletId, goalId, isExpense, amountVnd, occurredAt, note))
                {
                    throw new DraftRuleException("Bản nháp đã được xác nhận với giao dịch khác; không thể ghi đè số liệu đã lưu.");
                }

                return current;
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

    private static bool MatchesConfirmedDraft(
        DraftSummary current,
        Guid sourceWalletId,
        Guid? purposeWalletId,
        Guid? goalId,
        bool isExpense,
        long amountVnd,
        DateTimeOffset occurredAt,
        string? note)
    {
        static string? NormalizeNote(string? value) =>
            string.IsNullOrWhiteSpace(value) ? null : value.Trim();

        var occurredDate = BusinessCalendar.ToBusinessDate(occurredAt);
        return current.SourceWalletId == sourceWalletId &&
               current.PurposeWalletId == purposeWalletId &&
               current.GoalId == goalId &&
               current.IsExpense == isExpense &&
               current.AmountVnd == amountVnd &&
               current.OccurredDate == occurredDate &&
               string.Equals(NormalizeNote(current.Note), NormalizeNote(note), StringComparison.Ordinal);
    }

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
