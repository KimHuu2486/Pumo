// Purpose: Classify Vietnamese Pumi assistant requests via external AI with minimal mentioned context or deterministic local fallback.
using System.Text.RegularExpressions;
using Pumo.Ledger;
using Pumo.Planning;

namespace Pumo.Pumi;

internal sealed partial class PumiIntentClassifier(
    IPumiTextRecognizer textRecognizer,
    IPumiAssistantAi? assistantAi)
{
    internal Task<PumiAiIntentResult> ClassifyAsync(
        string text,
        DateOnly today,
        WalletSummary[] activeSources,
        PurposeSummary[] activePurposes,
        GoalSummary[] activeGoals,
        CancellationToken ct)
    {
        // Execute external AI interpretation outside PostgreSQL transactions and advisory locks.
        // Restrict context names strictly to entities explicitly mentioned in user text.
        if (assistantAi is not null && !CombinedCashflowQuestion().IsMatch(text))
        {
            return assistantAi.InterpretAsync(
                new PumiAiInterpretRequest(
                    text,
                    today,
                    PumiEntityResolver.FilterMentionedNames(text, activeSources.Select(w => w.Name)),
                    PumiEntityResolver.FilterMentionedNames(text, activePurposes.Select(p => p.Name)),
                    PumiEntityResolver.FilterMentionedNames(text, activeGoals.Select(g => g.Name))),
                ct);
        }

        return InterpretLocallyAsync(text, today, activeSources, activePurposes, activeGoals, ct);
    }

    private async Task<PumiAiIntentResult> InterpretLocallyAsync(
        string text,
        DateOnly today,
        WalletSummary[] sources,
        PurposeSummary[] purposes,
        GoalSummary[] goals,
        CancellationToken ct)
    {
        var lower = PumiEntityResolver.Normalize(text);

        if (BudgetIntentPattern().IsMatch(lower))
        {
            var purposeHint = purposes.FirstOrDefault(p => lower.Contains(PumiEntityResolver.Normalize(p.Name), StringComparison.Ordinal))?.Name
                ?? PumiEntityResolver.ExtractRequestedBudgetTarget(lower);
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
            var (sourceHint, purposeHint) = PumiEntityResolver.ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult(
                "compare",
                SourceWalletHint: sourceHint,
                PurposeOrGoalHint: purposeHint,
                FirstFrom: ranges.Count >= 2 ? ranges[0].From : null,
                FirstTo: ranges.Count >= 2 ? ranges[0].To : null,
                SecondFrom: ranges.Count >= 2 ? ranges[1].From : null,
                SecondTo: ranges.Count >= 2 ? ranges[1].To : null);
        }

        if (CashflowIntentPattern().IsMatch(lower) || CombinedCashflowQuestion().IsMatch(lower))
        {
            var ranges = TransactionTextParser.ExtractDateRanges(text, today);
            var (sourceHint, purposeHint) = PumiEntityResolver.ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult(
                "cashflow",
                SourceWalletHint: sourceHint,
                PurposeOrGoalHint: purposeHint,
                FirstFrom: ranges.Count >= 1 ? ranges[0].From : null,
                FirstTo: ranges.Count >= 1 ? ranges[0].To : null);
        }

        if (BalanceIntentPattern().IsMatch(lower))
        {
            var (sourceHint, purposeHint) = PumiEntityResolver.ExtractLocalScopedHints(lower, sources, purposes);
            return new PumiAiIntentResult("balance", SourceWalletHint: sourceHint, PurposeOrGoalHint: purposeHint);
        }

        var (recognizedAmount, recognizedExpense) = await textRecognizer.RecognizeAsync(text, ct);
        var details = TransactionTextParser.ParseDetails(text, today);
        var effectiveAmount = recognizedAmount ?? details.AmountVnd;
        var effectiveExpense = recognizedExpense ?? details.IsExpense;

        if (effectiveAmount.HasValue || effectiveExpense.HasValue)
        {
            var sourceHint = PumiEntityResolver.ExtractTransactionSourceHint(lower)
                ?? PumiEntityResolver.MatchWalletHintToken(lower, sources);
            var targetHint = PumiEntityResolver.ExtractTransactionTargetHint(lower);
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

    private const int RegexTimeoutMs = 250;

    [GeneratedRegex(@"(?:gợi\s*ý|đề\s*xuất|điều\s*chỉnh|cân\s*đối)\s+.*ngân\s*sách|ngân\s*sách.*(?:gợi\s*ý|điều\s*chỉnh)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex BudgetIntentPattern();

    [GeneratedRegex(@"so\s*sánh|biến\s*động\s+chi", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex CompareIntentPattern();

    [GeneratedRegex(@"tổng\s*(?:thu\s*chi|thu|chi)|thu\s*chi\s*(?:từ|tháng|tuần|hôm)|đã\s*chi\s*bao\s*nhiêu", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex CashflowIntentPattern();

    // A numeric suffix in a wallet name must not become an amount on fallback or draft handover.
    [GeneratedRegex(@"\b(?:thu\s*(?:và|/)\s*chi|chi\s*(?:và|/)\s*thu)\s+(?:là\s+)?bao\s+nhiêu\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    internal static partial Regex CombinedCashflowQuestion();

    [GeneratedRegex(@"còn\s*bao\s*nhiêu|số\s*dư|còn\s*lại\s*(?:bao\s*nhiêu|mấy)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeoutMs)]
    private static partial Regex BalanceIntentPattern();
}
