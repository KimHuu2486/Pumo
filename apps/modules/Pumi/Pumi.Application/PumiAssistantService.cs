// Purpose: Orchestrate unified Pumi U502-U505 assistant workflows, idempotency, shared quota and handler dispatch.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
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
    IPumiAssistantAi? assistantAi = null,
    PumiFeatureOptions? features = null,
    IPumiNarrator? narrator = null,
    PumiAgentLoop? agentLoop = null,
    IRecurringQueryFacade? recurringQueries = null)
{
    // Saved next to the response so a replay shows the first wording. Never part of the public response.
    internal const string NarrationField = "narration";
    private readonly PumiForecastReader? _forecastReader = features?.Forecast == true ? new(ledgerQueries) : null;
    private readonly bool _visuals = features?.Visuals == true;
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
        CancellationToken ct = default,
        Guid? conversationId = null)
    {
        // Without the agent there is no memory, so nothing links the turns.
        var conversation = agentLoop is null || conversationId == Guid.Empty ? null : conversationId;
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
                    userId, requestId, PumiInteractionKind.Clarify, fingerprint, text, transferClarify, gateCt, conversationId: conversation);
            }

            var classifier = _classifier;
            var agentFailed = false;
            var handedOver = false;
            int? retryAfterSeconds = null;
            if (agentLoop is not null)
            {
                var turn = await agentLoop.RunAsync(
                    new PumiToolScope(userId, today, historicalSources, [.. purposes], [.. goals],
                        features?.Planning == true, features?.Streak == true, features?.Forecast == true),
                    conversation is { } id
                        ? await draftStore.ListConversationAsync(
                            userId, id, clock.GetUtcNow() - PumiConversationContext.Lifetime, PumiConversationContext.MaxTurns, gateCt)
                        : [],
                    text, ledgerQueries, planningQueries, clock, await draftStore.FindStyleAsync(userId, gateCt), gateCt, recurringQueries);
                if (turn.Response is not null)
                {
                    var answered = await PumiVisuals.AttachAsync(turn.Response, _visuals, ledgerQueries, userId, today, gateCt);
                    return await PersistInteractionAsync(
                        userId, requestId, turn.Kind, fingerprint, text, answered, gateCt, turn.Narration, conversation);
                }

                if (turn.Handover)
                {
                    handedOver = true;
                }
                else
                {
                    // The agent has used the time budget, so today's flow continues without another model call.
                    classifier = new PumiIntentClassifier(agentLoop.LocalRecognizer, null);
                    agentFailed = true;
                    retryAfterSeconds = turn.RetryAfterSeconds;
                }
            }

            PumiAiIntentResult intent;
            try
            {
                intent = await classifier.ClassifyAsync(text, today, activeSources, activePurposes, activeGoals, gateCt);
            }
            catch (Exception ex) when (handedOver && agentLoop is not null &&
                (ex is HttpRequestException || (ex is OperationCanceledException && !gateCt.IsCancellationRequested)))
            {
                // The agent already spent part of the budget before handover; fall back to local rules instead of 502.
                intent = await new PumiIntentClassifier(agentLoop.LocalRecognizer, null)
                    .ClassifyAsync(text, today, activeSources, activePurposes, activeGoals, gateCt);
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

            if (agentFailed && (intent is { Intent: "clarify" } or { Intent: "transaction", AmountVnd: null }))
            {
                // The keyword rules read a question such as "Tháng trước tôi chi bao nhiêu?" as an entry without an amount.
                // An open question cannot be answered without the agent. The user may retry without losing a turn.
                if (retryAfterSeconds is { } seconds)
                    throw new PumiProviderBusyException(seconds);
                throw new HttpRequestException("Pumi Agent could not answer.");
            }

            if (intent.Intent == "transaction")
            {
                var (persistedDraft, clarify) = await _draftHandler.HandleAsync(
                    userId, requestId, text, today, intent, activeSources, activePurposes, activeGoals, gateCt);
                return persistedDraft ?? await PersistInteractionAsync(
                    userId, requestId, PumiInteractionKind.Clarify, fingerprint, text, clarify!, gateCt, conversationId: conversation);
            }

            var (kind, response) = intent.Intent switch
            {
                "balance" => await _queryHandlers.HandleBalanceAsync(
                    userId, text, today, intent, activeSources, activePurposes, activeGoals, _forecastReader, gateCt),
                "cashflow" => await _queryHandlers.HandleCashflowAsync(
                    userId, text, today, intent, historicalSources, purposes.ToArray(), gateCt),
                "compare" => await _queryHandlers.HandleCompareAsync(
                    userId, text, today, intent, historicalSources, purposes.ToArray(), gateCt),
                "budget" => await _budgetHandler.HandleAsync(
                    userId, text, today, intent, activeSources, activePurposes, _forecastReader, gateCt),
                _ => (
                    PumiInteractionKind.Clarify,
                    PumiMessageFormatter.BuildClarifyResponse(
                        PumiMessageFormatter.SanitizeClarifyReason(
                            intent.ClarifyReason,
                            "Mình là Pumi — trợ lý tài chính của Pumo. Bạn có thể nhắn để ghi nhanh giao dịch thu/chi (kèm số tiền), quét hóa đơn, hỏi số dư ví, xem tổng thu chi, so sánh hai khoảng thời gian hoặc xin gợi ý ngân sách."),
                        missingFields: [],
                        [],
                        [],
                        []))
            };

            var narration = agentFailed ? null : await NarrateAsync(response, gateCt);
            response = await PumiVisuals.AttachAsync(response, _visuals, ledgerQueries, userId, today, gateCt);
            return await PersistInteractionAsync(userId, requestId, kind, fingerprint, text, response, gateCt, narration, conversation);
        }, ct);
    }

    /// <summary>Unlinks every turn of the owner's conversation, so Pumi no longer remembers it. Quota and replay stay intact.</summary>
    public Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct = default) =>
        draftStore.ForgetConversationAsync(userId, conversationId, ct);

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
            var response = new PumiAssistantResponse("compare", message, 0, Compare: payload);
            var narration = await NarrateAsync(response, gateCt);
            response = await PumiVisuals.AttachAsync(response, _visuals, ledgerQueries, userId, today, gateCt);

            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Comparison,
                fingerprint,
                prompt,
                response,
                gateCt,
                narration);
        }, ct);
    }

    /// <summary>Rephrases a computed answer. Any failure keeps the template and never affects the quota.</summary>
    private async Task<string?> NarrateAsync(PumiAssistantResponse response, CancellationToken ct)
    {
        if (narrator is null || response.Kind is not ("answer" or "compare" or "suggestion"))
        {
            return null;
        }

        try
        {
            return PumiNarration.Create(response.Message, NamesIn(response)) is { } narration
                ? narration.Restore(await narrator.NarrateAsync(response.Kind, narration.Masked, narration.Names, ct))
                : null;
        }
        catch (Exception error) when (!ct.IsCancellationRequested &&
            error is HttpRequestException or OperationCanceledException or RegexMatchTimeoutException)
        {
            return null;
        }
    }

    private static IEnumerable<string> NamesIn(PumiAssistantResponse response)
    {
        var names = (response.Answer?.Wallets.Select(w => w.Name) ?? [])
            .Concat(response.Answer?.Forecasts?.Select(f => f.Name) ?? [])
            .Concat(response.Compare?.Contributions.Select(c => c.Name) ?? [])
            .Concat(response.Suggestion?.Lines.Select(l => l.Name) ?? []);
        string?[] labels =
        [
            response.Answer?.ScopeLabel, response.Compare?.ScopeLabel,
            response.Suggestion?.FromPurposeName, response.Suggestion?.TargetPurposeName
        ];
        return names.Concat(labels.OfType<string>());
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
            var narration = (string?)JsonNode.Parse(existingInteraction.ResponseJson)![NarrationField];
            var response = PumiMessageFormatter.NormalizeResponseFromTypedPayload(stored);
            return response with { Message = narration ?? response.Message, UsageToday = usage };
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
        CancellationToken ct,
        string? narration = null,
        Guid? conversationId = null) =>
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
            var cleanNarration = string.IsNullOrWhiteSpace(narration) ? null : narration;
            var json = JsonSerializer.Serialize(response, PumiEntityResolver.JsonOptions);
            if (cleanNarration is not null)
            {
                var stored = JsonNode.Parse(json)!.AsObject();
                stored[NarrationField] = cleanNarration;
                json = stored.ToJsonString(PumiEntityResolver.JsonOptions);
            }

            var interaction = PumiInteraction.Create(
                userId, requestId, kind, fingerprint, promptText, json, today, clock.GetUtcNow(), conversationId);
            await draftStore.AddInteractionAsync(interaction, token);
            await draftStore.SaveChangesAsync(token);

            var usage = await drafts.CountTodayAsync(userId, token);
            return response with { Message = cleanNarration ?? response.Message, UsageToday = usage };
        }, ct: ct);
}
