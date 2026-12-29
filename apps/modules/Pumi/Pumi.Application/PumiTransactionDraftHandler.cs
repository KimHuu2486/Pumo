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
                PumiMessageFormatter.SanitizeClarifyReason(
                    intent.ClarifyReason,
                    $"Pumi chưa rõ {string.Join(" và ", clarifyMissing)} trong câu này. Bạn hãy bổ sung để tạo giao dịch nháp, hoặc nhập thủ công."),
                clarifyMissing,
                manualSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray(),
                activePurposes.Select(PumiMessageFormatter.ToPurposeOption).ToArray(),
                activeGoals.Select(PumiMessageFormatter.ToGoalOption).ToArray());
            return (null, clarify);
        }

        var normalizedText = PumiEntityResolver.Normalize(text);
        var explicitSourcePhrase = PumiEntityResolver.ExtractTransactionSourceHint(normalizedText);
        var explicitSourceHint = !string.IsNullOrWhiteSpace(explicitSourcePhrase)
            ? explicitSourcePhrase
            : intent.SourceWalletHint;

        Guid? selectedSourceId = null;
        PumiNamedOption[]? candidateSources = null;

        if (!string.IsNullOrWhiteSpace(explicitSourceHint))
        {
            var matchedSources = PumiEntityResolver.MatchSourcesExactOrType(manualSources, explicitSourceHint);
            if (matchedSources.Count == 1)
            {
                selectedSourceId = matchedSources[0].Id;
            }
            else if (matchedSources.Count > 1)
            {
                candidateSources = matchedSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray();
            }
            else
            {
                candidateSources = manualSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray();
            }
        }
        else
        {
            var matchedSources = PumiEntityResolver.MatchSourcesWholePhraseInText(manualSources, normalizedText);
            if (matchedSources.Count == 1)
            {
                selectedSourceId = matchedSources[0].Id;
            }
            else if (matchedSources.Count > 1)
            {
                candidateSources = matchedSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray();
            }
            else if (manualSources.Length == 1)
            {
                selectedSourceId = manualSources[0].Id;
            }
            else
            {
                candidateSources = manualSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray();
            }
        }

        Guid? selectedPurposeId = null;
        Guid? selectedGoalId = null;
        PumiNamedOption[]? candidatePurposes = null;
        PumiNamedOption[]? candidateGoals = null;

        if (intent.IsExpense != false)
        {
            var explicitTargetHint = PumiEntityResolver.ExtractTransactionTargetHint(normalizedText)
                ?? intent.PurposeOrGoalHint;
            var (resolvedPurpose, resolvedGoal, ambiguousOrUnmatched) = PumiEntityResolver.ResolveTransactionTarget(
                normalizedText,
                explicitTargetHint,
                activePurposes,
                activeGoals);
            if (resolvedPurpose is not null)
            {
                selectedPurposeId = resolvedPurpose.Id;
            }
            else if (resolvedGoal is not null)
            {
                selectedGoalId = resolvedGoal.Id;
            }
            else if (ambiguousOrUnmatched)
            {
                if (activePurposes.Length > 0)
                {
                    candidatePurposes = activePurposes.Select(PumiMessageFormatter.ToPurposeOption).ToArray();
                }

                if (activeGoals.Length > 0)
                {
                    candidateGoals = activeGoals.Select(PumiMessageFormatter.ToGoalOption).ToArray();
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
                candidateGoals?.Select(c => c.Id).ToArray()),
            PumiEntityResolver.JsonOptions);

        var draft = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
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
            try
            {
                var recorded = await ledgerQueries.GetEntryAsync(userId, recordedTxId, ct);
                var recordedDate = BusinessCalendar.ToBusinessDate(recorded.OccurredAt);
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
            catch (DomainRuleException)
            {
                // The recorded manual transaction was soft-deleted after confirmation; return the draft's saved confirmation snapshot.
                var snapshot = DraftService.Describe(existingDraft);
                return new PumiAssistantResponse(
                    "draft",
                    "Giao dịch từ bản nháp này đã được ghi vào sổ trước đó và hiện đã bị xóa.",
                    usage,
                    Draft: snapshot);
            }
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
            candidateSources = savedSourceUnavailable && savedCandidates?.SourceWalletIds is null
                ? manualSources.Select(PumiMessageFormatter.ToManualSourceOption).ToArray()
                : HydrateCandidates(
                    savedCandidates is not null,
                    savedCandidates?.SourceWalletIds,
                    manualSources,
                    w => w.Id,
                    PumiMessageFormatter.ToManualSourceOption,
                    () =>
                    {
                        var matched = PumiEntityResolver.MatchSources(manualSources, existingDraft.Text);
                        return matched.Count > 1 ? matched : manualSources;
                    },
                    out _);
            savedSourceUnavailable |= candidateSources is null && savedCandidates?.SourceWalletIds is { Count: > 0 };
            if (savedSourceUnavailable && candidateSources is null)
            {
                candidateSources = [];
            }
        }

        var effectivePurposeId = activePurposes.Any(p => p.Id == existingDraft.PurposeWalletId)
            ? existingDraft.PurposeWalletId : null;
        var effectiveGoalId = activeGoals.Any(g => g.Id == existingDraft.GoalId)
            ? existingDraft.GoalId : null;

        PumiNamedOption[]? candidatePurposes = null;
        PumiNamedOption[]? candidateGoals = null;
        if (existingDraft.IsExpense != false && !effectivePurposeId.HasValue && !effectiveGoalId.HasValue)
        {
            candidatePurposes = HydrateCandidates(
                savedCandidates is not null,
                savedCandidates?.PurposeWalletIds,
                activePurposes,
                p => p.Id,
                PumiMessageFormatter.ToPurposeOption,
                () => PumiEntityResolver.MatchPurposes(activePurposes, existingDraft.Text),
                out _);
            candidateGoals = HydrateCandidates(
                savedCandidates is not null,
                savedCandidates?.GoalIds,
                activeGoals,
                g => g.Id,
                PumiMessageFormatter.ToGoalOption,
                () => PumiEntityResolver.MatchGoals(activeGoals, existingDraft.Text),
                out _);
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
            SourceWalletId = effectiveSourceId,
            PurposeWalletId = effectivePurposeId,
            GoalId = effectiveGoalId
        };
        return new PumiAssistantResponse("draft", PumiMessageFormatter.BuildDraftMessage(summary, candidateSources, savedSourceUnavailable), usage, Draft: summary);
    }

    private static PumiNamedOption[]? HydrateCandidates<T>(
        bool hasSavedSnapshot,
        IReadOnlyList<Guid>? savedIds,
        IReadOnlyList<T> activeItems,
        Func<T, Guid> getId,
        Func<T, PumiNamedOption> toOption,
        Func<IReadOnlyList<T>> matchLegacy,
        out bool allSavedUnavailable)
    {
        allSavedUnavailable = false;
        if (hasSavedSnapshot)
        {
            if (savedIds is not { Count: > 0 })
            {
                return null;
            }

            var allowed = savedIds.ToHashSet();
            var eligible = activeItems.Where(item => allowed.Contains(getId(item))).Select(toOption).ToArray();
            if (eligible.Length > 0)
            {
                return eligible;
            }

            allSavedUnavailable = true;
            return null;
        }

        var matched = matchLegacy();
        return matched.Count > 1 ? matched.Select(toOption).ToArray() : null;
    }
}
