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

/// <summary>Extracted fields returned by a receipt OCR recognizer.</summary>
public sealed record ReceiptRecognition(long? AmountVnd, bool? IsExpense, DateOnly? Date, string? Merchant);

/// <summary>Pluggable Adapter port for receipt image OCR extraction.</summary>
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

internal sealed record RecognizeTextInput(Guid RequestId, string? Text);

internal sealed class RecognizeTextInputValidator : AbstractValidator<RecognizeTextInput>
{
    public RecognizeTextInputValidator()
    {
        RuleFor(input => input.RequestId).NotEmpty();
        RuleFor(input => input.Text).Cascade(CascadeMode.Stop).NotEmpty()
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
    private const int DailyQuota = 15;

    public Task<DraftSummary> ReadAsync(Guid userId, Guid id, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.ReadAsync");

    public Task<int> CountTodayAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.CountTodayAsync");

    public Task<DraftSummary> RecognizeAsync(Guid userId, Guid requestId, string input, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.RecognizeAsync");

    public Task<DraftSummary> ConfirmAsync(Guid userId, Guid id, Guid transactionId, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.ConfirmAsync");

    public Task CancelAsync(Guid userId, Guid id, CancellationToken ct = default)
    =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.CancelAsync");

    private Task<Draft> FindAsync(Guid userId, Guid id, CancellationToken ct) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.FindAsync");

    private static DraftSummary Describe(Draft draft) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftService.Describe");
}

/// <summary>Application workflow coordinating Pumi draft recognition and ledger/goal confirmation via Contracts.</summary>
public sealed class DraftWorkflow(
    IUnitOfWork unitOfWork,
    DraftService drafts,
    ILedgerQueryFacade ledgerQueries,
    ILedgerCommandFacade ledgerCommands,
    IPlanningCommandFacade planningCommands)
{
    public Task<DraftSummary> RecognizeAsync(Guid userId, Guid requestId, string text, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftWorkflow.RecognizeAsync");

    public Task<DraftSummary> RecognizeReceiptAsync(
        Guid userId,
        Guid requestId,
        string mime,
        byte[] bytes,
        IReceiptRecognizer receipts,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftWorkflow.RecognizeReceiptAsync");

    public Task CancelAsync(Guid userId, Guid draftId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftWorkflow.CancelAsync");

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
        throw new NotImplementedException("TODO: Pumo.Pumi.DraftWorkflow.ConfirmAsync");
}
