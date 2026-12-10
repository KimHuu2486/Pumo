// Purpose: Orchestrate unified Pumi U502-U505 assistant workflows, idempotency, shared quota and handler dispatch.
using System.Text.Json;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Application service coordinating U502-U505 assistant queries, comparisons, suggestions, idempotency and shared 15/day quota.</summary>
public sealed class PumiAssistantService(
    IUnitOfWork unitOfWork,
    IDraftStore draftStore,
    DraftService drafts,
    IPumiTextRecognizer textRecognizer,
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries,
    TimeProvider clock,
    IPumiAssistantAi? assistantAi = null)
{
    private readonly PumiIntentClassifier _classifier = new(textRecognizer, assistantAi);
    private readonly PumiTransactionDraftHandler _draftHandler = new(unitOfWork, drafts, ledgerQueries, planningQueries);
    private readonly PumiQueryHandlers _queryHandlers = new(ledgerQueries, planningQueries, clock);
    private readonly PumiBudgetSuggestionHandler _budgetHandler = new(ledgerQueries, planningQueries);

    /// <summary>Reads a draft with its current eligible wallets and goals.</summary>
    public async Task<DraftSummary> ReadDraftAsync(Guid userId, Guid id, CancellationToken ct = default)
    {
        var draft = await drafts.FindAsync(userId, id, ct);
        return (await _draftHandler.HydrateExistingDraftAsync(userId, draft, ct)).Draft!;
    }

    /// <summary>Processes a natural-language Pumi request for U502, U503, U504 or U505 with shared quota and idempotency.</summary>
    public async Task<PumiAssistantResponse> QueryAsync(
        Guid userId,
        Guid requestId,
        string input,
        CancellationToken ct = default)
    {
        var text = DraftService.ValidateInput(requestId, input);
        var normalized = PumiEntityResolver.Normalize(text);
        var fingerprint = PumiEntityResolver.ComputeFingerprint($"query:{normalized}");
        var rejectedFingerprint = PumiEntityResolver.ComputeFingerprint($"rejected:query:{normalized}");

        if (await FindExistingAsync(userId, requestId, fingerprint, text, ct, rejectedFingerprint) is { } replay)
        {
            return replay;
        }

        return await PumiQuotaGate.RunSerializedAsync(userId, async gateCt =>
        {
            if (await FindExistingAsync(userId, requestId, fingerprint, text, gateCt, rejectedFingerprint) is { } existing)
            {
                return existing;
            }

            if (await drafts.CountTodayAsync(userId, gateCt) >= DraftService.DailyQuota)
            {
                throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
            }

            var today = BusinessCalendar.Today(clock);
            var sources = await ledgerQueries.ListSourceWalletsAsync(userId, gateCt);
            var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, gateCt);
            var goals = await planningQueries.ListGoalsAsync(userId, gateCt);

            var historicalSources = sources.Where(w => w.DeletedAt is null).ToArray();
            var activeSources = historicalSources.Where(w => w.ArchivedAt is null).ToArray();
            var activePurposes = purposes.Where(p => p.IsActive).ToArray();
            var activeGoals = goals.Where(g => string.Equals(g.Status, "active", StringComparison.OrdinalIgnoreCase)).ToArray();

            if (PumiEntityResolver.IsInternalTransferPhrase(normalized))
            {
                var transferClarify = PumiMessageFormatter.BuildClarifyResponse(
                    PumiEntityResolver.InternalTransferClarifyMessage,
                    [],
                    [],
                    [],
                    []);
                return await PersistInteractionAsync(
                    userId, requestId, PumiInteractionKind.Clarify, fingerprint, text, transferClarify, gateCt);
            }

            PumiAiIntentResult intent;
            try
            {
                intent = await _classifier.ClassifyAsync(text, today, activeSources, activePurposes, activeGoals, gateCt);
            }
            catch (DraftRuleException recognitionError)
            {
                await drafts.PersistRejectedAttemptAsync(
                    unitOfWork,
                    userId,
                    requestId,
                    rejectedFingerprint,
                    text,
                    recognitionError.Message,
                    gateCt);
                throw;
            }

            if (intent.Intent == "transaction")
            {
                var (persistedDraft, clarify) = await _draftHandler.HandleAsync(
                    userId, requestId, text, today, intent, activeSources, activePurposes, activeGoals, gateCt);
                return persistedDraft ?? await PersistInteractionAsync(
                    userId, requestId, PumiInteractionKind.Clarify, fingerprint, text, clarify!, gateCt);
            }

            var (kind, response) = intent.Intent switch
            {
                "balance" => await _queryHandlers.HandleBalanceAsync(
                    userId, text, intent, activeSources, activePurposes, activeGoals, gateCt),
                "cashflow" => await _queryHandlers.HandleCashflowAsync(
                    userId, text, today, intent, historicalSources, purposes.ToArray(), gateCt),
                "compare" => await _queryHandlers.HandleCompareAsync(
                    userId, text, today, intent, historicalSources, purposes.ToArray(), gateCt),
                "budget" => await _budgetHandler.HandleAsync(
                    userId, text, today, intent, activeSources, activePurposes, gateCt),
                _ => (
                    PumiInteractionKind.Clarify,
                    PumiMessageFormatter.BuildClarifyResponse(
                        intent.ClarifyReason ??
                        "Pumi chưa xác định rõ yêu cầu. Bạn có thể mô tả giao dịch thu/chi (kèm số tiền), hỏi số dư ví, thống kê thu chi, so sánh hai kỳ hoặc xin gợi ý ngân sách.",
                        missingFields: [],
                        activeSources.Where(w => w.Provider is null).Select(PumiMessageFormatter.ToSourceOption).ToArray(),
                        activePurposes.Select(PumiMessageFormatter.ToPurposeOption).ToArray(),
                        activeGoals.Select(PumiMessageFormatter.ToGoalOption).ToArray()))
            };

            return await PersistInteractionAsync(userId, requestId, kind, fingerprint, text, response, gateCt);
        }, ct);
    }

    /// <summary>Executes an authoritative two-period spending comparison on the same scope for U504.</summary>
    public async Task<PumiAssistantResponse> CompareAsync(
        Guid userId,
        Guid requestId,
        DateOnly firstFrom,
        DateOnly firstTo,
        DateOnly secondFrom,
        DateOnly secondTo,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        CancellationToken ct = default)
    {
        if (requestId == Guid.Empty)
        {
            throw new DraftRuleException("Mã yêu cầu không hợp lệ.");
        }

        var today = BusinessCalendar.Today(clock);
        PumiEntityResolver.ValidateRange(firstFrom, firstTo, today);
        PumiEntityResolver.ValidateRange(secondFrom, secondTo, today);

        var fingerprint = PumiEntityResolver.ComputeFingerprint(
            $"compare:{firstFrom:yyyy-MM-dd}:{firstTo:yyyy-MM-dd}:{secondFrom:yyyy-MM-dd}:{secondTo:yyyy-MM-dd}:{sourceWalletId}:{purposeWalletId}");
        var prompt = $"So sánh chi {firstFrom:dd/MM/yyyy}–{firstTo:dd/MM/yyyy} và {secondFrom:dd/MM/yyyy}–{secondTo:dd/MM/yyyy}";

        if (await FindExistingAsync(userId, requestId, fingerprint, prompt, ct) is { } replay)
        {
            return replay;
        }

        return await PumiQuotaGate.RunSerializedAsync(userId, async gateCt =>
        {
            if (await FindExistingAsync(userId, requestId, fingerprint, prompt, gateCt) is { } existing)
            {
                return existing;
            }

            if (await drafts.CountTodayAsync(userId, gateCt) >= DraftService.DailyQuota)
            {
                throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
            }

            var sources = await ledgerQueries.ListSourceWalletsAsync(userId, gateCt);
            var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, gateCt);
            var goals = await planningQueries.ListGoalsAsync(userId, gateCt);

            if (sourceWalletId.HasValue && !sources.Any(s => s.Id == sourceWalletId.Value && s.DeletedAt is null))
            {
                throw new DraftRuleException("Không tìm thấy ví nguồn được chọn.");
            }

            if (purposeWalletId.HasValue && !purposes.Any(p => p.Id == purposeWalletId.Value))
            {
                throw new DraftRuleException("Không tìm thấy ví mục đích được chọn.");
            }

            var payload = await _queryHandlers.ComputeComparisonPayloadAsync(
                userId, firstFrom, firstTo, secondFrom, secondTo, sourceWalletId, purposeWalletId, sources, purposes, goals, gateCt);
            var message = PumiMessageFormatter.BuildComparisonMessage(payload);

            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Comparison,
                fingerprint,
                prompt,
                new PumiAssistantResponse("compare", message, 0, Compare: payload),
                gateCt);
        }, ct);
    }

    private async Task<PumiAssistantResponse?> FindExistingAsync(
        Guid userId,
        Guid requestId,
        string fingerprint,
        string text,
        CancellationToken ct,
        string? rejectedFingerprint = null)
    {
        var existingDraft = await draftStore.FindDraftByRequestAsync(userId, requestId, ct);
        if (existingDraft is not null)
        {
            if (existingDraft.Text != text || existingDraft.ExpiresAt.HasValue)
            {
                throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
            }

            return await _draftHandler.HydrateExistingDraftAsync(userId, existingDraft, ct);
        }

        var existingInteraction = await draftStore.FindInteractionByRequestAsync(userId, requestId, ct);
        if (existingInteraction is not null)
        {
            if (rejectedFingerprint is not null &&
                string.Equals(existingInteraction.RequestFingerprint, rejectedFingerprint, StringComparison.Ordinal))
            {
                var rejected = JsonSerializer.Deserialize<PumiAssistantResponse>(
                    existingInteraction.ResponseJson,
                    PumiEntityResolver.JsonOptions);
                throw new DraftRuleException(rejected?.Message ?? "Không đọc được kết quả nhận diện. Vui lòng thử lại.");
            }

            if (existingInteraction.RequestFingerprint != fingerprint)
            {
                throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
            }

            var stored = JsonSerializer.Deserialize<PumiAssistantResponse>(
                             existingInteraction.ResponseJson,
                             PumiEntityResolver.JsonOptions)
                ?? throw new DraftRuleException("Không đọc được kết quả tương tác đã lưu.");
            var usage = await drafts.CountTodayAsync(userId, ct);
            return PumiMessageFormatter.NormalizeResponseFromTypedPayload(stored) with { UsageToday = usage };
        }

        return null;
    }

    private Task<PumiAssistantResponse> PersistInteractionAsync(
        Guid userId,
        Guid requestId,
        PumiInteractionKind kind,
        string fingerprint,
        string promptText,
        PumiAssistantResponse response,
        CancellationToken ct) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);

            if (await FindExistingAsync(userId, requestId, fingerprint, promptText, token) is { } replay)
            {
                return replay;
            }

            if (await drafts.CountTodayAsync(userId, token) >= DraftService.DailyQuota)
            {
                throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
            }

            var today = BusinessCalendar.Today(clock);
            var json = JsonSerializer.Serialize(response, PumiEntityResolver.JsonOptions);
            var interaction = PumiInteraction.Create(
                userId, requestId, kind, fingerprint, promptText, json, today, clock.GetUtcNow());
            await draftStore.AddInteractionAsync(interaction, token);
            await draftStore.SaveChangesAsync(token);

            var usage = await drafts.CountTodayAsync(userId, token);
            return response with { UsageToday = usage };
        }, ct: ct);
}
