// Purpose: Orchestrate unified Pumi U502-U505 assistant workflows, authoritative backend queries, minimal-data AI phrasing and shared quota.
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Shared;

namespace Pumo.Pumi;

/// <summary>Minimal non-PII context passed to Gemini for intent and parameter extraction.</summary>
public sealed record PumiAiInterpretRequest(
    string Text,
    DateOnly Today,
    IReadOnlyList<string> SourceWalletNames,
    IReadOnlyList<string> PurposeWalletNames,
    IReadOnlyList<string> GoalNames);

/// <summary>Structured intent and parameters extracted from Vietnamese user input.</summary>
public sealed record PumiAiIntentResult(
    string Intent,
    long? AmountVnd = null,
    bool? IsExpense = null,
    DateOnly? OccurredDate = null,
    string? Note = null,
    string? SourceWalletHint = null,
    string? PurposeOrGoalHint = null,
    DateOnly? FirstFrom = null,
    DateOnly? FirstTo = null,
    DateOnly? SecondFrom = null,
    DateOnly? SecondTo = null,
    string? ClarifyReason = null);

/// <summary>Minimal backend-computed financial facts passed to Gemini strictly for Vietnamese explanation phrasing.</summary>
public sealed record PumiAiNarrateRequest(
    string Intent,
    string UserPrompt,
    string BackendFactsJson,
    long? MaxSuggestedAmountVnd = null);

/// <summary>Optional external AI port for intent extraction and grounded Vietnamese phrasing.</summary>
public interface IPumiAssistantAi
{
    Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct);
    Task<string> NarrateAsync(PumiAiNarrateRequest request, CancellationToken ct);
}

