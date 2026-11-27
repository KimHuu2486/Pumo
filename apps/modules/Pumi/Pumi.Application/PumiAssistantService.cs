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
    IPumiInteractionStore interactionStore,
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

    /// <summary>Processes a natural-language Pumi request for U502, U503, U504 or U505 with shared quota and idempotency.</summary>
    public async Task<PumiAssistantResponse> QueryAsync(
        Guid userId,
        Guid requestId,
        string input,
        CancellationToken ct = default)
    {
        var text = DraftService.ValidateInput(requestId, input);
        var fingerprint = PumiEntityResolver.ComputeFingerprint($"query:{PumiEntityResolver.Normalize(text)}");

        if (await FindExistingAsync(userId, requestId, fingerprint, text, ct) is { } existing)
        {
            return existing;
        }

        if (await drafts.CountTodayAsync(userId, ct) >= DraftService.DailyQuota)
        {
            throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
        }

        var today = BusinessCalendar.Today(clock);
        var sources = await ledgerQueries.ListSourceWalletsAsync(userId, ct);
        var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, ct);
        var goals = await planningQueries.ListGoalsAsync(userId, ct);

        var activeSources = sources.Where(w => w.ArchivedAt is null && w.DeletedAt is null).ToArray();
        var activePurposes = purposes.Where(p => p.IsActive).ToArray();
        var activeGoals = goals.Where(g => string.Equals(g.Status, "active", StringComparison.OrdinalIgnoreCase)).ToArray();

        var intent = await _classifier.ClassifyAsync(text, today, activeSources, activePurposes, activeGoals, ct);

        if (intent.Intent == "transaction")
        {
            var (persistedDraft, clarify) = await _draftHandler.HandleAsync(
                userId, requestId, text, today, intent, activeSources, activePurposes, activeGoals, ct);
            return persistedDraft ?? await PersistInteractionAsync(
                userId, requestId, PumiInteractionKind.Clarify, fingerprint, text, clarify!, ct);
        }

        var (kind, response) = intent.Intent switch
        {
            "balance" => await _queryHandlers.HandleBalanceAsync(
                userId, text, intent, activeSources, activePurposes, activeGoals, ct),
            "cashflow" => await _queryHandlers.HandleCashflowAsync(
                userId, text, today, intent, activeSources, activePurposes, ct),
            "compare" => await _queryHandlers.HandleCompareAsync(
                userId, text, today, intent, activeSources, activePurposes, ct),
            "budget" => await _budgetHandler.HandleAsync(
                userId, text, today, intent, activeSources, activePurposes, ct),
            _ => (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    intent.ClarifyReason ??
                    "Pumi chưa xác định rõ yêu cầu. Bạn có thể mô tả giao dịch thu/chi (kèm số tiền), hỏi số dư ví, thống kê thu chi, so sánh hai kỳ hoặc xin gợi ý ngân sách.",
                    missingFields: [],
                    activeSources.Where(w => w.Provider is null).Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()))
        };

        return await PersistInteractionAsync(userId, requestId, kind, fingerprint, text, response, ct);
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

        if (await FindExistingAsync(userId, requestId, fingerprint, prompt, ct) is { } existing)
        {
            return existing;
        }

        if (await drafts.CountTodayAsync(userId, ct) >= DraftService.DailyQuota)
        {
            throw new DraftRuleException("Đã hết lượt Pumi hôm nay.");
        }

        var sources = await ledgerQueries.ListSourceWalletsAsync(userId, ct);
        var purposes = await ledgerQueries.ListPurposeWalletsAsync(userId, ct);
        var goals = await planningQueries.ListGoalsAsync(userId, ct);

        if (sourceWalletId.HasValue && !sources.Any(s => s.Id == sourceWalletId.Value && s.DeletedAt is null))
        {
            throw new DraftRuleException("Không tìm thấy ví nguồn được chọn.");
        }

        if (purposeWalletId.HasValue && !purposes.Any(p => p.Id == purposeWalletId.Value))
        {
            throw new DraftRuleException("Không tìm thấy ví mục đích được chọn.");
        }

        var payload = await _queryHandlers.ComputeComparisonPayloadAsync(
            userId, firstFrom, firstTo, secondFrom, secondTo, sourceWalletId, purposeWalletId, sources, purposes, goals, ct);
        var message = PumiMessageFormatter.BuildComparisonMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.Comparison,
            fingerprint,
            prompt,
            new PumiAssistantResponse("compare", message, 0, Compare: payload),
            ct);
    }

    private async Task<PumiAssistantResponse?> FindExistingAsync(
        Guid userId,
        Guid requestId,
        string fingerprint,
        string text,
        CancellationToken ct)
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

        var existingInteraction = await interactionStore.FindByRequestAsync(userId, requestId, ct);
        if (existingInteraction is not null)
        {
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

    private async Task<PumiAssistantResponse> PersistInteractionAsync(
        Guid userId,
        Guid requestId,
        PumiInteractionKind kind,
        string fingerprint,
        string promptText,
        PumiAssistantResponse response,
        CancellationToken ct)
    {
        var saved = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, 0, token);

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
            await interactionStore.AddAsync(interaction, token);
            await interactionStore.SaveChangesAsync(token);

            var usage = await drafts.CountTodayAsync(userId, token);
            return response with { UsageToday = usage };
        }, ct: ct);

        return saved;
    }
}
