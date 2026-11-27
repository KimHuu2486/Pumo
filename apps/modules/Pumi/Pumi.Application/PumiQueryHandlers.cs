// Purpose: Execute authoritative balance, cashflow and two-period spending comparison queries for Pumi.
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

internal sealed class PumiQueryHandlers(
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries,
    TimeProvider clock)
{
    internal async Task<(PumiInteractionKind Kind, PumiAssistantResponse Response)> HandleBalanceAsync(
        Guid userId,
        string text,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        GoalSummary[] activeGoals,
        CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var lower = PumiEntityResolver.Normalize(text);
        var allSourcesRequested = PumiEntityResolver.IsAllWalletsPhrase(lower);
        var allPurposesRequested = PumiEntityResolver.IsAllPurposesPhrase(lower);

        var explicitSourceHint = allSourcesRequested
            ? null
            : PumiEntityResolver.ResolveExplicitHint(PumiEntityResolver.ExtractRequestedWalletName(lower), intent.SourceWalletHint);
        var explicitPurposeHint = allPurposesRequested
            ? null
            : PumiEntityResolver.ResolveExplicitHint(PumiEntityResolver.ExtractRequestedPurposeName(lower), intent.PurposeOrGoalHint);

        var hasExplicitSource = !string.IsNullOrWhiteSpace(explicitSourceHint);
        var hasExplicitPurpose = !string.IsNullOrWhiteSpace(explicitPurposeHint);

        var matchedSources = hasExplicitSource
            ? PumiEntityResolver.MatchSourcesByHint(activeSources, explicitSourceHint)
            : allSourcesRequested || allPurposesRequested
                ? []
                : PumiEntityResolver.MatchSources(activeSources, text);

        var matchedPurposes = hasExplicitPurpose
            ? PumiEntityResolver.MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : allSourcesRequested || allPurposesRequested
                ? []
                : PumiEntityResolver.MatchPurposes(activePurposes, text);

        if (hasExplicitSource &&
            matchedSources.Count == 0 &&
            !hasExplicitPurpose &&
            matchedPurposes.Count == 0 &&
            !PumiEntityResolver.HasExplicitSourceKeyword(lower))
        {
            var fallbackPurposes = PumiEntityResolver.MatchPurposesByHint(activePurposes, explicitSourceHint);
            if (fallbackPurposes.Count > 0)
            {
                matchedPurposes = fallbackPurposes;
                explicitSourceHint = null;
                hasExplicitSource = false;
            }
        }

        if (matchedSources.Count > 1 || matchedPurposes.Count > 1 || (matchedSources.Count == 1 && matchedPurposes.Count == 1))
        {
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Có nhiều ví phù hợp với câu hỏi. Vui lòng chọn chính xác ví nguồn hoặc ví mục đích cần tra cứu.",
                    ["ví cần tra cứu"],
                    matchedSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    []));
        }

        if ((hasExplicitSource && matchedSources.Count == 0) || (hasExplicitPurpose && matchedPurposes.Count == 0))
        {
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Không tìm thấy ví phù hợp trong tài khoản của bạn. Hãy chọn một ví bên dưới.",
                    ["ví cần tra cứu"],
                    activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()));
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
                uncertain ? $"Chờ đối soát{(wallet.BalanceConfirmedAt.HasValue ? $"; số dư xác nhận gần nhất {PumiMessageFormatter.FormatVnd(wallet.BalanceVnd)} lúc {PumiMessageFormatter.FormatVietnamTime(wallet.BalanceConfirmedAt.Value)}" : "")}" : null));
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
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Không tìm thấy ví phù hợp trong tài khoản của bạn. Hãy chọn một ví bên dưới.",
                    ["ví cần tra cứu"],
                    activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                    activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                    activeGoals.Select(g => new PumiNamedOption(g.Id, g.Name, "goal", g.SavedVnd)).ToArray()));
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

        var message = PumiMessageFormatter.BuildBalanceAnswerMessage(payload);
        return (PumiInteractionKind.BalanceQuery, new PumiAssistantResponse("answer", message, 0, Answer: payload));
    }

    internal async Task<(PumiInteractionKind Kind, PumiAssistantResponse Response)> HandleCashflowAsync(
        Guid userId,
        string text,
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
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Khoảng thời gian thống kê không hợp lệ hoặc vượt quá ngày hiện tại. Vui lòng chọn lại khoảng ngày.",
                    ["khoảng thời gian"],
                    [], [], []));
        }

        var scoped = ResolveScopedFilters(
            text,
            intent.SourceWalletHint,
            intent.PurposeOrGoalHint,
            activeSources,
            activePurposes,
            "thống kê");
        if (scoped.Clarify is not null)
        {
            return (PumiInteractionKind.Clarify, scoped.Clarify);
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

        var message = PumiMessageFormatter.BuildCashflowAnswerMessage(payload);
        return (PumiInteractionKind.CashflowQuery, new PumiAssistantResponse("answer", message, 0, Answer: payload));
    }

    internal async Task<(PumiInteractionKind Kind, PumiAssistantResponse Response)> HandleCompareAsync(
        Guid userId,
        string text,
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
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Vui lòng nêu rõ hai khoảng thời gian hợp lệ (không vượt quá ngày hiện tại) để Pumi so sánh chi tiêu.",
                    ["hai khoảng thời gian so sánh"],
                    [], [], []));
        }

        var scoped = ResolveScopedFilters(
            text,
            intent.SourceWalletHint,
            intent.PurposeOrGoalHint,
            activeSources,
            activePurposes,
            "so sánh");
        if (scoped.Clarify is not null)
        {
            return (PumiInteractionKind.Clarify, scoped.Clarify);
        }

        var sourceId = scoped.Source?.Id;
        var purposeId = scoped.Purpose?.Id;
        var goals = await planningQueries.ListGoalsAsync(userId, ct);

        var payload = await ComputeComparisonPayloadAsync(
            userId, firstFrom.Value, firstTo.Value, secondFrom.Value, secondTo.Value, sourceId, purposeId, activeSources, activePurposes, goals, ct);
        var message = PumiMessageFormatter.BuildComparisonMessage(payload);
        return (PumiInteractionKind.Comparison, new PumiAssistantResponse("compare", message, 0, Compare: payload));
    }

    internal async Task<PumiComparePayload> ComputeComparisonPayloadAsync(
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
            var (key, name) = PumiEntityResolver.ResolveGroupLabel(group, purposeNames, goalNames);
            var existing = map.TryGetValue(key, out var found) ? found : (Name: name, First: 0L, Second: 0L);
            map[key] = (name, existing.First + group.TotalVnd, existing.Second);
        }

        foreach (var group in secondExpenses)
        {
            var (key, name) = PumiEntityResolver.ResolveGroupLabel(group, purposeNames, goalNames);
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

    private static ScopedFilterResolution ResolveScopedFilters(
        string text,
        string? intentSourceHint,
        string? intentPurposeHint,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        string clarifyContext)
    {
        var lower = PumiEntityResolver.Normalize(text);
        var allSourcesRequested = PumiEntityResolver.IsAllWalletsPhrase(lower);
        var allPurposesRequested = PumiEntityResolver.IsAllPurposesPhrase(lower);

        var explicitSourceHint = allSourcesRequested
            ? null
            : PumiEntityResolver.ResolveExplicitHint(PumiEntityResolver.ExtractRequestedWalletName(lower), intentSourceHint);
        var explicitPurposeHint = allPurposesRequested
            ? null
            : PumiEntityResolver.ResolveExplicitHint(PumiEntityResolver.ExtractRequestedPurposeName(lower), intentPurposeHint);

        var hasExplicitSource = !string.IsNullOrWhiteSpace(explicitSourceHint);
        var hasExplicitPurpose = !string.IsNullOrWhiteSpace(explicitPurposeHint);

        var matchedSources = hasExplicitSource
            ? PumiEntityResolver.MatchSourcesByHint(activeSources, explicitSourceHint)
            : allSourcesRequested
                ? []
                : PumiEntityResolver.MatchSources(activeSources, text);

        var matchedPurposes = hasExplicitPurpose
            ? PumiEntityResolver.MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : allPurposesRequested
                ? []
                : PumiEntityResolver.MatchPurposes(activePurposes, text);

        if (hasExplicitSource &&
            matchedSources.Count == 0 &&
            !hasExplicitPurpose &&
            matchedPurposes.Count == 0 &&
            !PumiEntityResolver.HasExplicitSourceKeyword(lower))
        {
            var fallbackPurposes = PumiEntityResolver.MatchPurposesByHint(activePurposes, explicitSourceHint);
            if (fallbackPurposes.Count > 0)
            {
                matchedPurposes = fallbackPurposes;
                explicitSourceHint = null;
                hasExplicitSource = false;
            }
        }

        if (matchedSources.Count > 1 || matchedPurposes.Count > 1)
        {
            var ambiguous = PumiMessageFormatter.BuildClarifyResponse(
                $"Có nhiều ví phù hợp phạm vi {clarifyContext}. Vui lòng chọn ví cụ thể.",
                ["phạm vi ví"],
                matchedSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                matchedPurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                []);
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

            var notFound = PumiMessageFormatter.BuildClarifyResponse(
                $"Không tìm thấy {string.Join(" và ", missingParts)} trong các ví đang hoạt động để {clarifyContext}. Vui lòng chọn ví bên dưới hoặc hỏi phạm vi tất cả ví.",
                missingFields,
                activeSources.Select(w => new PumiNamedOption(w.Id, w.Name, "source", w.BalanceVnd, w.AwaitingReconciliation)).ToArray(),
                activePurposes.Select(p => new PumiNamedOption(p.Id, p.Name, "purpose")).ToArray(),
                []);
            return new ScopedFilterResolution(null, null, notFound);
        }

        return new ScopedFilterResolution(
            matchedSources.Count == 1 ? matchedSources[0] : null,
            matchedPurposes.Count == 1 ? matchedPurposes[0] : null,
            null);
    }
}
