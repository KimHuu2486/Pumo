// Purpose: Handle Pumi natural-language transaction draft creation and idempotent draft replay hydration.
using System.Text.Json;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

internal sealed class PumiTransactionDraftHandler(
    IUnitOfWork unitOfWork,
    DraftService drafts,
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries)
{
    internal async Task<(PumiAssistantResponse? PersistedDraft, PumiAssistantResponse? ClarifyToPersist)> HandleAsync(
        Guid userId,
        Guid requestId,
        string text,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        GoalSummary[] activeGoals,
        CancellationToken ct)
    {
        var manualSources = activeSources.Where(w => w.Provider is null).ToArray();
        if (manualSources.Length == 0)
        {
            throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
        }

        if (intent.AmountVnd is null)
        {
            var clarifyMissing = new List<string>();
            if (intent.IsExpense is null) clarifyMissing.Add("loại thu/chi");
            clarifyMissing.Add("số tiền");
            var clarify = PumiMessageFormatter.BuildClarifyResponse(
                intent.ClarifyReason ??
                $"Pumi chưa rõ {string.Join(" và ", clarifyMissing)} trong câu này. Bạn hãy bổ sung để tạo giao dịch nháp, hoặc nhập thủ công.",
                clarifyMissing,
                manualSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd)).ToArray(),
                activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray());
            return (null, clarify);
        }

        var matchedSources = PumiEntityResolver.MatchSources(manualSources, intent.SourceWalletHint ?? text);
        Guid? selectedSourceId = null;
        PumiNamedOption[]? candidateSources = null;

        if (matchedSources.Count == 1)
        {
            selectedSourceId = matchedSources[0].Id;
        }
        else if (matchedSources.Count > 1)
        {
            candidateSources = matchedSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd)).ToArray();
        }
        else if (!string.IsNullOrWhiteSpace(intent.SourceWalletHint))
        {
            candidateSources = manualSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd)).ToArray();
        }
        else if (manualSources.Length == 1)
        {
            selectedSourceId = manualSources[0].Id;
        }
        else
        {
            candidateSources = manualSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd)).ToArray();
        }

        Guid? selectedPurposeId = null;
        Guid? selectedGoalId = null;
        PumiNamedOption[]? candidatePurposes = null;
        PumiNamedOption[]? candidateGoals = null;

        if (intent.IsExpense != false)
        {
            var matchedPurposes = PumiEntityResolver.MatchPurposes(activePurposes, intent.PurposeOrGoalHint ?? text);
            if (matchedPurposes.Count == 1)
            {
                selectedPurposeId = matchedPurposes[0].Id;
            }
            else if (matchedPurposes.Count > 1)
            {
                candidatePurposes = matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray();
            }

            if (selectedPurposeId is null && (candidatePurposes is null || candidatePurposes.Length == 0))
            {
                var matchedGoals = PumiEntityResolver.MatchGoals(activeGoals, intent.PurposeOrGoalHint ?? text);
                if (matchedGoals.Count == 1)
                {
                    selectedGoalId = matchedGoals[0].Id;
                }
                else if (matchedGoals.Count > 1)
                {
                    candidateGoals = matchedGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray();
                }
            }
        }

        var missing = new List<string>();
        if (!intent.IsExpense.HasValue) missing.Add("loại thu/chi");
        if (!intent.AmountVnd.HasValue) missing.Add("số tiền");
        if (!selectedSourceId.HasValue) missing.Add("ví nguồn");

        var occurredDate = intent.OccurredDate.HasValue && intent.OccurredDate.Value <= today
            ? intent.OccurredDate.Value
            : today;
        var note = string.IsNullOrWhiteSpace(intent.Note) ? text : intent.Note.Trim();
        if (note.Length > 200) note = note[..200];

        var extracted = new ReceiptRecognition(intent.AmountVnd, intent.IsExpense, occurredDate, null);
        var candidatesJson = JsonSerializer.Serialize(
            new DraftCandidatesSnapshot(
                candidateSources?.Select(c => c.Id).ToArray(),
                candidatePurposes?.Select(c => c.Id).ToArray(),
                candidateGoals?.Select(c => c.Id).ToArray(),
                missing),
            PumiEntityResolver.JsonOptions);

        var draft = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);
            if (!await ledgerQueries.HasManualWalletAsync(userId, token))
            {
                throw new DraftRuleException("Cần tạo ví nguồn thủ công trước khi nhận diện giao dịch.");
            }

            return await drafts.PersistRecognizedAsync(
                userId,
                requestId,
                text,
                isReceipt: false,
                extracted,
                token,
                note,
                occurredDate,
                selectedSourceId,
                selectedPurposeId,
                selectedGoalId,
                missing,
                candidateSources,
                candidatePurposes,
                candidateGoals,
                candidatesJson);
        }, ct: ct);

        var usageToday = await drafts.CountTodayAsync(userId, ct);
        var message = PumiMessageFormatter.BuildDraftMessage(draft, candidateSources);
        return (new PumiAssistantResponse("draft", message, usageToday, Draft: draft), null);
    }

    internal async Task<PumiAssistantResponse> HydrateExistingDraftAsync(
        Guid userId,
        Draft existingDraft,
        CancellationToken ct)
    {
        var usage = await drafts.CountTodayAsync(userId, ct);
        if (existingDraft.TransactionId is Guid recordedTxId)
        {
            var recorded = await ledgerQueries.GetEntryAsync(userId, recordedTxId, ct);
            var recordedDate = DateOnly.FromDateTime(recorded.OccurredAt.ToOffset(BusinessCalendar.Offset).DateTime);
            var hydrated = new DraftSummary(
                existingDraft.Id,
                recorded.AmountVnd,
                recorded.IsExpense,
                existingDraft.Cancelled,
                recorded.Id,
                existingDraft.ReceiptDate,
                existingDraft.Merchant,
                existingDraft.ExpiresAt,
                recorded.Note ?? existingDraft.Note,
                recordedDate,
                recorded.SourceWalletId,
                recorded.PurposeWalletId,
                recorded.GoalId);
            return new PumiAssistantResponse("draft", "Giao dịch từ bản nháp này đã được ghi vào sổ.", usage, Draft: hydrated);
        }

        var sources = await ledgerQueries.ListSourceWalletsAsync(userId, ct);
        var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, ct);
        var goals = await planningQueries.ListGoalsAsync(userId, ct);
        var manualSources = sources.Where(w => w.ArchivedAt is null && w.DeletedAt is null && w.Provider is null).ToArray();
        var activePurposes = purposes.Where(p => p.IsActive).ToArray();
        var activeGoals = goals.Where(g => string.Equals(g.Status, "active", StringComparison.OrdinalIgnoreCase)).ToArray();

        var savedCandidates = PumiEntityResolver.DeserializeCandidates(existingDraft.CandidatesJson);
        var savedSourceUnavailable = false;
        var effectiveSourceId = existingDraft.SourceWalletId;
        if (effectiveSourceId is Guid persistedSourceId &&
            !manualSources.Any(w => w.Id == persistedSourceId))
        {
            effectiveSourceId = null;
            savedSourceUnavailable = true;
        }

        PumiNamedOption[]? candidateSources = null;
        if (!effectiveSourceId.HasValue)
        {
            if (savedCandidates is not null)
            {
                if (savedCandidates.SourceWalletIds is { Count: > 0 } savedSourceIds)
                {
                    var allowedIds = savedSourceIds.ToHashSet();
                    var eligible = manualSources.Where(w => allowedIds.Contains(w.Id)).ToArray();
                    if (eligible.Length > 0)
                    {
                        candidateSources = eligible
                            .Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd))
                            .ToArray();
                    }
                    else
                    {
                        candidateSources = [];
                        savedSourceUnavailable = true;
                    }
                }
            }
            else if (!savedSourceUnavailable)
            {
                var matchedSources = PumiEntityResolver.MatchSources(manualSources, existingDraft.Text);
                var sourceList = matchedSources.Count > 1 ? matchedSources : [.. manualSources];
                if (sourceList.Count > 1 || (sourceList.Count == 0 && manualSources.Length > 0))
                {
                    candidateSources = sourceList
                        .Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd))
                        .ToArray();
                }
            }
        }

        PumiNamedOption[]? candidatePurposes = null;
        if (existingDraft.IsExpense != false && !existingDraft.PurposeWalletId.HasValue && !existingDraft.GoalId.HasValue)
        {
            if (savedCandidates is not null)
            {
                if (savedCandidates.PurposeWalletIds is { Count: > 0 } savedPurposeIds)
                {
                    var allowedIds = savedPurposeIds.ToHashSet();
                    var eligible = activePurposes.Where(p => allowedIds.Contains(p.Id)).ToArray();
                    if (eligible.Length > 0)
                    {
                        candidatePurposes = eligible
                            .Select(p => new PumiNamedOption(p.Id, p.Name, "purpose"))
                            .ToArray();
                    }
                }
            }
            else
            {
                var matchedPurposes = PumiEntityResolver.MatchPurposes(activePurposes, existingDraft.Text);
                if (matchedPurposes.Count > 1)
                {
                    candidatePurposes = matchedPurposes
                        .Select(p => new PumiNamedOption(p.Id, p.Name, "purpose"))
                        .ToArray();
                }
            }
        }

        PumiNamedOption[]? candidateGoals = null;
        if (existingDraft.IsExpense != false && !existingDraft.GoalId.HasValue && !existingDraft.PurposeWalletId.HasValue)
        {
            if (savedCandidates is not null)
            {
                if (savedCandidates.GoalIds is { Count: > 0 } savedGoalIds)
                {
                    var allowedIds = savedGoalIds.ToHashSet();
                    var eligible = activeGoals.Where(g => allowedIds.Contains(g.Id)).ToArray();
                    if (eligible.Length > 0)
                    {
                        candidateGoals = eligible
                            .Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd))
                            .ToArray();
                    }
                }
            }
            else
            {
                var matchedGoals = PumiEntityResolver.MatchGoals(activeGoals, existingDraft.Text);
                if (matchedGoals.Count > 1)
                {
                    candidateGoals = matchedGoals
                        .Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd))
                        .ToArray();
                }
            }
        }

        var missing = new List<string>();
        if (!existingDraft.IsExpense.HasValue) missing.Add("loại thu/chi");
        if (!existingDraft.AmountVnd.HasValue) missing.Add("số tiền");
        if (!effectiveSourceId.HasValue) missing.Add("ví nguồn");

        var summary = DraftService.Describe(
            existingDraft,
            missing,
            candidateSources,
            candidatePurposes,
            candidateGoals) with
        {
            SourceWalletId = effectiveSourceId
        };
        return new PumiAssistantResponse("draft", PumiMessageFormatter.BuildDraftMessage(summary, candidateSources, savedSourceUnavailable), usage, Draft: summary);
    }
}