/// <summary>Application service coordinating U502-U505 assistant queries, comparisons, suggestions, idempotency and shared 15/day quota.</summary>
public sealed partial class PumiAssistantService(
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
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    /// <summary>Processes a natural-language Pumi request for U502, U503, U504 or U505 with shared quota and idempotency.</summary>
    public async Task<PumiAssistantResponse> QueryAsync(
        Guid userId,
        Guid requestId,
        string input,
        CancellationToken ct = default)
    {
        var text = DraftService.ValidateInput(requestId, input);
        var fingerprint = ComputeFingerprint($"query:{Normalize(text)}");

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

        // Execute external AI interpretation outside PostgreSQL transactions and advisory locks.
        // Restrict context names strictly to entities explicitly mentioned in user text.
        var intent = assistantAi is not null
            ? await assistantAi.InterpretAsync(
                new PumiAiInterpretRequest(
                    text,
                    today,
                    FilterMentionedNames(text, activeSources.Select(w => w.Name)),
                    FilterMentionedNames(text, activePurposes.Select(p => p.Name)),
                    FilterMentionedNames(text, activeGoals.Select(g => g.Name))),
                ct)
            : await InterpretLocallyAsync(text, today, activeSources, activePurposes, activeGoals, ct);

        return intent.Intent switch
        {
            "transaction" => await HandleTransactionAsync(
                userId, requestId, text, fingerprint, today, intent, activeSources, activePurposes, activeGoals, ct),
            "balance" => await HandleBalanceQueryAsync(
                userId, requestId, text, fingerprint, today, intent, activeSources, activePurposes, activeGoals, ct),
            "cashflow" => await HandleCashflowQueryAsync(
                userId, requestId, text, fingerprint, today, intent, activeSources, activePurposes, ct),
            "compare" => await HandleCompareQueryAsync(
                userId, requestId, text, fingerprint, today, intent, activeSources, activePurposes, ct),
            "budget" => await HandleBudgetSuggestionAsync(
                userId, requestId, text, fingerprint, today, intent, activeSources, activePurposes, ct),
            _ => await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    intent.ClarifyReason ??
                    "Pumi chưa xác định rõ yêu cầu. Bạn có thể mô tả giao dịch thu/chi (kèm số tiền), hỏi số dư ví, thống kê thu chi, so sánh hai kỳ hoặc xin gợi ý ngân sách.",
                    missingFields: [],
                    activeSources.Where(w => w.Provider is null).Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()),
                ct)
        };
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
        ValidateRange(firstFrom, firstTo, today);
        ValidateRange(secondFrom, secondTo, today);

        var fingerprint = ComputeFingerprint(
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

        var payload = await ComputeComparisonPayloadAsync(
            userId, firstFrom, firstTo, secondFrom, secondTo, sourceWalletId, purposeWalletId, sources, purposes, goals, ct);
        var message = BuildComparisonMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.Comparison,
            fingerprint,
            prompt,
            new PumiAssistantResponse("compare", message, 0, Compare: payload),
            ct);
    }

    private async Task<PumiAssistantResponse> HandleTransactionAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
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
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    intent.ClarifyReason ??
                    $"Pumi chưa rõ {string.Join(" và ", clarifyMissing)} trong câu này. Bạn hãy bổ sung để tạo giao dịch nháp, hoặc nhập thủ công.",
                    clarifyMissing,
                    manualSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()),
                ct);
        }

        var matchedSources = MatchSources(manualSources, intent.SourceWalletHint ?? text);
        Guid? selectedSourceId = null;
        IReadOnlyList<PumiNamedOption>? candidateSources = null;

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
        IReadOnlyList<PumiNamedOption>? candidatePurposes = null;
        IReadOnlyList<PumiNamedOption>? candidateGoals = null;

        if (intent.IsExpense != false)
        {
            var matchedPurposes = MatchPurposes(activePurposes, intent.PurposeOrGoalHint ?? text);
            if (matchedPurposes.Count == 1)
            {
                selectedPurposeId = matchedPurposes[0].Id;
            }
            else if (matchedPurposes.Count > 1)
            {
                candidatePurposes = matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray();
            }

            if (selectedPurposeId is null && (candidatePurposes is null || candidatePurposes.Count == 0))
            {
                var matchedGoals = MatchGoals(activeGoals, intent.PurposeOrGoalHint ?? text);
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
            JsonOptions);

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
        var message = BuildDraftMessage(draft, candidateSources);
        return new PumiAssistantResponse("draft", message, usageToday, Draft: draft);
    }

    private async Task<PumiAssistantResponse> HandleBalanceQueryAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        GoalSummary[] activeGoals,
        CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var lower = Normalize(text);
        var allSourcesRequested = AllWalletsPhrasePattern().IsMatch(lower);
        var allPurposesRequested = AllPurposesPhrasePattern().IsMatch(lower);

        var explicitSourceHint = allSourcesRequested
            ? null
            : ResolveExplicitHint(ExtractRequestedWalletName(lower), intent.SourceWalletHint);
        var explicitPurposeHint = allPurposesRequested
            ? null
            : ResolveExplicitHint(ExtractRequestedPurposeName(lower), intent.PurposeOrGoalHint);

        var hasExplicitSource = !string.IsNullOrWhiteSpace(explicitSourceHint);
        var hasExplicitPurpose = !string.IsNullOrWhiteSpace(explicitPurposeHint);

        var matchedSources = hasExplicitSource
            ? MatchSourcesByHint(activeSources, explicitSourceHint)
            : allSourcesRequested || allPurposesRequested
                ? []
                : MatchSources(activeSources, text);

        var matchedPurposes = hasExplicitPurpose
            ? MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : allSourcesRequested || allPurposesRequested
                ? []
                : MatchPurposes(activePurposes, text);

        if (hasExplicitSource &&
            matchedSources.Count == 0 &&
            !hasExplicitPurpose &&
            matchedPurposes.Count == 0 &&
            !ExplicitSourceKeywordPattern().IsMatch(lower))
        {
            var fallbackPurposes = MatchPurposesByHint(activePurposes, explicitSourceHint);
            if (fallbackPurposes.Count > 0)
            {
                matchedPurposes = fallbackPurposes;
                explicitSourceHint = null;
                hasExplicitSource = false;
            }
        }

        if (matchedSources.Count > 1 || matchedPurposes.Count > 1 || (matchedSources.Count == 1 && matchedPurposes.Count == 1))
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Có nhiều ví phù hợp với câu hỏi. Vui lòng chọn chính xác ví nguồn hoặc ví mục đích cần tra cứu.",
                    ["ví cần tra cứu"],
                    matchedSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []),
                ct);
        }

        if ((hasExplicitSource && matchedSources.Count == 0) || (hasExplicitPurpose && matchedPurposes.Count == 0))
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Không tìm thấy ví phù hợp trong tài khoản của bạn. Hãy chọn một ví bên dưới.",
                    ["ví cần tra cứu"],
                    activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()),
                ct);
        }

        var overview = await planningQueries.GetBudgetOverviewAsync(userId, ct);
        var facts = new List<PumiWalletBalanceFact>();
        var hasUnknown = false;
        string? unknownReason = null;

        if (matchedSources.Count == 1)
        {
            var wallet = matchedSources[0];
            var uncertain = wallet.AwaitingReconciliation || (wallet.ExcludeBalanceUntil.HasValue && wallet.ExcludeBalanceUntil > now);
            if (uncertain)
            {
                hasUnknown = true;
                unknownReason = "Số dư ví hiện chưa được xác nhận đầy đủ (đang chờ đối soát). Không thay dữ liệu chưa biết bằng 0.";
            }

            facts.Add(new PumiWalletBalanceFact(
                wallet.Id,
                wallet.Name,
                "source",
                uncertain ? null : wallet.BalanceVnd,
                null,
                null,
                null,
                wallet.Provider is not null ? wallet.BalanceConfirmedAt : now,
                uncertain,
                uncertain ? $"Chờ đối soát{(wallet.BalanceConfirmedAt.HasValue ? $"; số dư xác nhận gần nhất {FormatVnd(wallet.BalanceVnd)} lúc {FormatVietnamTime(wallet.BalanceConfirmedAt.Value)}" : "")}" : null));
        }
        else if (matchedPurposes.Count == 1)
        {
            var purpose = matchedPurposes[0];
            var line = overview.Budget?.Lines.SingleOrDefault(l => l.PurposeId == purpose.Id);
            if (overview.OpenPeriod is null || overview.Budget is null)
            {
                hasUnknown = true;
                unknownReason = $"Chưa có kỳ ngân sách đang mở để xác định phần còn lại của ví mục đích {purpose.Name}.";
                facts.Add(new PumiWalletBalanceFact(purpose.Id, purpose.Name, "purpose", null, null, null, null, now, true, unknownReason));
            }
            else
            {
                var allocated = line?.AllocatedVnd ?? 0;
                var spent = line?.SpentVnd ?? 0;
                var remaining = line?.RemainingVnd ?? 0;
                facts.Add(new PumiWalletBalanceFact(purpose.Id, purpose.Name, "purpose", null, remaining, allocated, spent, now, false,
                    $"Kỳ {overview.OpenPeriod.StartOn:dd/MM}–{overview.OpenPeriod.EndOnExclusive.AddDays(-1):dd/MM}"));
            }
        }
        else if (!string.IsNullOrWhiteSpace(intent.SourceWalletHint) || !string.IsNullOrWhiteSpace(intent.PurposeOrGoalHint))
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Không tìm thấy ví phù hợp trong tài khoản của bạn. Hãy chọn một ví bên dưới.",
                    ["ví cần tra cứu"],
                    activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()),
                ct);
        }
        else
        {
            if (activeSources.Length == 0 && activePurposes.Length == 0)
            {
                hasUnknown = true;
                unknownReason = "Tài khoản chưa có ví nguồn hoặc ví mục đích nào đang hoạt động.";
            }

            foreach (var wallet in activeSources)
            {
                var uncertain = wallet.AwaitingReconciliation || (wallet.ExcludeBalanceUntil.HasValue && wallet.ExcludeBalanceUntil > now);
                if (uncertain)
                {
                    hasUnknown = true;
                    unknownReason ??= "Một số ví liên kết đang chờ đối soát; số liệu chưa xác nhận không được thay bằng 0.";
                }

                facts.Add(new PumiWalletBalanceFact(
                    wallet.Id,
                    wallet.Name,
                    "source",
                    uncertain ? null : wallet.BalanceVnd,
                    null,
                    null,
                    null,
                    wallet.Provider is not null ? wallet.BalanceConfirmedAt : now,
                    uncertain,
                    uncertain ? "Chờ đối soát" : null));
            }
        }

        var payload = new PumiAnswerPayload(
            facts.Count == 1 ? facts[0].Name : "Tất cả ví đang hoạt động",
            now,
            overview.OpenPeriod?.StartOn,
            overview.OpenPeriod?.EndOnExclusive.AddDays(-1),
            null,
            null,
            0,
            0,
            hasUnknown,
            unknownReason,
            facts);

        var message = BuildBalanceAnswerMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.BalanceQuery,
            fingerprint,
            text,
            new PumiAssistantResponse("answer", message, 0, Answer: payload),
            ct);
    }

    private async Task<PumiAssistantResponse> HandleCashflowQueryAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        CancellationToken ct)
    {
        var ranges = TransactionTextParser.ExtractDateRanges(text, today);
        var from = intent.FirstFrom ?? (ranges.Count > 0 ? ranges[0].From : new DateOnly(today.Year, today.Month, 1));
        var to = intent.FirstTo ?? (ranges.Count > 0 ? ranges[0].To : today);

        if (from > to || to > today)
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Khoảng thời gian thống kê không hợp lệ hoặc vượt quá ngày hiện tại. Vui lòng chọn lại khoảng ngày.",
                    ["khoảng thời gian"],
                    [], [], []),
                ct);
        }

        var scoped = await ResolveScopedFiltersOrClarifyAsync(
            userId,
            requestId,
            text,
            fingerprint,
            intent.SourceWalletHint,
            intent.PurposeOrGoalHint,
            activeSources,
            activePurposes,
            "thống kê",
            ct);
        if (scoped.Clarify is not null)
        {
            return scoped.Clarify;
        }

        var sourceId = scoped.Source?.Id;
        var purposeId = scoped.Purpose?.Id;
        var groups = await ledgerQueries.GetScopedReportAsync(userId, from, to.AddDays(1), sourceId, purposeId, ct);

        var totalIncome = groups.Where(g => !g.IsExpense).Sum(g => g.TotalVnd);
        var totalExpense = groups.Where(g => g.IsExpense).Sum(g => g.TotalVnd);
        var unclassifiedExpense = groups.Where(g => g.IsExpense && !g.PurposeWalletId.HasValue && !g.GoalId.HasValue).Sum(g => g.TotalVnd);
        var goalExpense = groups.Where(g => g.IsExpense && g.GoalId.HasValue).Sum(g => g.TotalVnd);

        var uncertainWallets = activeSources
            .Where(w => (!sourceId.HasValue || w.Id == sourceId.Value) && w.AwaitingReconciliation)
            .ToArray();
        var hasUnknown = uncertainWallets.Length > 0;
        var unknownReason = hasUnknown
            ? $"Ví {string.Join(", ", uncertainWallets.Select(w => w.Name))} đang chờ đối soát nên dữ liệu đồng bộ có thể chưa đầy đủ."
            : null;

        var scopeParts = new List<string>();
        if (scoped.Source is not null) scopeParts.Add($"Ví nguồn {scoped.Source.Name}");
        if (scoped.Purpose is not null) scopeParts.Add($"Mục đích {scoped.Purpose.Name}");
        var scopeLabel = scopeParts.Count > 0 ? string.Join(" · ", scopeParts) : "Tất cả ví";

        var payload = new PumiAnswerPayload(
            scopeLabel,
            clock.GetUtcNow(),
            from,
            to,
            totalIncome,
            totalExpense,
            unclassifiedExpense,
            goalExpense,
            hasUnknown,
            unknownReason,
            []);

        var message = BuildCashflowAnswerMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.CashflowQuery,
            fingerprint,
            text,
            new PumiAssistantResponse("answer", message, 0, Answer: payload),
            ct);
    }

    private async Task<PumiAssistantResponse> HandleCompareQueryAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        CancellationToken ct)
    {
        var extracted = TransactionTextParser.ExtractDateRanges(text, today);
        var firstFrom = intent.FirstFrom ?? (extracted.Count >= 2 ? extracted[0].From : (DateOnly?)null);
        var firstTo = intent.FirstTo ?? (extracted.Count >= 2 ? extracted[0].To : (DateOnly?)null);
        var secondFrom = intent.SecondFrom ?? (extracted.Count >= 2 ? extracted[1].From : (DateOnly?)null);
        var secondTo = intent.SecondTo ?? (extracted.Count >= 2 ? extracted[1].To : (DateOnly?)null);

        if (!firstFrom.HasValue || !firstTo.HasValue || !secondFrom.HasValue || !secondTo.HasValue ||
            firstFrom.Value > firstTo.Value || secondFrom.Value > secondTo.Value ||
            firstTo.Value > today || secondTo.Value > today)
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Vui lòng nêu rõ hai khoảng thời gian hợp lệ (không vượt quá ngày hiện tại) để Pumi so sánh chi tiêu.",
                    ["hai khoảng thời gian so sánh"],
                    [], [], []),
                ct);
        }

        var scoped = await ResolveScopedFiltersOrClarifyAsync(
            userId,
            requestId,
            text,
            fingerprint,
            intent.SourceWalletHint,
            intent.PurposeOrGoalHint,
            activeSources,
            activePurposes,
            "so sánh",
            ct);
        if (scoped.Clarify is not null)
        {
            return scoped.Clarify;
        }

        var sourceId = scoped.Source?.Id;
        var purposeId = scoped.Purpose?.Id;
        var goals = await planningQueries.ListGoalsAsync(userId, ct);

        var payload = await ComputeComparisonPayloadAsync(
            userId, firstFrom.Value, firstTo.Value, secondFrom.Value, secondTo.Value, sourceId, purposeId, activeSources, activePurposes, goals, ct);
        var message = BuildComparisonMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.Comparison,
            fingerprint,
            text,
            new PumiAssistantResponse("compare", message, 0, Compare: payload),
            ct);
    }

    private async Task<PumiAssistantResponse> HandleBudgetSuggestionAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        CancellationToken ct)
    {
        if (activePurposes.Length == 0)
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Bạn chưa có ví mục đích chi tiêu đang hoạt động để xem xét điều chỉnh ngân sách.",
                    ["ví mục đích"],
                    [], [], []),
                ct);
        }

        var lower = Normalize(text);
        var overview = await planningQueries.GetBudgetOverviewAsync(userId, ct);
        var allPeriods = overview.Periods ?? (overview.OpenPeriod is not null ? [overview.OpenPeriod] : []);
        var requestedPeriod = ResolveRequestedBudgetPeriod(text, lower, today, intent, allPeriods, overview.OpenPeriod);
        if (requestedPeriod.Status is BudgetPeriodQueryStatus.Closed or BudgetPeriodQueryStatus.NonOpenRange)
        {
            var closedPayload = new PumiSuggestionPayload(
                requestedPeriod.MatchedPeriod?.Id,
                requestedPeriod.MatchedPeriod?.StartOn ?? requestedPeriod.RangeFrom,
                requestedPeriod.MatchedPeriod?.EndOnExclusive.AddDays(-1) ?? requestedPeriod.RangeTo,
                await ledgerQueries.GetConfirmedBalanceAsync(userId, ct),
                0, 0,
                CanApply: false,
                ActionKind: null,
                FromPurposeId: null,
                FromPurposeName: null,
                TargetPurposeId: null,
                TargetPurposeName: null,
                SuggestedAmountVnd: null,
                Basis: requestedPeriod.Message!,
                Lines: []);

            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.BudgetSuggestion,
                fingerprint,
                text,
                new PumiAssistantResponse("suggestion", closedPayload.Basis, 0, Suggestion: closedPayload),
                ct);
        }

        if (overview.OpenPeriod is null || overview.Budget is null)
        {
            var noPeriodPayload = new PumiSuggestionPayload(
                null, null, null,
                await ledgerQueries.GetConfirmedBalanceAsync(userId, ct),
                0, 0,
                CanApply: false,
                ActionKind: null,
                FromPurposeId: null,
                FromPurposeName: null,
                TargetPurposeId: null,
                TargetPurposeName: null,
                SuggestedAmountVnd: null,
                Basis: "Chưa có kỳ ngân sách đang mở để cấp hoặc điều chuyển thực tế (không coi kế hoạch dự kiến là tiền đã cấp).",
                Lines: []);

            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.BudgetSuggestion,
                fingerprint,
                text,
                new PumiAssistantResponse("suggestion", noPeriodPayload.Basis, 0, Suggestion: noPeriodPayload),
                ct);
        }

        var budget = overview.Budget;
        var priorityMap = overview.Plan?.Items
            .Where(i => i.TargetType == "purpose")
            .ToDictionary(i => i.TargetId, i => i.Priority) ?? [];
        var plannedMap = overview.Plan?.Items
            .Where(i => i.TargetType == "purpose")
            .ToDictionary(i => i.TargetId, i => i.Amount) ?? [];

        var explicitPurposeHint = ResolveExplicitHint(ExtractRequestedBudgetTarget(lower), intent.PurposeOrGoalHint);
        var matchedPurposes = !string.IsNullOrWhiteSpace(explicitPurposeHint)
            ? MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : MatchPurposes(activePurposes, text);
        if (matchedPurposes.Count > 1)
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Có nhiều ví mục đích phù hợp. Vui lòng chọn ví mục đích bạn muốn Pumi gợi ý điều chỉnh.",
                    ["ví mục đích"],
                    [],
                    matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []),
                ct);
        }

        if (matchedPurposes.Count == 0 && (!string.IsNullOrWhiteSpace(explicitPurposeHint) || activePurposes.Length > 1))
        {
            return await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    "Không tìm thấy ví mục đích phù hợp hoặc chưa rõ mục đích cần gợi ý. Vui lòng chọn một ví mục đích đang hoạt động.",
                    ["ví mục đích"],
                    [],
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []),
                ct);
        }

        var lines = activePurposes.Select(p =>
        {
            var line = budget.Lines.SingleOrDefault(l => l.PurposeId == p.Id);
            var allocated = line?.AllocatedVnd ?? 0;
            var spent = line?.SpentVnd ?? 0;
            var remaining = line?.RemainingVnd ?? 0;
            decimal? util = allocated > 0 ? Math.Round((decimal)spent / allocated * 100m, 1) : null;
            int? priority = priorityMap.TryGetValue(p.Id, out var prio) ? prio : null;
            return new PumiBudgetSuggestionLine(p.Id, p.Name, allocated, spent, remaining, util, priority);
        }).ToArray();

        var targetLine = matchedPurposes.Count == 1
            ? lines.Single(l => l.PurposeId == matchedPurposes[0].Id)
            : lines.Single();

        var available = budget.AvailableVnd;
        var shortfall = budget.ShortfallVnd;
        var awaitingReconciliation = activeSources.Any(w => w.AwaitingReconciliation);

        bool canApply = false;
        string? actionKind = null;
        Guid? fromPurposeId = null;
        string? fromPurposeName = null;
        long? suggestedAmount = null;
        string basis;

        if (shortfall > 0)
        {
            basis = $"Kế hoạch hiện đang thiếu {FormatVnd(shortfall)} để bảo đảm các khoản đã phân bổ và tiền mục tiêu. Nguồn chưa phân bổ bằng 0 ₫, không thể đề xuất cấp thêm." +
                    (awaitingReconciliation ? " Lưu ý có ví liên kết đang chờ đối soát nên phần chưa xác nhận không được dùng để phân bổ." : "");
        }
        else if (available > 0)
        {
            var desired = plannedMap.TryGetValue(targetLine.PurposeId, out var planned) && planned > targetLine.AllocatedVnd
                ? planned - targetLine.AllocatedVnd
                : 200_000L;
            suggestedAmount = Math.Min(Math.Max(desired, 1L), available);
            canApply = suggestedAmount > 0;
            actionKind = "allocate";
            basis = $"Tiền chưa phân bổ khả dụng là {FormatVnd(available)}. {targetLine.Name} đang được cấp {FormatVnd(targetLine.AllocatedVnd)}, đã chi {FormatVnd(targetLine.SpentVnd)}, còn {FormatVnd(targetLine.RemainingVnd)}." +
                    (targetLine.AllocatedVnd == 0 ? " Mục đích này chưa được cấp hạn mức (không tính tỷ lệ sử dụng)." : "");
        }
        else
        {
            var donor = lines
                .Where(l => l.PurposeId != targetLine.PurposeId && l.RemainingVnd > 0)
                .OrderByDescending(l => l.Priority ?? int.MaxValue)
                .ThenByDescending(l => l.RemainingVnd)
                .FirstOrDefault();

            if (donor is not null)
            {
                suggestedAmount = Math.Min(200_000L, donor.RemainingVnd);
                canApply = suggestedAmount > 0;
                actionKind = "transfer";
                fromPurposeId = donor.PurposeId;
                fromPurposeName = donor.Name;
                basis = $"Tiền chưa phân bổ bằng 0 ₫. Có thể cân nhắc điều chuyển tối đa {FormatVnd(donor.RemainingVnd)} từ phần chưa chi của {donor.Name} sang {targetLine.Name} (không chạm tiền đã chi hoặc tiền mục tiêu).";
            }
            else
            {
                basis = "Tiền chưa phân bổ bằng 0 ₫ và các ví mục đích khác không còn phần chưa chi khả dụng để điều chuyển.";
            }
        }

        var payload = new PumiSuggestionPayload(
            overview.OpenPeriod.Id,
            overview.OpenPeriod.StartOn,
            overview.OpenPeriod.EndOnExclusive.AddDays(-1),
            budget.ConfirmedBalanceVnd,
            available,
            shortfall,
            canApply,
            actionKind,
            fromPurposeId,
            fromPurposeName,
            targetLine.PurposeId,
            targetLine.Name,
            suggestedAmount,
            basis,
            lines);

        var message = BuildSuggestionMessage(payload);

        return await PersistInteractionAsync(
            userId,
            requestId,
            PumiInteractionKind.BudgetSuggestion,
            fingerprint,
            text,
            new PumiAssistantResponse("suggestion", message, 0, Suggestion: payload),
            ct);
    }

    private async Task<PumiComparePayload> ComputeComparisonPayloadAsync(
        Guid userId,
        DateOnly firstFrom,
        DateOnly firstTo,
        DateOnly secondFrom,
        DateOnly secondTo,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        IReadOnlyList<WalletSummary> sources,
        IReadOnlyList<PurposeSummary> purposes,
        IReadOnlyList<GoalSummary> goals,
        CancellationToken ct)
    {
        var firstGroups = await ledgerQueries.GetScopedReportAsync(userId, firstFrom, firstTo.AddDays(1), sourceWalletId, purposeWalletId, ct);
        var secondGroups = await ledgerQueries.GetScopedReportAsync(userId, secondFrom, secondTo.AddDays(1), sourceWalletId, purposeWalletId, ct);

        var firstExpenses = firstGroups.Where(g => g.IsExpense).ToArray();
        var secondExpenses = secondGroups.Where(g => g.IsExpense).ToArray();

        var firstTotal = firstExpenses.Sum(g => g.TotalVnd);
        var secondTotal = secondExpenses.Sum(g => g.TotalVnd);
        var diff = secondTotal - firstTotal;
        var baseIsZero = firstTotal == 0;
        decimal? changePercent = baseIsZero ? null : Math.Round((decimal)diff / firstTotal * 100m, 1);

        var purposeNames = purposes.ToDictionary(p => p.Id, p => p.Name);
        var goalNames = goals.ToDictionary(g => g.Id, g => g.Name);

        var map = new Dictionary<string, (string Name, long First, long Second)>(StringComparer.Ordinal);
        foreach (var group in firstExpenses)
        {
            var (key, name) = ResolveGroupLabel(group, purposeNames, goalNames);
            var existing = map.TryGetValue(key, out var found) ? found : (Name: name, First: 0L, Second: 0L);
            map[key] = (name, existing.First + group.TotalVnd, existing.Second);
        }

        foreach (var group in secondExpenses)
        {
            var (key, name) = ResolveGroupLabel(group, purposeNames, goalNames);
            var existing = map.TryGetValue(key, out var found) ? found : (Name: name, First: 0L, Second: 0L);
            map[key] = (name, existing.First, existing.Second + group.TotalVnd);
        }

        var contributions = map
            .Select(kvp => new PumiContributionFact(kvp.Key, kvp.Value.Name, kvp.Value.First, kvp.Value.Second, kvp.Value.Second - kvp.Value.First))
            .OrderByDescending(c => Math.Abs(c.DeltaVnd))
            .ThenBy(c => c.Name, StringComparer.Ordinal)
            .ToArray();

        var unclassified = firstExpenses.Concat(secondExpenses)
            .Where(g => !g.PurposeWalletId.HasValue && !g.GoalId.HasValue)
            .Sum(g => g.TotalVnd);
        var goalExpense = firstExpenses.Concat(secondExpenses)
            .Where(g => g.GoalId.HasValue)
            .Sum(g => g.TotalVnd);

        var incompleteWallets = sources
            .Where(w => w.DeletedAt is null && (!sourceWalletId.HasValue || w.Id == sourceWalletId.Value) && w.AwaitingReconciliation)
            .ToArray();
        var hasIncomplete = incompleteWallets.Length > 0;
        var incompleteReason = hasIncomplete
            ? $"Ví {string.Join(", ", incompleteWallets.Select(w => w.Name))} đang chờ đối soát nên số liệu chi tiêu có thể chưa đầy đủ."
            : null;

        var scopeParts = new List<string>();
        if (sourceWalletId.HasValue)
        {
            scopeParts.Add($"Ví nguồn {sources.First(s => s.Id == sourceWalletId.Value).Name}");
        }
        if (purposeWalletId.HasValue)
        {
            scopeParts.Add($"Mục đích {purposes.First(p => p.Id == purposeWalletId.Value).Name}");
        }
        var scopeLabel = scopeParts.Count > 0 ? string.Join(" · ", scopeParts) : "Tất cả ví";

        return new PumiComparePayload(
            firstFrom,
            firstTo,
            secondFrom,
            secondTo,
            scopeLabel,
            sourceWalletId,
            purposeWalletId,
            firstTotal,
            secondTotal,
            diff,
            changePercent,
            baseIsZero,
            unclassified,
            goalExpense,
            hasIncomplete,
            incompleteReason,
            contributions);
    }

    private static string BuildComparisonMessage(PumiComparePayload payload)
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture,
            $"So sánh trên cùng phạm vi ({payload.ScopeLabel}, đã loại chuyển nội bộ): Kỳ đầu ({payload.FirstFrom:dd/MM/yyyy}–{payload.FirstTo:dd/MM/yyyy}) chi {FormatVnd(payload.FirstExpenseVnd)}; kỳ sau ({payload.SecondFrom:dd/MM/yyyy}–{payload.SecondTo:dd/MM/yyyy}) chi {FormatVnd(payload.SecondExpenseVnd)}; chênh lệch {(payload.DifferenceVnd > 0 ? "+" : "")}{FormatVnd(payload.DifferenceVnd)}. ");
        sb.Append(payload.BaseIsZero
            ? "Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền, không tính tỷ lệ phần trăm. "
            : $"Biến động {payload.ChangePercent:0.0}%. ");

        if (payload.Contributions.Count > 0)
        {
            var top = string.Join("; ", payload.Contributions.Take(3).Select(c => $"{c.Name}: {(c.DeltaVnd > 0 ? "+" : "")}{FormatVnd(c.DeltaVnd)}"));
            sb.Append($"Các khoản đóng góp chính: {top}. ");
        }

        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append($"Lưu ý gồm chi chưa phân loại ({FormatVnd(payload.UnclassifiedExpenseVnd)}) và chi bằng tiền mục tiêu ({FormatVnd(payload.GoalExpenseVnd)}). ");
        }

        if (payload.HasIncompleteData && payload.IncompleteReason is not null)
        {
            sb.Append(payload.IncompleteReason);
        }

        return sb.ToString().Trim();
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

            var savedCandidates = DeserializeCandidates(existingDraft.CandidatesJson);
            var savedSourceUnavailable = false;
            var effectiveSourceId = existingDraft.SourceWalletId;
            if (effectiveSourceId is Guid persistedSourceId &&
                !manualSources.Any(w => w.Id == persistedSourceId))
            {
                effectiveSourceId = null;
                savedSourceUnavailable = true;
            }

            IReadOnlyList<PumiNamedOption>? candidateSources = null;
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
                    var matchedSources = MatchSources(manualSources, existingDraft.Text);
                    var sourceList = matchedSources.Count > 1 ? matchedSources : [.. manualSources];
                    if (sourceList.Count > 1 || (sourceList.Count == 0 && manualSources.Length > 0))
                    {
                        candidateSources = sourceList
                            .Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd))
                            .ToArray();
                    }
                }
            }

            IReadOnlyList<PumiNamedOption>? candidatePurposes = null;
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
                    var matchedPurposes = MatchPurposes(activePurposes, existingDraft.Text);
                    if (matchedPurposes.Count > 1)
                    {
                        candidatePurposes = matchedPurposes
                            .Select(p => new PumiNamedOption(p.Id, p.Name, "purpose"))
                            .ToArray();
                    }
                }
            }

            IReadOnlyList<PumiNamedOption>? candidateGoals = null;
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
                    var matchedGoals = MatchGoals(activeGoals, existingDraft.Text);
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
            return new PumiAssistantResponse("draft", BuildDraftMessage(summary, candidateSources, savedSourceUnavailable), usage, Draft: summary);
        }

        var existingInteraction = await interactionStore.FindByRequestAsync(userId, requestId, ct);
        if (existingInteraction is not null)
        {
            if (existingInteraction.RequestFingerprint != fingerprint)
            {
                throw new DraftRuleException("Mã yêu cầu đã được dùng với nội dung khác.");
            }

            var stored = JsonSerializer.Deserialize<PumiAssistantResponse>(existingInteraction.ResponseJson, JsonOptions)
                ?? throw new DraftRuleException("Không đọc được kết quả tương tác đã lưu.");
            var usage = await drafts.CountTodayAsync(userId, ct);
            return NormalizeResponseFromTypedPayload(stored) with { UsageToday = usage };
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
            var json = JsonSerializer.Serialize(response, JsonOptions);
            var interaction = PumiInteraction.Create(
                userId, requestId, kind, fingerprint, promptText, json, today, clock.GetUtcNow());
            await interactionStore.AddAsync(interaction, token);
            await interactionStore.SaveChangesAsync(token);

            var usage = await drafts.CountTodayAsync(userId, token);
            return response with { UsageToday = usage };
        }, ct: ct);

        return saved;
    }

    private async Task<PumiAiIntentResult> InterpretLocallyAsync(
        string text,
        DateOnly today,
        WalletSummary[] sources,
        PurposeSummary[] purposes,
        GoalSummary[] goals,
        CancellationToken ct)
    {
        var lower = Normalize(text);

        if (BudgetIntentPattern().IsMatch(lower))
        {
            var purposeHint = purposes.FirstOrDefault(p => lower.Contains(Normalize(p.Name), StringComparison.Ordinal))?.Name
                ?? ExtractRequestedBudgetTarget(lower);
            var ranges = TransactionTextParser.ExtractDateRanges(text, today);
            return new PumiAiIntentResult(
                "budget",
                PurposeOrGoalHint: purposeHint,
                FirstFrom: ranges.Count >= 1 ? ranges[0].From : null,
                FirstTo: ranges.Count >= 1 ? ranges[0].To : null);
        }

        if (CompareIntentPattern().IsMatch(lower))
        {
            var ranges = TransactionTextParser.ExtractDateRanges(text, today);
            var (sourceHint, purposeHint) = ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult(
                "compare",
                SourceWalletHint: sourceHint,
                PurposeOrGoalHint: purposeHint,
                FirstFrom: ranges.Count >= 2 ? ranges[0].From : null,
                FirstTo: ranges.Count >= 2 ? ranges[0].To : null,
                SecondFrom: ranges.Count >= 2 ? ranges[1].From : null,
                SecondTo: ranges.Count >= 2 ? ranges[1].To : null);
        }

        if (CashflowIntentPattern().IsMatch(lower))
        {
            var ranges = TransactionTextParser.ExtractDateRanges(text, today);
            var (sourceHint, purposeHint) = ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult(
                "cashflow",
                SourceWalletHint: sourceHint,
                PurposeOrGoalHint: purposeHint,
                FirstFrom: ranges.Count >= 1 ? ranges[0].From : null,
                FirstTo: ranges.Count >= 1 ? ranges[0].To : null);
        }

        if (BalanceIntentPattern().IsMatch(lower))
        {
            var (sourceHint, purposeHint) = ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult("balance", SourceWalletHint: sourceHint, PurposeOrGoalHint: purposeHint);
        }

        var (recognizedAmount, recognizedExpense) = await textRecognizer.RecognizeAsync(text, ct);
        var details = TransactionTextParser.ParseDetails(text, today);
        var effectiveAmount = recognizedAmount ?? details.AmountVnd;
        var effectiveExpense = recognizedExpense ?? details.IsExpense;

        if (effectiveAmount.HasValue || effectiveExpense.HasValue)
        {
            var sourceHint = MatchWalletHintToken(lower, sources);
            var targetHint = MatchTargetHintToken(lower, purposes, goals);
            return new PumiAiIntentResult(
                "transaction",
                AmountVnd: effectiveAmount,
                IsExpense: effectiveExpense,
                OccurredDate: details.OccurredDate,
                Note: details.Note,
                SourceWalletHint: sourceHint,
                PurposeOrGoalHint: targetHint);
        }

        return new PumiAiIntentResult(
            "clarify",
            ClarifyReason: "Câu này chưa đủ thông tin hoặc nằm ngoài phạm vi ví và thu chi. Bạn có thể ghi giao dịch kèm số tiền, hỏi số dư ví, thống kê thu chi, so sánh hai kỳ hoặc gợi ý ngân sách.");
    }

    private static string? MatchWalletHintToken(string lower, WalletSummary[] sources)
    {
        var exact = sources.Where(s => lower.Contains(Normalize(s.Name), StringComparison.Ordinal)).ToArray();
        if (exact.Length > 0)
        {
            return exact.Length == 1 ? exact[0].Name : lower;
        }

        if (lower.Contains("tiền mặt", StringComparison.Ordinal)) return "tiền mặt";
        if (lower.Contains("ngân hàng", StringComparison.Ordinal)) return "ngân hàng";
        if (lower.Contains("ví điện tử", StringComparison.Ordinal)) return "ví điện tử";
        return null;
    }

    private static string? MatchTargetHintToken(string lower, PurposeSummary[] purposes, GoalSummary[] goals)
    {
        var purpose = purposes.FirstOrDefault(p => lower.Contains(Normalize(p.Name), StringComparison.Ordinal));
        if (purpose is not null) return purpose.Name;
        var goal = goals.FirstOrDefault(g => lower.Contains(Normalize(g.Name), StringComparison.Ordinal));
        if (goal is not null) return goal.Name;
        if (MealAliasPattern().IsMatch(lower)) return "ăn uống";
        return null;
    }

    private static List<WalletSummary> MatchSources(IReadOnlyList<WalletSummary> wallets, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        var byName = wallets.Where(w =>
            lower.Contains(Normalize(w.Name), StringComparison.Ordinal) ||
            Normalize(w.Name).Contains(lower, StringComparison.Ordinal)).ToList();
        if (byName.Count > 0) return byName;

        if (lower.Contains("tiền mặt", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (lower.Contains("ngân hàng", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (lower.Contains("ví điện tử", StringComparison.Ordinal))
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return [];
    }

    private static List<WalletSummary> MatchSourcesByHint(IReadOnlyList<WalletSummary> wallets, string? explicitHint)
    {
        if (string.IsNullOrWhiteSpace(explicitHint)) return [];
        var lower = Normalize(explicitHint);
        var exact = wallets.Where(w => Normalize(w.Name) == lower).ToList();
        if (exact.Count > 0) return exact;

        if (lower is "tiền mặt" or "ví tiền mặt")
            return wallets.Where(w => w.SourceType == "cash").ToList();
        if (lower is "ngân hàng" or "ví ngân hàng" or "thẻ ngân hàng")
            return wallets.Where(w => w.SourceType == "bank").ToList();
        if (lower is "ví điện tử" or "tiền điện tử")
            return wallets.Where(w => w.SourceType == "ewallet").ToList();

        return wallets.Where(w => ContainsWholePhrase(Normalize(w.Name), lower)).ToList();
    }

    private static List<PurposeSummary> MatchPurposes(IReadOnlyList<PurposeSummary> purposes, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        var matched = purposes.Where(p =>
            lower.Contains(Normalize(p.Name), StringComparison.Ordinal) ||
            Normalize(p.Name).Contains(lower, StringComparison.Ordinal)).ToList();
        if (matched.Count > 0) return matched;

        if (MealAliasPattern().IsMatch(lower))
        {
            return purposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();
        }

        return [];
    }

    private static List<PurposeSummary> MatchPurposesByHint(IReadOnlyList<PurposeSummary> purposes, string? explicitHint)
    {
        if (string.IsNullOrWhiteSpace(explicitHint)) return [];
        var lower = Normalize(explicitHint);
        var exact = purposes.Where(p => Normalize(p.Name) == lower).ToList();
        if (exact.Count > 0) return exact;

        if (lower is "ăn uống" or "ăn trưa" or "ăn sáng" or "ăn tối")
            return purposes.Where(p => Normalize(p.Name) == "ăn uống").ToList();

        return purposes.Where(p => ContainsWholePhrase(Normalize(p.Name), lower)).ToList();
    }

    private static bool ContainsWholePhrase(string fullNormalizedName, string normalizedHint)
    {
        if (string.IsNullOrWhiteSpace(normalizedHint) || normalizedHint.Length > fullNormalizedName.Length)
        {
            return false;
        }

        return Regex.IsMatch(
            fullNormalizedName,
            $@"(?<!\p{{L}}){Regex.Escape(normalizedHint)}(?!\p{{L}})",
            RegexOptions.CultureInvariant);
    }

    private static List<GoalSummary> MatchGoals(IReadOnlyList<GoalSummary> goals, string? hint)
    {
        if (string.IsNullOrWhiteSpace(hint)) return [];
        var lower = Normalize(hint);
        return goals.Where(g =>
            lower.Contains(Normalize(g.Name), StringComparison.Ordinal) ||
            Normalize(g.Name).Contains(lower, StringComparison.Ordinal)).ToList();
    }

    private static (string Key, string Name) ResolveGroupLabel(
        SpendingGroup group,
        IReadOnlyDictionary<Guid, string> purposeNames,
        IReadOnlyDictionary<Guid, string> goalNames)
    {
        if (group.GoalId is Guid goalId)
        {
            var label = goalNames.TryGetValue(goalId, out var gName) ? $"Mục tiêu · {gName}" : "Mục tiêu tiết kiệm";
            return ($"goal:{goalId}", label);
        }

        if (group.PurposeWalletId is Guid purposeId)
        {
            var label = purposeNames.TryGetValue(purposeId, out var pName) ? pName : "Ví mục đích";
            return ($"purpose:{purposeId}", label);
        }

        return ("unclassified", "Chi chưa phân loại");
    }

    private static PumiAssistantResponse BuildClarifyResponse(
        string reason,
        IReadOnlyList<string> missingFields,
        IReadOnlyList<PumiNamedOption> wallets,
        IReadOnlyList<PumiNamedOption> purposes,
        IReadOnlyList<PumiNamedOption> goals) =>
        new(
            "clarify",
            reason,
            0,
            Clarify: new PumiClarifyPayload(reason, missingFields, wallets, purposes, goals));

    private static string BuildDraftMessage(
        DraftSummary draft,
        IReadOnlyList<PumiNamedOption>? candidateSources,
        bool savedSourceUnavailable = false)
    {
        if (savedSourceUnavailable)
        {
            return "Các lựa chọn ví nguồn trước đó không còn khả dụng. Vui lòng chủ động chọn ví nguồn khác và kiểm tra lại thông tin trước khi xác nhận ghi sổ.";
        }

        if (candidateSources is { Count: > 1 })
        {
            return "Có nhiều ví nguồn phù hợp. Hãy chọn ví nguồn và kiểm tra lại thông tin trước khi xác nhận ghi sổ.";
        }

        if (draft.MissingFields is { Count: > 0 })
        {
            return $"Pumi chưa nhận đủ {string.Join(", ", draft.MissingFields)}. Hãy bổ sung và kiểm tra trước khi xác nhận, hoặc hủy nháp.";
        }

        return "Kiểm tra thông tin giao dịch nháp trước khi xác nhận ghi sổ.";
    }

    private static PumiAssistantResponse NormalizeResponseFromTypedPayload(PumiAssistantResponse response) =>
        response.Kind switch
        {
            "answer" when response.Answer is { } answer =>
                response with { Message = BuildAnswerMessageFromPayload(answer) },
            "compare" when response.Compare is { } compare =>
                response with { Message = BuildComparisonMessage(compare) },
            "suggestion" when response.Suggestion is { } suggestion =>
                response with { Message = BuildSuggestionMessage(suggestion) },
            _ => response
        };

    private static string BuildAnswerMessageFromPayload(PumiAnswerPayload payload) =>
        payload.TotalIncomeVnd.HasValue || payload.TotalExpenseVnd.HasValue
            ? BuildCashflowAnswerMessage(payload)
            : BuildBalanceAnswerMessage(payload);

    private static string BuildBalanceAnswerMessage(PumiAnswerPayload payload)
    {
        if (payload.Wallets.Count == 0)
        {
            return payload.UnknownReason ?? "Chưa có dữ liệu ví để hiển thị.";
        }

        var parts = payload.Wallets.Select(w =>
        {
            if (w.WalletKind == "purpose")
            {
                return w.IsUnknown
                    ? $"{w.Name}: {w.StatusNote}"
                    : $"{w.Name} ({w.StatusNote}): thực cấp {FormatVnd(w.AllocatedVnd ?? 0)}, đã chi {FormatVnd(w.SpentVnd ?? 0)}, còn lại {FormatVnd(w.RemainingVnd ?? 0)}.";
            }

            if (w.IsUnknown)
            {
                return $"{w.Name}: chưa xác nhận số dư ({w.StatusNote}).";
            }

            var timeNote = w.AsOf.HasValue ? $" (cập nhật lúc {FormatVietnamTime(w.AsOf.Value)})" : "";
            return $"{w.Name}: {FormatVnd(w.BalanceVnd ?? 0)}{timeNote}.";
        });

        var result = string.Join(" ", parts);
        if (payload.HasUnknownData && payload.UnknownReason is not null && !result.Contains(payload.UnknownReason, StringComparison.Ordinal))
        {
            result = $"{result} {payload.UnknownReason}";
        }

        return result;
    }

    private static string BuildCashflowAnswerMessage(PumiAnswerPayload payload)
    {
        var rangeLabel = $"{payload.StartOn:dd/MM/yyyy}–{payload.EndOnInclusive:dd/MM/yyyy}";
        var hasEntries = (payload.TotalIncomeVnd ?? 0) > 0 ||
                         (payload.TotalExpenseVnd ?? 0) > 0 ||
                         payload.UnclassifiedExpenseVnd > 0 ||
                         payload.GoalExpenseVnd > 0;
        if (!hasEntries && !payload.HasUnknownData)
        {
            return $"{payload.ScopeLabel} ({rangeLabel}): Không phát sinh giao dịch trong phạm vi đã chọn.";
        }

        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture,
            $"{payload.ScopeLabel} ({rangeLabel}): Tổng thu {FormatVnd(payload.TotalIncomeVnd ?? 0)}, tổng chi {FormatVnd(payload.TotalExpenseVnd ?? 0)} (đã loại chuyển nội bộ).");
        if (payload.UnclassifiedExpenseVnd > 0 || payload.GoalExpenseVnd > 0)
        {
            sb.Append(CultureInfo.InvariantCulture,
                $" Trong đó chi chưa phân loại {FormatVnd(payload.UnclassifiedExpenseVnd)}, chi bằng tiền mục tiêu {FormatVnd(payload.GoalExpenseVnd)}.");
        }

        if (payload.HasUnknownData && payload.UnknownReason is not null)
        {
            sb.Append(' ').Append(payload.UnknownReason);
        }

        return sb.ToString();
    }

    private static string BuildSuggestionMessage(PumiSuggestionPayload payload)
    {
        if (!payload.CanApply)
        {
            return payload.Basis;
        }

        var source = payload.FromPurposeId.HasValue
            ? $"từ phần chưa chi của {payload.FromPurposeName}"
            : "từ tiền chưa phân bổ";
        return $"Gợi ý điều chỉnh {FormatVnd(payload.SuggestedAmountVnd ?? 0)} {source} sang {payload.TargetPurposeName}. Căn cứ: {payload.Basis} Mở Phân bổ để kiểm tra và xác nhận.";
    }

    private static void ValidateRange(DateOnly from, DateOnly to, DateOnly today)
    {
        if (from > to || to > today || from < new DateOnly(1900, 1, 1))
        {
            throw new DraftRuleException("Khoảng ngày so sánh không hợp lệ hoặc vượt quá ngày hiện tại.");
        }
    }

    private static string ComputeFingerprint(string raw) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));

    private static string Normalize(string value) =>
        WhitespaceRegex().Replace(value.Trim(), " ").ToLowerInvariant();

    private static string FormatVnd(long value) =>
        string.Format(CultureInfo.GetCultureInfo("vi-VN"), "{0:N0} ₫", value);

    private static string FormatVietnamTime(DateTimeOffset value) =>
        value.ToOffset(BusinessCalendar.Offset).ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);

    [GeneratedRegex(@"(?:gợi\s*ý|đề\s*xuất|điều\s*chỉnh|cân\s*đối)\s+.*ngân\s*sách|ngân\s*sách.*(?:gợi\s*ý|điều\s*chỉnh)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BudgetIntentPattern();

    [GeneratedRegex(@"so\s*sánh|biến\s*động\s+chi", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex CompareIntentPattern();

    [GeneratedRegex(@"tổng\s*(?:thu\s*chi|thu|chi)|thu\s*chi\s*(?:từ|tháng|tuần|hôm)|đã\s*chi\s*bao\s*nhiêu", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex CashflowIntentPattern();

    [GeneratedRegex(@"còn\s*bao\s*nhiêu|số\s*dư|còn\s*lại\s*(?:bao\s*nhiêu|mấy)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BalanceIntentPattern();

    [GeneratedRegex(@"\b(?:ăn|phở|cơm|bún|cà\s*phê|trà\s*sữa|ăn\s*sáng|ăn\s*trưa|ăn\s*tối)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex MealAliasPattern();

    private enum BudgetPeriodQueryStatus
    {
        OpenOrUnspecified,
        Closed,
        NonOpenRange
    }

    private sealed record BudgetPeriodResolution(
        BudgetPeriodQueryStatus Status,
        PeriodSummary? MatchedPeriod = null,
        DateOnly? RangeFrom = null,
        DateOnly? RangeTo = null,
        string? Message = null);

    private static BudgetPeriodResolution ResolveRequestedBudgetPeriod(
        string text,
        string lower,
        DateOnly today,
        PumiAiIntentResult intent,
        IReadOnlyList<PeriodSummary> allPeriods,
        PeriodSummary? openPeriod)
    {
        if (lower.Contains("kỳ trước", StringComparison.Ordinal) ||
            lower.Contains("kì trước", StringComparison.Ordinal) ||
            lower.Contains("tháng trước", StringComparison.Ordinal))
        {
            var closed = allPeriods
                .Where(p => p.EndOnExclusive <= today)
                .OrderByDescending(p => p.EndOnExclusive)
                .FirstOrDefault();
            if (closed is not null)
            {
                return new BudgetPeriodResolution(
                    BudgetPeriodQueryStatus.Closed,
                    closed,
                    closed.StartOn,
                    closed.EndOnExclusive.AddDays(-1),
                    $"Kỳ ngân sách {closed.StartOn:dd/MM/yyyy}–{closed.EndOnExclusive.AddDays(-1):dd/MM/yyyy} đã đóng (chỉ xem lịch sử, không thể phân bổ hoặc điều chuyển). Chỉ kỳ đang mở mới điều chỉnh được qua Phân bổ.");
            }

            return new BudgetPeriodResolution(
                BudgetPeriodQueryStatus.Closed,
                null,
                null,
                null,
                "Kỳ trước đã đóng hoặc chưa có dữ liệu; chỉ kỳ ngân sách đang mở mới điều chỉnh được.");
        }

        DateOnly? reqFrom = null;
        DateOnly? reqTo = null;
        var ranges = TransactionTextParser.ExtractDateRanges(text, today);
        if (ranges.Count > 0)
        {
            reqFrom = ranges[0].From;
            reqTo = ranges[0].To;
        }
        else
        {
            var monthMatch = ExplicitMonthPattern().Match(lower);
            if (monthMatch.Success && int.TryParse(monthMatch.Groups[1].Value, out var month) && month is >= 1 and <= 12)
            {
                var year = monthMatch.Groups[2].Success &&
                           int.TryParse(monthMatch.Groups[2].Value, out var explicitYear) &&
                           explicitYear is >= 1900 and <= 9999
                    ? explicitYear
                    : today.Year;
                reqFrom = new DateOnly(year, month, 1);
                reqTo = reqFrom.Value.AddMonths(1).AddDays(-1);
            }
            else
            {
                reqFrom = intent.FirstFrom;
                reqTo = intent.FirstTo;
            }
        }

        if (!reqFrom.HasValue || !reqTo.HasValue)
        {
            return new BudgetPeriodResolution(BudgetPeriodQueryStatus.OpenOrUnspecified);
        }

        if (openPeriod is not null && reqFrom.Value >= openPeriod.StartOn && reqTo.Value < openPeriod.EndOnExclusive)
        {
            return new BudgetPeriodResolution(BudgetPeriodQueryStatus.OpenOrUnspecified, openPeriod);
        }

        var containedClosed = allPeriods
            .Where(p => p.EndOnExclusive <= today && reqFrom.Value >= p.StartOn && reqTo.Value < p.EndOnExclusive)
            .OrderByDescending(p => p.EndOnExclusive)
            .FirstOrDefault();
        if (containedClosed is not null)
        {
            return new BudgetPeriodResolution(
                BudgetPeriodQueryStatus.Closed,
                containedClosed,
                containedClosed.StartOn,
                containedClosed.EndOnExclusive.AddDays(-1),
                $"Kỳ ngân sách {containedClosed.StartOn:dd/MM/yyyy}–{containedClosed.EndOnExclusive.AddDays(-1):dd/MM/yyyy} đã đóng (chỉ xem lịch sử, không thể phân bổ hoặc điều chuyển).");
        }

        return new BudgetPeriodResolution(
            BudgetPeriodQueryStatus.NonOpenRange,
            null,
            reqFrom,
            reqTo,
            $"Khoảng {reqFrom.Value:dd/MM/yyyy}–{reqTo.Value:dd/MM/yyyy} không nằm trọn trong kỳ ngân sách đang mở nên không thể điều chỉnh phân bổ.");
    }

    private static string[] FilterMentionedNames(string text, IEnumerable<string> candidates)
    {
        var lower = Normalize(text);
        return candidates
            .Where(name => !string.IsNullOrWhiteSpace(name) && lower.Contains(Normalize(name), StringComparison.Ordinal))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
    }

    private async Task<ScopedFilterResolution> ResolveScopedFiltersOrClarifyAsync(
        Guid userId,
        Guid requestId,
        string text,
        string fingerprint,
        string? intentSourceHint,
        string? intentPurposeHint,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        string clarifyContext,
        CancellationToken ct)
    {
        var lower = Normalize(text);
        var allSourcesRequested = AllWalletsPhrasePattern().IsMatch(lower);
        var allPurposesRequested = AllPurposesPhrasePattern().IsMatch(lower);

        var explicitSourceHint = allSourcesRequested
            ? null
            : ResolveExplicitHint(ExtractRequestedWalletName(lower), intentSourceHint);
        var explicitPurposeHint = allPurposesRequested
            ? null
            : ResolveExplicitHint(ExtractRequestedPurposeName(lower), intentPurposeHint);

        var hasExplicitSource = !string.IsNullOrWhiteSpace(explicitSourceHint);
        var hasExplicitPurpose = !string.IsNullOrWhiteSpace(explicitPurposeHint);

        var matchedSources = hasExplicitSource
            ? MatchSourcesByHint(activeSources, explicitSourceHint)
            : allSourcesRequested
                ? []
                : MatchSources(activeSources, text);

        var matchedPurposes = hasExplicitPurpose
            ? MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : allPurposesRequested
                ? []
                : MatchPurposes(activePurposes, text);

        if (hasExplicitSource &&
            matchedSources.Count == 0 &&
            !hasExplicitPurpose &&
            matchedPurposes.Count == 0 &&
            !ExplicitSourceKeywordPattern().IsMatch(lower))
        {
            var fallbackPurposes = MatchPurposesByHint(activePurposes, explicitSourceHint);
            if (fallbackPurposes.Count > 0)
            {
                matchedPurposes = fallbackPurposes;
                explicitSourceHint = null;
                hasExplicitSource = false;
            }
        }

        if (matchedSources.Count > 1 || matchedPurposes.Count > 1)
        {
            var ambiguous = await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    $"Có nhiều ví phù hợp phạm vi {clarifyContext}. Vui lòng chọn ví cụ thể.",
                    ["phạm vi ví"],
                    matchedSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []),
                ct);
            return new ScopedFilterResolution(null, null, ambiguous);
        }

        var sourceMissing = hasExplicitSource && matchedSources.Count == 0;
        var purposeMissing = hasExplicitPurpose && matchedPurposes.Count == 0;
        if (sourceMissing || purposeMissing)
        {
            var missingParts = new List<string>();
            if (sourceMissing) missingParts.Add($"ví nguồn \"{explicitSourceHint}\"");
            if (purposeMissing) missingParts.Add($"mục đích \"{explicitPurposeHint}\"");
            var missingFields = new List<string>();
            if (sourceMissing) missingFields.Add("ví nguồn");
            if (purposeMissing) missingFields.Add("ví mục đích");

            var notFound = await PersistInteractionAsync(
                userId,
                requestId,
                PumiInteractionKind.Clarify,
                fingerprint,
                text,
                BuildClarifyResponse(
                    $"Không tìm thấy {string.Join(" và ", missingParts)} trong các ví đang hoạt động để {clarifyContext}. Vui lòng chọn ví bên dưới hoặc hỏi phạm vi tất cả ví.",
                    missingFields,
                    activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []),
                ct);
            return new ScopedFilterResolution(null, null, notFound);
        }

        return new ScopedFilterResolution(
            matchedSources.Count == 1 ? matchedSources[0] : null,
            matchedPurposes.Count == 1 ? matchedPurposes[0] : null,
            null);
    }

    private static string? ResolveExplicitHint(string? extractedFromText, string? geminiHint) =>
        !string.IsNullOrWhiteSpace(extractedFromText) ? extractedFromText : geminiHint;

    private static (string? SourceHint, string? PurposeHint) ExtractLocalScopedHints(
        string lower,
        WalletSummary[] sources,
        PurposeSummary[] purposes)
    {
        var allSourcesRequested = AllWalletsPhrasePattern().IsMatch(lower);
        var allPurposesRequested = AllPurposesPhrasePattern().IsMatch(lower);

        var extractedWallet = allSourcesRequested ? null : ExtractRequestedWalletName(lower);
        var extractedPurpose = allPurposesRequested ? null : ExtractRequestedPurposeName(lower);

        var sourceHint = extractedWallet
            ?? (allSourcesRequested
                ? null
                : sources.FirstOrDefault(s => lower.Contains(Normalize(s.Name), StringComparison.Ordinal))?.Name);
        var purposeHint = extractedPurpose
            ?? (allPurposesRequested
                ? null
                : purposes.FirstOrDefault(p => lower.Contains(Normalize(p.Name), StringComparison.Ordinal))?.Name);

        if (extractedWallet is not null &&
            sourceHint == extractedWallet &&
            extractedPurpose is null &&
            !ExplicitSourceKeywordPattern().IsMatch(lower) &&
            !sources.Any(s => Normalize(s.Name) == Normalize(extractedWallet)) &&
            purposes.Any(p => MatchesHintText(p.Name, extractedWallet)))
        {
            sourceHint = null;
        }

        return (sourceHint, purposeHint);
    }

    private static bool MatchesHintText(string entityName, string hint)
    {
        var normEntity = Normalize(entityName);
        var normHint = Normalize(hint);
        return normHint.Contains(normEntity, StringComparison.Ordinal) ||
               normEntity.Contains(normHint, StringComparison.Ordinal);
    }

    private static DraftCandidatesSnapshot? DeserializeCandidates(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonSerializer.Deserialize<DraftCandidatesSnapshot>(json, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? ExtractRequestedWalletName(string lower)
    {
        if (AllWalletsPhrasePattern().IsMatch(lower))
        {
            return null;
        }

        var match = SpecificWalletQueryPattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    private static string? ExtractRequestedPurposeName(string lower)
    {
        if (AllPurposesPhrasePattern().IsMatch(lower))
        {
            return null;
        }

        var match = SpecificPurposeQueryPattern().Match(lower);
        if (!match.Success)
        {
            return null;
        }

        var candidate = match.Groups[1].Value.Trim(' ', ',', '.', '?', ':');
        return string.IsNullOrWhiteSpace(candidate) || GenericWalletNounPattern().IsMatch(candidate)
            ? null
            : candidate;
    }

    private sealed record ScopedFilterResolution(
        WalletSummary? Source,
        PurposeSummary? Purpose,
        PumiAssistantResponse? Clarify);

    private sealed record DraftCandidatesSnapshot(
        IReadOnlyList<Guid>? SourceWalletIds,
        IReadOnlyList<Guid>? PurposeWalletIds,
        IReadOnlyList<Guid>? GoalIds,
        IReadOnlyList<string>? MissingFields);

    [GeneratedRegex(@"(?:tất\s*cả|các|toàn\s*bộ|mọi|từng)\s+(?:ví\s+)?(?:mục\s*đích|hạng\s*mục)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AllPurposesPhrasePattern();

    [GeneratedRegex(@"(?:từ\s+)?ví\s+nguồn", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ExplicitSourceKeywordPattern();

    private static string? ExtractRequestedBudgetTarget(string lower)
    {
        var cleaned = BudgetPrefixStripPattern().Replace(lower, " ");
        cleaned = ExplicitMonthPattern().Replace(cleaned, " ");
        cleaned = BudgetPeriodWordsStripPattern().Replace(cleaned, " ");
        cleaned = WhitespaceRegex().Replace(cleaned, " ").Trim(' ', ',', '.', '?', ':');
        if (string.IsNullOrWhiteSpace(cleaned) || GenericBudgetTargetPattern().IsMatch(cleaned))
        {
            return null;
        }

        return cleaned;
    }

    [GeneratedRegex(@"(?:tất\s*cả|các|toàn\s*bộ|mọi|từng)\s+ví|ví\s+nào|toàn\s+bộ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AllWalletsPhrasePattern();

    [GeneratedRegex(@"(?:từ\s+ví\s+nguồn|ví\s+nguồn|từ\s+ví|theo\s+ví|ví)\s+(?!còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|là\s*bao\s*nhiêu|bao\s*nhiêu)(.+?)\s*(?=cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s+mục|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|hiện\s*tại|hôm\s*nay|năm\s*này|là\s*bao\s*nhiêu|bao\s*nhiêu|trong\s+(?:kỳ|tháng|tuần|năm|khoảng|\d)|giữa\s|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/]|$|\?)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SpecificWalletQueryPattern();

    [GeneratedRegex(@"(?:cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s+mục)\s+(?!còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|như\s*thế\s*nào|là\s*bao\s*nhiêu|bao\s*nhiêu)(.+?)\s*(?=từ\s+ví|ví\s+nguồn|theo\s+ví|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|hiện\s*tại|hôm\s*nay|năm\s*này|là\s*bao\s*nhiêu|bao\s*nhiêu|trong\s+(?:kỳ|tháng|tuần|năm|khoảng|\d)|giữa\s|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/]|$|\?)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SpecificPurposeQueryPattern();

    [GeneratedRegex(@"^(?:nào|của\s*(?:tôi|mình|em)|hiện\s*tại|nguồn|mục\s*đích|này|đó)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex GenericWalletNounPattern();

    [GeneratedRegex(@"tháng\s+(\d{1,2})(?:\s*(?:/|-|năm\s*)\s*(\d{4}))?", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ExplicitMonthPattern();

    [GeneratedRegex(@"(?:gợi\s*ý|đề\s*xuất|điều\s*chỉnh|cân\s*đối|ngân\s*sách|phân\s*bổ|cho|vào|ví\s+mục\s+đích|mục\s+đích)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BudgetPrefixStripPattern();

    [GeneratedRegex(@"(?:kỳ\s*trước|kì\s*trước|kỳ\s*này|kì\s*này|tháng\s*trước|tháng\s*này|(?:từ|đến|tới)\s*\d{1,2}\s*[–\-/]\s*\d{1,2}(?:[/\-]\d{2,4})?|\d{1,2}\s*[–\-/]\s*\d{1,2}(?:[/\-]\d{2,4})?|(?:từ|đến|tới)(?=\s|$))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BudgetPeriodWordsStripPattern();

    [GeneratedRegex(@"^(?:nào|tổng\s*quan|chung|tất\s*cả|các\s*ví|toàn\s*bộ)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex GenericBudgetTargetPattern();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant)]
    private static partial Regex WhitespaceRegex();
}
