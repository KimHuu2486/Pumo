// Purpose: Compute authoritative U505 budget allocation and reallocation suggestions for Pumi without touching goal savings.
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

internal sealed class PumiBudgetSuggestionHandler(
    ILedgerQueryFacade ledgerQueries,
    IPlanningQueryFacade planningQueries)
{
    internal async Task<(PumiInteractionKind Kind, PumiAssistantResponse Response)> HandleAsync(
        Guid userId,
        string text,
        DateOnly today,
        PumiAiIntentResult intent,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        CancellationToken ct)
    {
        if (activePurposes.Length == 0)
        {
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Bạn chưa có ví mục đích chi tiêu đang hoạt động để xem xét điều chỉnh ngân sách.",
                    ["ví mục đích"],
                    [], [], []));
        }

        var lower = PumiEntityResolver.Normalize(text);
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

            return (
                PumiInteractionKind.BudgetSuggestion,
                new PumiAssistantResponse("suggestion", closedPayload.Basis, 0, Suggestion: closedPayload));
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

            return (
                PumiInteractionKind.BudgetSuggestion,
                new PumiAssistantResponse("suggestion", noPeriodPayload.Basis, 0, Suggestion: noPeriodPayload));
        }

        var budget = overview.Budget;
        var priorityMap = overview.Plan?.Items
            .Where(i => i.TargetType == "purpose")
            .ToDictionary(i => i.TargetId, i => i.Priority) ?? [];
        var plannedMap = overview.Plan?.Items
            .Where(i => i.TargetType == "purpose")
            .ToDictionary(i => i.TargetId, i => i.Amount) ?? [];

        var explicitPurposeHint = PumiEntityResolver.ResolveExplicitHint(
            PumiEntityResolver.ExtractRequestedBudgetTarget(lower),
            intent.PurposeOrGoalHint);
        var matchedPurposes = !string.IsNullOrWhiteSpace(explicitPurposeHint)
            ? PumiEntityResolver.MatchPurposesByHint(activePurposes, explicitPurposeHint)
            : PumiEntityResolver.MatchPurposes(activePurposes, text);
        if (matchedPurposes.Count > 1)
        {
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Có nhiều ví mục đích phù hợp. Vui lòng chọn ví mục đích bạn muốn Pumi gợi ý điều chỉnh.",
                    ["ví mục đích"],
                    [],
                    matchedPurposes.Select(PumiMessageFormatter.ToPurposeOption).ToArray(),
                    []));
        }

        if (matchedPurposes.Count == 0 && (!string.IsNullOrWhiteSpace(explicitPurposeHint) || activePurposes.Length > 1))
        {
            return (
                PumiInteractionKind.Clarify,
                PumiMessageFormatter.BuildClarifyResponse(
                    "Không tìm thấy ví mục đích phù hợp hoặc chưa rõ mục đích cần gợi ý. Vui lòng chọn một ví mục đích đang hoạt động.",
                    ["ví mục đích"],
                    [],
                    activePurposes.Select(PumiMessageFormatter.ToPurposeOption).ToArray(),
                    []));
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
            basis = $"Kế hoạch hiện đang thiếu {PumiMessageFormatter.FormatVnd(shortfall)} để bảo đảm các khoản đã phân bổ và tiền mục tiêu. Nguồn chưa phân bổ bằng 0 ₫, không thể đề xuất cấp thêm." +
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
            basis = $"Tiền chưa phân bổ khả dụng là {PumiMessageFormatter.FormatVnd(available)}. {targetLine.Name} đang được cấp {PumiMessageFormatter.FormatVnd(targetLine.AllocatedVnd)}, đã chi {PumiMessageFormatter.FormatVnd(targetLine.SpentVnd)}, còn {PumiMessageFormatter.FormatVnd(targetLine.RemainingVnd)}." +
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
                basis = $"Tiền chưa phân bổ bằng 0 ₫. Có thể cân nhắc điều chuyển tối đa {PumiMessageFormatter.FormatVnd(donor.RemainingVnd)} từ phần chưa chi của {donor.Name} sang {targetLine.Name} (không chạm tiền đã chi hoặc tiền mục tiêu).";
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

        var message = PumiMessageFormatter.BuildSuggestionMessage(payload);
        return (
            PumiInteractionKind.BudgetSuggestion,
            new PumiAssistantResponse("suggestion", message, 0, Suggestion: payload));
    }

    private static BudgetPeriodResolution ResolveRequestedBudgetPeriod(
        string text,
        string lower,
        DateOnly today,
        PumiAiIntentResult intent,
        IReadOnlyList<PeriodSummary> allPeriods,
        PeriodSummary? openPeriod)
    {
        if (TransactionTextParser.ParseDateScope(text, today).Kind == DateScopeKind.Invalid)
        {
            return new BudgetPeriodResolution(
                BudgetPeriodQueryStatus.NonOpenRange,
                null,
                null,
                null,
                "Khoảng ngày hoặc tháng yêu cầu không hợp lệ. Vui lòng chọn lại kỳ ngân sách.");
        }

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
            var monthMatch = PumiEntityResolver.MatchExplicitMonth(lower);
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
}
