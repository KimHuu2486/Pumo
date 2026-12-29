// Purpose: Verify Pumi U501-U505 application workflows, authorization isolation, shared UTC+7 quota, concurrency, expiry, idempotency and cross-module rollback.
using System.Data;
using System.Globalization;
using System.Text.Json;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiUseCasesTests
{
    private static readonly Guid UserA = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly Guid UserB = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
    }

    private sealed class TestHarness
    {
        public MutableTimeProvider Clock { get; } = new(new DateTimeOffset(2026, 11, 23, 10, 0, 0, TimeSpan.FromHours(7)).ToUniversalTime());
        public InMemoryUnitOfWork UnitOfWork { get; }
        public InMemoryDraftStore Drafts { get; } = new();
        public InMemoryLedgerFake Ledger { get; } = new();
        public InMemoryPlanningFake Planning { get; } = new();
        public DraftService DraftService { get; }
        public DraftWorkflow DraftWorkflow { get; }
        public PumiAssistantService Assistant { get; }

        public TestHarness()
        {
            UnitOfWork = new InMemoryUnitOfWork(() =>
            {
                var ledgerSnap = Ledger.Snapshot();
                var planningSnap = Planning.Snapshot();
                return () =>
                {
                    Ledger.Restore(ledgerSnap);
                    Planning.Restore(planningSnap);
                };
            });
            DraftService = new DraftService(Drafts, new LocalHeuristicTextRecognizer(), Clock);
            DraftWorkflow = new DraftWorkflow(UnitOfWork, DraftService, Ledger, Ledger, Planning);
            Assistant = new PumiAssistantService(
                UnitOfWork,
                Drafts,
                DraftService,
                new LocalHeuristicTextRecognizer(),
                Ledger,
                Planning,
                Clock);
        }
    }

    [Fact]
    public async Task U501_ReceiptExpiryBlocksConfirmationAndPreservesLedgerEvenAfterQuotaReached()
    {
        var h = new TestHarness();
        var cashId = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 500_000, "cash");
        var foodId = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var receiptReader = new StubReceiptRecognizer(new ReceiptRecognition(50_000, true, new DateOnly(2026, 11, 23), "Quán cơm"));
        var draft = await h.DraftWorkflow.RecognizeReceiptAsync(UserA, Guid.NewGuid(), "image/png", [1, 2, 3], receiptReader, default);
        Assert.NotNull(draft.ExpiresAt);

        // Exhaust remaining 14 quota slots via assistant turns
        for (var i = 0; i < 14; i++)
        {
            await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default);
        }

        Assert.Equal(15, await h.DraftService.CountTodayAsync(UserA, default));
        await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default));

        // Existing valid draft can still be confirmed when quota is 15/15
        var validReceipt = await h.DraftWorkflow.ConfirmAsync(
            UserA, draft.Id, cashId, foodId, null, true, 50_000, h.Clock.GetUtcNow(), "Quán cơm", default);
        Assert.NotNull(validReceipt.TransactionId);

        // Create second user's receipt draft and advance past 24 hours
        var cashB = h.Ledger.AddSourceWallet(UserB, "Tiền mặt", 300_000, "cash");
        var foodB = h.Ledger.AddPurposeWallet(UserB, "Ăn uống", true);
        var draftB = await h.DraftWorkflow.RecognizeReceiptAsync(UserB, Guid.NewGuid(), "image/png", [4, 5, 6], receiptReader, default);

        h.Clock.Advance(TimeSpan.FromHours(24).Add(TimeSpan.FromMinutes(1)));
        await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.ConfirmAsync(UserB, draftB.Id, cashB, foodB, null, true, 50_000, h.Clock.GetUtcNow(), "Hết hạn", default));
        Assert.Empty(h.Ledger.EntriesFor(UserB));
        Assert.Equal(300_000, h.Ledger.GetBalance(cashB));
    }

    [Fact]
    public async Task U502_AmbiguousWalletsRequireUserChoiceAndAtomicGoalRollbackLeavesNoPartialWrite()
    {
        var h = new TestHarness();
        var cash1 = h.Ledger.AddSourceWallet(UserA, "Tiền mặt ví A", 400_000, "cash");
        var cash2 = h.Ledger.AddSourceWallet(UserA, "Tiền mặt ví B", 250_000, "cash");
        var goalId = h.Planning.AddGoal(UserA, "Du lịch", 1_000_000, 100_000);

        // Multiple matching cash wallets -> SourceWalletId must stay null and candidates listed
        var multi = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Chi 80k tiền mặt mua vé", default);
        Assert.Equal("draft", multi.Kind);
        Assert.NotNull(multi.Draft);
        Assert.Null(multi.Draft!.SourceWalletId);
        Assert.Equal(2, multi.Draft.CandidateSourceWallets?.Count);

        // Vague request -> Clarify interaction counted in shared quota and replayed idempotently
        var clarifyReqId = Guid.NewGuid();
        var clarify1 = await h.Assistant.QueryAsync(UserA, clarifyReqId, "mua một cái gì đó", default);
        var clarify2 = await h.Assistant.QueryAsync(UserA, clarifyReqId, "mua một cái gì đó", default);
        Assert.Equal("clarify", clarify1.Kind);
        Assert.Equal(clarify1.Message, clarify2.Message);
        Assert.Equal(2, await h.DraftService.CountTodayAsync(UserA, default));

        // Cross-module rollback when Planning fails during atomic draft confirmation
        h.Planning.ThrowOnNextGoalApply = true;
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            h.DraftWorkflow.ConfirmAsync(UserA, multi.Draft.Id, cash1, null, goalId, true, 80_000, h.Clock.GetUtcNow(), "Vé", default));

        // Everything must be rolled back: Ledger balance, entries, Goal, and Draft.TransactionId
        Assert.Equal(400_000, h.Ledger.GetBalance(cash1));
        Assert.Empty(h.Ledger.EntriesFor(UserA));
        Assert.Null((await h.DraftService.ReadAsync(UserA, multi.Draft.Id, default)).TransactionId);

        // Retry confirmation succeeds once Planning recovers, and duplicate confirm creates only 1 entry
        h.Planning.ThrowOnNextGoalApply = false;
        var confirmed1 = await h.DraftWorkflow.ConfirmAsync(UserA, multi.Draft.Id, cash1, null, goalId, true, 80_000, h.Clock.GetUtcNow(), "Vé", default);
        var confirmed2 = await h.DraftWorkflow.ConfirmAsync(UserA, multi.Draft.Id, cash1, null, goalId, true, 80_000, h.Clock.GetUtcNow(), "Vé", default);
        Assert.Equal(confirmed1.TransactionId, confirmed2.TransactionId);
        Assert.Single(h.Ledger.EntriesFor(UserA));
        Assert.Equal(320_000, h.Ledger.GetBalance(cash1));
        Assert.Equal(20_000, h.Planning.GetGoal(goalId)!.SavedVnd);
        Assert.Equal(80_000, h.Planning.GetGoal(goalId)!.SpentVnd);
        Assert.Equal(250_000, h.Ledger.GetBalance(cash2));
    }

    [Fact]
    public async Task Issue187_PendingSePayWalletUsesConfirmedBalanceInStatusAndClarification()
    {
        var h = new TestHarness();
        var linkedTime = new DateTimeOffset(2026, 11, 22, 14, 30, 0, TimeSpan.FromHours(7));
        var vcb = h.Ledger.AddSourceWallet(UserA, "VCB", 1_000_000, "bank", provider: "sepay",
            awaitingReconciliation: true, balanceConfirmedAt: linkedTime, confirmedBalanceVnd: 700_000);
        h.Ledger.AddSourceWallet(UserA, "ACB", 500_000, "bank");

        var result = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví VCB còn bao nhiêu?");
        var fact = Assert.Single(result.Answer!.Wallets);
        Assert.Null(fact.BalanceVnd);
        Assert.Contains("số dư đã xác nhận hiện còn 700.000", fact.StatusNote, StringComparison.Ordinal);
        Assert.DoesNotContain("1.000.000", fact.StatusNote, StringComparison.Ordinal);

        var ambiguous = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví ngân hàng còn bao nhiêu?");
        Assert.Equal("clarify", ambiguous.Kind);
        Assert.Equal(2, ambiguous.Clarify!.CandidateWallets.Count);
        var option = Assert.Single(ambiguous.Clarify.CandidateWallets, w => w.Id == vcb);
        Assert.True(option.IsUncertain);
        Assert.Equal(700_000, option.BalanceOrRemainingVnd);
    }

    [Fact]
    public async Task U503_DistinguishesUnknownBalancesFromZeroAndEnforcesOwnerIsolation()
    {
        var h = new TestHarness();
        var linkedTime = new DateTimeOffset(2026, 11, 22, 14, 30, 0, TimeSpan.FromHours(7));
        h.Ledger.AddSourceWallet(UserA, "VCB", 1_500_000, "bank", provider: "sepay", awaitingReconciliation: true, balanceConfirmedAt: linkedTime);
        h.Ledger.AddSourceWallet(UserB, "Ví bí mật B", 9_999_000, "cash");

        var res = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví VCB còn bao nhiêu?", default);
        Assert.Equal("answer", res.Kind);
        Assert.NotNull(res.Answer);
        Assert.True(res.Answer!.HasUnknownData);
        var vcbFact = Assert.Single(res.Answer.Wallets);
        Assert.True(vcbFact.IsUnknown);
        Assert.Null(vcbFact.BalanceVnd);
        Assert.Contains("chờ đối soát", res.Message, StringComparison.OrdinalIgnoreCase);

        // UserA asking for UserB's wallet must clarify / not leak UserB's wallet balance
        var crossUser = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Ví bí mật B còn bao nhiêu?", default);
        Assert.Equal("clarify", crossUser.Kind);
        Assert.DoesNotContain("9.999.000", crossUser.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task U504_ExcludesInternalTransfersAndOmitsPercentageWhenBaseIsZero()
    {
        var h = new TestHarness();
        var cash = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 2_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        var transferId = Guid.NewGuid();

        // Period 1 (01-05/11): only internal transfer (must be excluded -> 0 expense!)
        h.Ledger.SeedEntry(UserA, cash, null, null, 500_000, true, new DateTimeOffset(2026, 11, 3, 12, 0, 0, TimeSpan.FromHours(7)), transferId);
        // Period 2 (06-11/11): classified food expense 120k + unclassified expense 30k
        h.Ledger.SeedEntry(UserA, cash, food, null, 120_000, true, new DateTimeOffset(2026, 11, 8, 12, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, cash, null, null, 30_000, true, new DateTimeOffset(2026, 11, 9, 12, 0, 0, TimeSpan.FromHours(7)), null);

        var cmp = await h.Assistant.CompareAsync(
            UserA, Guid.NewGuid(),
            new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 5),
            new DateOnly(2026, 11, 6), new DateOnly(2026, 11, 11),
            null, null, default);

        Assert.Equal("compare", cmp.Kind);
        Assert.NotNull(cmp.Compare);
        Assert.Equal(0L, cmp.Compare!.FirstExpenseVnd);
        Assert.Equal(150_000L, cmp.Compare.SecondExpenseVnd);
        Assert.Equal(150_000L, cmp.Compare.DifferenceVnd);
        Assert.True(cmp.Compare.BaseIsZero);
        Assert.Null(cmp.Compare.ChangePercent);
        Assert.Equal(30_000L, cmp.Compare.UnclassifiedExpenseVnd);
        Assert.Contains("Kỳ gốc bằng 0", cmp.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("%", cmp.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task U505_StaysWithinBackendAvailableFundsAndProtectsGoals()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        var travel = h.Ledger.AddPurposeWallet(UserA, "Đi lại", true);
        h.Planning.AddGoal(UserA, "Dự phòng", 2_000_000, 700_000); // 700k reserved for goal!

        // Confirmed 1,000,000 - Goal reserved 700,000 - Travel remaining 250,000 = 50,000 unallocated
        h.Planning.SetOpenPeriod(
            UserA,
            new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)),
            confirmedBalance: 1_000_000,
            availableVnd: 50_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(food, 0, 0, 0), new BudgetLine(travel, 300_000, 50_000, 250_000)]);

        var res = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách Ăn uống", default);
        Assert.Equal("suggestion", res.Kind);
        Assert.NotNull(res.Suggestion);
        Assert.True(res.Suggestion!.CanApply);
        Assert.Equal("allocate", res.Suggestion.ActionKind);
        Assert.Equal(food, res.Suggestion.TargetPurposeId);
        Assert.Equal(50_000L, res.Suggestion.SuggestedAmountVnd);
        Assert.True(res.Suggestion.SuggestedAmountVnd <= 50_000L);
        Assert.Null(res.Suggestion.Lines.Single(l => l.PurposeId == food).UtilizationPercent);

        // Shortfall scenario -> must NOT allow applying or suggest exceeding funds
        h.Planning.SetOpenPeriod(
            UserA,
            new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)),
            confirmedBalance: 600_000,
            availableVnd: 0,
            shortfallVnd: 100_000,
            lines: [new BudgetLine(food, 0, 0, 0)]);

        var shortfallRes = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách Ăn uống", default);
        Assert.False(shortfallRes.Suggestion!.CanApply);
        Assert.Null(shortfallRes.Suggestion.SuggestedAmountVnd);
    }

    [Fact]
    public async Task SharedDailyQuotaEnforcesVietnamMidnightResetAndConcurrencyCap()
    {
        var h = new TestHarness();
        h.Clock.Advance(TimeSpan.FromHours(13).Add(TimeSpan.FromMinutes(55))); // 23:55 +07:00 on 2026-11-23
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 500_000, "cash");

        // Fire 20 concurrent requests -> serialized by advisory lock -> exactly 15 succeed!
        var tasks = Enumerable.Range(0, 20)
            .Select(i => h.Assistant.QueryAsync(UserA, Guid.NewGuid(), $"Ví Tiền mặt còn bao nhiêu? #{i}", default))
            .ToArray();

        var results = await Task.WhenAll(tasks.Select(async t =>
        {
            try { await t; return true; }
            catch (DraftRuleException) { return false; }
        }));

        Assert.Equal(15, results.Count(ok => ok));
        Assert.Equal(5, results.Count(ok => !ok));
        Assert.Equal(15, await h.DraftService.CountTodayAsync(UserA, default));

        // Advance 10 minutes past 00:00 Vietnam time (UTC+7) -> quota resets to 0!
        h.Clock.Advance(TimeSpan.FromMinutes(10));
        Assert.Equal(0, await h.DraftService.CountTodayAsync(UserA, default));
        var nextDay = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default);
        Assert.Equal(1, nextDay.UsageToday);
    }

    [Fact]
    public async Task Review1_U503AndU504_UnknownNamedWalletClarifiesInsteadOfAllWallets()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 500_000, "cash");
        h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var cashflow = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ví Không Tồn Tại tháng này", default);
        Assert.Equal("clarify", cashflow.Kind);

        var compare = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi ví Không Tồn Tại 01-05/11 và 06-11/11", default);
        Assert.Equal("clarify", compare.Kind);
    }

    [Fact]
    public async Task Review2_U505_RejectsClosedPeriodAndClarifiesUnknownPurpose()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        var travel = h.Ledger.AddPurposeWallet(UserA, "Đi lại", true);

        var closedPeriod = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 1));
        var openPeriod = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1));
        h.Planning.AddClosedPeriod(UserA, closedPeriod);
        h.Planning.SetOpenPeriod(
            UserA,
            openPeriod,
            confirmedBalance: 1_000_000,
            availableVnd: 200_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(food, 300_000, 100_000, 200_000), new BudgetLine(travel, 200_000, 0, 200_000)]);

        var closedRes = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách kỳ trước cho Ăn uống", default);
        Assert.Equal("suggestion", closedRes.Kind);
        Assert.NotNull(closedRes.Suggestion);
        Assert.False(closedRes.Suggestion!.CanApply);
        Assert.Null(closedRes.Suggestion.SuggestedAmountVnd);
        Assert.Contains("đã đóng", closedRes.Message, StringComparison.OrdinalIgnoreCase);

        var missingPurpose = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách Du lịch", default);
        Assert.Equal("clarify", missingPurpose.Kind);
        Assert.Contains("Ăn uống", missingPurpose.Clarify!.CandidatePurposes.Select(p => p.Name));
    }

    [Fact]
    public async Task Review3_U501U502_ReplayPreservesCandidatesAndConfirmRetryEnforcesRecordedTransactionConflict()
    {
        var h = new TestHarness();
        var cash1 = h.Ledger.AddSourceWallet(UserA, "Tiền mặt ví A", 400_000, "cash");
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt ví B", 250_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var reqId = Guid.NewGuid();
        var first = await h.Assistant.QueryAsync(UserA, reqId, "Chi 80k tiền mặt mua vé", default);
        var replay = await h.Assistant.QueryAsync(UserA, reqId, "Chi 80k tiền mặt mua vé", default);

        Assert.Equal("draft", replay.Kind);
        Assert.NotNull(replay.Draft);
        Assert.Null(replay.Draft!.SourceWalletId);
        Assert.Equal(2, replay.Draft.CandidateSourceWallets?.Count);
        Assert.Contains("ví nguồn", replay.Draft.MissingFields ?? []);

        var occurredAt = h.Clock.GetUtcNow();
        var confirmed = await h.DraftWorkflow.ConfirmAsync(UserA, first.Draft!.Id, cash1, food, null, true, 95_000, occurredAt, "Vé edited", default);
        Assert.Equal(95_000L, confirmed.AmountVnd);

        // Retry with same confirmed data returns actual recorded transaction details
        var retrySame = await h.DraftWorkflow.ConfirmAsync(UserA, first.Draft.Id, cash1, food, null, true, 95_000, occurredAt, "Vé edited", default);
        Assert.Equal(confirmed.TransactionId, retrySame.TransactionId);
        Assert.Equal(95_000L, retrySame.AmountVnd);
        Assert.Equal("Vé edited", retrySame.Note);

        // Retry with different amount throws conflict and preserves single Ledger entry
        await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.ConfirmAsync(UserA, first.Draft.Id, cash1, food, null, true, 120_000, occurredAt, "Vé edited", default));
        Assert.Single(h.Ledger.EntriesFor(UserA));
        Assert.Equal(305_000L, h.Ledger.GetBalance(cash1));
    }

    [Fact]
    public async Task Review5_GeminiContradictionsFallBackToBackendFactsAndInterpretScopeIsMinimal()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 500_000, "cash");
        h.Ledger.AddSourceWallet(UserA, "Ví bí mật ACB", 9_000_000, "bank");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        h.Planning.AddGoal(UserA, "Quỹ bí mật", 5_000_000, 1_000_000);
        h.Planning.SetOpenPeriod(
            UserA,
            new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)),
            confirmedBalance: 9_500_000,
            availableVnd: 50_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(food, 100_000, 20_000, 80_000)]);

        var fakeAi = new ContradictingAiStub();
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        fakeAi.NextIntent = new PumiAiIntentResult("balance", SourceWalletHint: "Tiền mặt");
        fakeAi.NextNarration = "Ví Tiền mặt hiện có 9.999.000 ₫."; // Hallucinated wrong amount!
        var balanceRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default);
        Assert.Contains("500.000", balanceRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("9.999.000", balanceRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("Ví bí mật ACB", fakeAi.LastInterpret!.SourceWalletNames);
        Assert.DoesNotContain("Quỹ bí mật", fakeAi.LastInterpret.GoalNames);

        fakeAi.NextIntent = new PumiAiIntentResult("budget", PurposeOrGoalHint: "Ăn uống");
        fakeAi.NextNarration = "Gợi ý bổ sung 300.000 ₫ cho Ăn uống."; // Exceeds backend 50,000 limit!
        var budgetRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách Ăn uống", default);
        Assert.Contains("50.000", budgetRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("300.000", budgetRes.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Round2_1_U503U504_RejectsPartialInvalidFiltersInBothDirectionsAndPreservesCombinedScope()
    {
        var h = new TestHarness();
        var cash = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var bank = h.Ledger.AddSourceWallet(UserA, "Ngân hàng", 2_000_000, "bank");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        var travel = h.Ledger.AddPurposeWallet(UserA, "Đi lại", true);

        h.Ledger.SeedEntry(UserA, cash, food, null, 100_000, true, new DateTimeOffset(2026, 11, 2, 12, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, bank, food, null, 300_000, true, new DateTimeOffset(2026, 11, 2, 14, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, cash, travel, null, 250_000, true, new DateTimeOffset(2026, 11, 8, 12, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, cash, food, null, 180_000, true, new DateTimeOffset(2026, 11, 9, 12, 0, 0, TimeSpan.FromHours(7)), null);

        // Direction 1: Invalid source + valid purpose -> must clarify, NOT drop invalid source
        var cfInvalidSource = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ví Không Tồn Tại cho mục đích Ăn uống tháng này", default);
        Assert.Equal("clarify", cfInvalidSource.Kind);
        var cmpInvalidSource = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi ví Không Tồn Tại mục đích Ăn uống 01-05/11 và 06-11/11", default);
        Assert.Equal("clarify", cmpInvalidSource.Kind);

        // Direction 2: Valid source + invalid purpose -> must clarify, NOT drop invalid purpose
        var cfInvalidPurpose = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ví Tiền mặt mục đích Không Tồn Tại tháng này", default);
        Assert.Equal("clarify", cfInvalidPurpose.Kind);
        var cmpInvalidPurpose = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi ví Tiền mặt mục đích Không Tồn Tại 01-05/11 và 06-11/11", default);
        Assert.Equal("clarify", cmpInvalidPurpose.Kind);

        // Both valid filters specified -> keeps BOTH SourceWalletId and PurposeWalletId
        var validCombined = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi ví Tiền mặt mục đích Ăn uống 01-05/11 và 06-11/11", default);
        Assert.Equal("compare", validCombined.Kind);
        Assert.NotNull(validCombined.Compare);
        Assert.Equal(cash, validCombined.Compare!.SourceWalletId);
        Assert.Equal(food, validCombined.Compare.PurposeWalletId);
        Assert.Equal(100_000L, validCombined.Compare.FirstExpenseVnd);
        Assert.Equal(180_000L, validCombined.Compare.SecondExpenseVnd);
    }

    [Fact]
    public async Task Round2_2_U505_PreservesExplicitMonthYearAndRejectsCrossPeriodOverlap()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var closedOct = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 1));
        var openNov = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1));
        h.Planning.AddClosedPeriod(UserA, closedOct);
        h.Planning.SetOpenPeriod(
            UserA,
            openNov,
            confirmedBalance: 1_000_000,
            availableVnd: 150_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(food, 200_000, 50_000, 150_000)]);

        // Different year same month ("tháng 11/2025" when today is 2026-11-23) must NOT map to open 2026-11!
        var priorYear = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách tháng 11/2025 cho Ăn uống", default);
        Assert.Equal("suggestion", priorYear.Kind);
        Assert.False(priorYear.Suggestion!.CanApply);
        Assert.Null(priorYear.Suggestion.SuggestedAmountVnd);
        Assert.Contains("2025", priorYear.Message, StringComparison.Ordinal);

        // Partial cross-period overlap ("25/10 đến 05/11") must NOT allow U302!
        var partialOverlap = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách từ 25/10 đến 05/11 cho Ăn uống", default);
        Assert.Equal("suggestion", partialOverlap.Kind);
        Assert.False(partialOverlap.Suggestion!.CanApply);
        Assert.Null(partialOverlap.Suggestion.SuggestedAmountVnd);

        // Valid range wholly inside the open period allows U302 suggestion
        var validOpen = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách từ 05/11 đến 20/11 cho Ăn uống", default);
        Assert.Equal("suggestion", validOpen.Kind);
        Assert.True(validOpen.Suggestion!.CanApply);
        Assert.Equal(openNov.Id, validOpen.Suggestion.PeriodId);
        Assert.Equal(150_000L, validOpen.Suggestion.SuggestedAmountVnd);
    }

    [Theory]
    [InlineData("Tổng thu chi ví Tiền mặt ngày 10/11/2026", "Tiền mặt", 10, 10)]
    [InlineData("Tổng thu chi mục đích Ăn uống từ ngày 01/11 đến 10/11", "Ăn uống", 1, 10)]
    [InlineData("Tổng thu chi từ 01/11 đến ngày 10/11", "Tất cả ví", 1, 10)]
    [InlineData("Tổng thu chi từ 01/11 tới ngày 10/11", "Tất cả ví", 1, 10)]
    public async Task Issue148_CashflowKeepsExplicitNamesAndDates(string text, string label, int from, int to)
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var result = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), text);

        Assert.Equal("answer", result.Kind);
        Assert.Contains(label, result.Answer!.ScopeLabel);
        Assert.Equal(new DateOnly(2026, 11, from), result.Answer.StartOn);
        Assert.Equal(new DateOnly(2026, 11, to), result.Answer.EndOnInclusive);
    }

    [Theory]
    [InlineData("tháng 13")]
    [InlineData("từ 20/11 đến 05/11")]
    public async Task Issue148_BudgetRejectsInvalidUserRange(string range)
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        h.Planning.SetOpenPeriod(UserA,
            new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)),
            1_000_000, 500_000, 0, [new BudgetLine(food, 0, 0, 0)]);

        var result = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), $"Gợi ý ngân sách {range} cho Ăn uống");

        Assert.Contains("không hợp lệ", result.Message, StringComparison.OrdinalIgnoreCase);
        Assert.False(result.Suggestion!.CanApply);
        Assert.Null(result.Suggestion.PeriodId);
    }

    [Fact]
    public async Task Issue148_CashflowUsesParsedDayInsteadOfAiDates()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var ai = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult("cashflow",
                FirstFrom: new DateOnly(2026, 11, 21), FirstTo: new DateOnly(2026, 11, 21))
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, ai);

        var result = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi hôm qua");

        Assert.Equal(new DateOnly(2026, 11, 22), result.Answer!.StartOn);
        Assert.Equal(result.Answer.StartOn, result.Answer.EndOnInclusive);
    }

    [Fact]
    public async Task Issue148_ExplicitMealHintFindsFoodPurposeAndOnlyPurposeBalanceHasAPeriod()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        h.Planning.SetOpenPeriod(UserA,
            new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)),
            1_000_000, 500_000, 0, [new BudgetLine(food, 500_000, 30_000, 470_000)]);

        var draft = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Chi 50.000 cho ăn trưa");
        Assert.Equal(food, draft.Draft!.PurposeWalletId);

        var sourceBalance = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?");
        Assert.Null(sourceBalance.Answer!.StartOn);
        Assert.Null(sourceBalance.Answer.EndOnInclusive);

        var purposeBalance = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví mục đích Ăn uống còn bao nhiêu?");
        Assert.Equal(new DateOnly(2026, 11, 1), purposeBalance.Answer!.StartOn);
        Assert.Equal(new DateOnly(2026, 11, 30), purposeBalance.Answer.EndOnInclusive);
        Assert.Equal(470_000, Assert.Single(purposeBalance.Answer.Wallets).RemainingVnd);
    }

    [Fact]
    public async Task Round2_3_U502_ReplayPreservesGeminiCandidateScopeAndFiltersIneligibleWallets()
    {
        var h = new TestHarness();
        var bankA = h.Ledger.AddSourceWallet(UserA, "VIB Card", 1_000_000, "bank");
        var bankB = h.Ledger.AddSourceWallet(UserA, "ACB Card", 800_000, "bank");
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 300_000, "cash");

        var fakeAi = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult("transaction", 80_000, true, h.Clock.GetUtcNow().DateTime.Date == DateTime.UtcNow.Date ? null : new DateOnly(2026, 11, 23), "mua vé", "ngân hàng")
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        var reqId = Guid.NewGuid();
        var first = await assistant.QueryAsync(UserA, reqId, "chi 80k quẹt thẻ mua vé", default);
        Assert.Equal("draft", first.Kind);
        Assert.Equal(2, first.Draft!.CandidateSourceWallets?.Count);
        Assert.Contains(first.Draft.CandidateSourceWallets!, w => w.Id == bankA);
        Assert.Contains(first.Draft.CandidateSourceWallets!, w => w.Id == bankB);
        Assert.Equal(1, first.UsageToday);

        // Replay must preserve ONLY the 2 bank candidates (never pulling in Tiền mặt!) and consume 0 extra quota
        var replay = await assistant.QueryAsync(UserA, reqId, "chi 80k quẹt thẻ mua vé", default);
        Assert.Equal("draft", replay.Kind);
        Assert.Null(replay.Draft!.SourceWalletId);
        Assert.Equal(2, replay.Draft.CandidateSourceWallets?.Count);
        Assert.DoesNotContain(replay.Draft.CandidateSourceWallets!, w => w.Name == "Tiền mặt");
        Assert.Equal(1, replay.UsageToday);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(UserA, default));

        // If one saved bank candidate becomes archived, replay excludes it without adding Tiền mặt
        h.Ledger.ArchiveSourceWallet(bankB);
        var replayAfterArchive = await assistant.QueryAsync(UserA, reqId, "chi 80k quẹt thẻ mua vé", default);
        var remaining = Assert.Single(replayAfterArchive.Draft!.CandidateSourceWallets!);
        Assert.Equal(bankA, remaining.Id);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(UserA, default));
    }

    [Fact]
    public async Task Round2_5_GeminiNarrationRejectsSwappedIncomeExpenseReversedDirectionAndZeroForUnknown()
    {
        var h = new TestHarness();
        var cashZero = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 0, "cash");
        var linkedPending = h.Ledger.AddSourceWallet(UserA, "Techcombank", 1_500_000, "bank", provider: "sepay", awaitingReconciliation: true, balanceConfirmedAt: h.Clock.GetUtcNow());
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        // Cashflow: 2,000,000 income and 500,000 expense on 2026-11-10
        h.Ledger.SeedEntry(UserA, cashZero, null, null, 2_000_000, false, new DateTimeOffset(2026, 11, 10, 10, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, cashZero, food, null, 500_000, true, new DateTimeOffset(2026, 11, 10, 12, 0, 0, TimeSpan.FromHours(7)), null);

        // Comparison periods: Period 1 (01-05/11) = 100k, Period 2 (06-10/11) = 500k (up +400k, +400.0%)
        h.Ledger.SeedEntry(UserA, cashZero, food, null, 100_000, true, new DateTimeOffset(2026, 11, 3, 12, 0, 0, TimeSpan.FromHours(7)), null);

        var fakeAi = new ContradictingAiStub();
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        // 1) Swapped total income & total expense -> must fall back to authoritative backend totals
        fakeAi.NextIntent = new PumiAiIntentResult("cashflow", FirstFrom: new DateOnly(2026, 11, 10), FirstTo: new DateOnly(2026, 11, 10));
        fakeAi.NextNarration = "10/11/2026–10/11/2026: Tổng thu 500.000 ₫, tổng chi 2.000.000 ₫.";
        var cfRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ngày 10/11", default);
        Assert.Contains("Tổng thu 2.000.000", cfRes.Message, StringComparison.Ordinal);
        Assert.Contains("tổng chi 500.000", cfRes.Message, StringComparison.Ordinal);

        // 2) Reversed comparison direction -> must fall back to authoritative upward change
        fakeAi.NextIntent = new PumiAiIntentResult("compare", FirstFrom: new DateOnly(2026, 11, 1), FirstTo: new DateOnly(2026, 11, 5), SecondFrom: new DateOnly(2026, 11, 6), SecondTo: new DateOnly(2026, 11, 10));
        fakeAi.NextNarration = "Kỳ đầu (01/11/2026–05/11/2026) chi 100.000 ₫, kỳ sau (06/11/2026–10/11/2026) chi 500.000 ₫, giảm 400.000 ₫ (-400,0%).";
        var cmpRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi 01-05/11 và 06-10/11", default);
        Assert.Contains("+400.000", cmpRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("-400", cmpRes.Message, StringComparison.Ordinal);

        // 3) Assigning 0 ₫ to unknown linked wallet even though another known wallet has 0 ₫ -> must fall back!
        fakeAi.NextIntent = new PumiAiIntentResult("balance");
        fakeAi.NextNarration = "Tiền mặt: 0 ₫. Techcombank: 0 ₫.";
        var balRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Các ví còn bao nhiêu?", default);
        Assert.Contains("Techcombank: chưa xác nhận", balRes.Message, StringComparison.OrdinalIgnoreCase);
        Assert.True(balRes.Answer!.HasUnknownData);
    }

    [Fact]
    public async Task Round3_1_U503U504_PartialWalletNameAndShortGeminiHintRequireClarify()
    {
        var h = new TestHarness();
        var vcb = h.Ledger.AddSourceWallet(UserA, "Vietcombank", 1_500_000, "bank");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);
        h.Ledger.SeedEntry(UserA, vcb, food, null, 120_000, true, new DateTimeOffset(2026, 11, 3, 12, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, vcb, food, null, 240_000, true, new DateTimeOffset(2026, 11, 9, 12, 0, 0, TimeSpan.FromHours(7)), null);

        var fakeAi = new ContradictingAiStub();
        var assistantWithAi = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        // Gemini truncates hint to "Vietcombank" when user asked for "ví nguồn Vietcombank công ty"
        fakeAi.NextIntent = new PumiAiIntentResult("cashflow", SourceWalletHint: "Vietcombank");
        var cfShortHint = await assistantWithAi.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ví nguồn Vietcombank công ty tháng này", default);
        Assert.Equal("clarify", cfShortHint.Kind);

        fakeAi.NextIntent = new PumiAiIntentResult("compare", SourceWalletHint: "Vietcombank", PurposeOrGoalHint: "Ăn uống");
        var cmpShortHint = await assistantWithAi.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi từ ví nguồn Vietcombank công ty mục đích Ăn uống 01-05/11 và 06-11/11", default);
        Assert.Equal("clarify", cmpShortHint.Kind);

        fakeAi.NextIntent = new PumiAiIntentResult("balance", SourceWalletHint: "Vietcombank");
        var balShortHint = await assistantWithAi.QueryAsync(UserA, Guid.NewGuid(), "Số dư ví nguồn Vietcombank công ty?", default);
        Assert.Equal("clarify", balShortHint.Kind);

        // Local parser without Gemini must also clarify partial match
        var localCf = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ví nguồn Vietcombank công ty tháng này", default);
        Assert.Equal("clarify", localCf.Kind);

        // Exact valid combined filters work and preserve both filters
        var validCompare = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "So sánh chi ví Vietcombank mục đích Ăn uống 01-05/11 và 06-11/11", default);
        Assert.Equal("compare", validCompare.Kind);
        Assert.Equal(vcb, validCompare.Compare!.SourceWalletId);
        Assert.Equal(food, validCompare.Compare.PurposeWalletId);

        // Generic balance question without a wallet name ("Ví còn bao nhiêu?") returns answer for active wallets, not clarify
        var genericBalance = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(), "Ví còn bao nhiêu?", default);
        Assert.Equal("answer", genericBalance.Kind);
        Assert.Contains("1.500.000", genericBalance.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Round3_2_U505_ExplicitUserMonthOverridesWrongGeminiPeriodAndValidOpenPeriodApplies()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var openNov = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1));
        h.Planning.SetOpenPeriod(
            UserA,
            openNov,
            confirmedBalance: 1_000_000,
            availableVnd: 200_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(food, 300_000, 100_000, 200_000)]);

        var fakeAi = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult(
                "budget",
                PurposeOrGoalHint: "Ăn uống",
                FirstFrom: new DateOnly(2026, 11, 1),
                FirstTo: new DateOnly(2026, 11, 30))
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        // User asks for 11/2025 while Gemini stub falsely returns open 11/2026 -> must NOT open U302 for 11/2026!
        var priorYearRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách tháng 11/2025 cho Ăn uống", default);
        Assert.Equal("suggestion", priorYearRes.Kind);
        Assert.False(priorYearRes.Suggestion!.CanApply);
        Assert.Null(priorYearRes.Suggestion.SuggestedAmountVnd);
        Assert.NotEqual(openNov.Id, priorYearRes.Suggestion.PeriodId);
        Assert.Equal(new DateOnly(2025, 11, 1), priorYearRes.Suggestion.PeriodStart);
        Assert.Contains("2025", priorYearRes.Message, StringComparison.Ordinal);

        // Valid open period keeps U302 apply flow
        var validOpenRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Gợi ý ngân sách tháng 11/2026 cho Ăn uống", default);
        Assert.Equal("suggestion", validOpenRes.Kind);
        Assert.True(validOpenRes.Suggestion!.CanApply);
        Assert.Equal(openNov.Id, validOpenRes.Suggestion.PeriodId);
        Assert.Equal(200_000L, validOpenRes.Suggestion.SuggestedAmountVnd);
    }

    [Fact]
    public async Task Round3_3_U502_ReplayWhenAllSavedCandidatesArchivedPromptsActiveChoiceWithoutQuotaOrFallback()
    {
        var h = new TestHarness();
        var bankA = h.Ledger.AddSourceWallet(UserA, "VIB Card", 1_000_000, "bank");
        var bankB = h.Ledger.AddSourceWallet(UserA, "ACB Card", 800_000, "bank");
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 300_000, "cash");

        var fakeAi = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult("transaction", 80_000, true, new DateOnly(2026, 11, 23), "mua vé", "ngân hàng")
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        var reqId = Guid.NewGuid();
        var first = await assistant.QueryAsync(UserA, reqId, "chi 80k quẹt thẻ mua vé", default);
        Assert.Equal("draft", first.Kind);
        Assert.Equal(2, first.Draft!.CandidateSourceWallets?.Count);

        h.Ledger.ArchiveSourceWallet(bankA);
        h.Ledger.ArchiveSourceWallet(bankB);

        var replay = await assistant.QueryAsync(UserA, reqId, "chi 80k quẹt thẻ mua vé", default);
        Assert.Equal("draft", replay.Kind);
        Assert.Equal(first.Draft.Id, replay.Draft!.Id);
        Assert.Null(replay.Draft.TransactionId);
        Assert.Null(replay.Draft.SourceWalletId);
        Assert.Empty(replay.Draft.CandidateSourceWallets ?? []);
        Assert.Contains("ví nguồn", replay.Draft.MissingFields ?? []);
        Assert.Contains("không còn khả dụng", replay.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("chọn", replay.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(1, replay.UsageToday);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(UserA, default));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task R2_BE_04_ReplayClearsUnavailableTargetsAndOffersReplacementSource(bool hasGoal)
    {
        var h = new TestHarness();
        var source = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 500_000, "cash");
        var replacement = h.Ledger.AddSourceWallet(UserA, "ACB", 500_000, "bank");
        var inactivePurpose = h.Ledger.AddPurposeWallet(UserA, "Du lịch", false);
        var requestId = Guid.NewGuid();
        const string text = "Chi 50k từ ví Tiền mặt";
        var first = await h.Assistant.QueryAsync(UserA, requestId, text);
        Assert.Equal(source, first.Draft!.SourceWalletId);
        var saved = await h.Drafts.FindDraftAsync(UserA, first.Draft.Id, default);
        saved!.PurposeWalletId = hasGoal ? null : inactivePurpose;
        saved.GoalId = hasGoal ? Guid.NewGuid() : null;
        h.Ledger.ArchiveSourceWallet(source);

        var replay = await h.Assistant.QueryAsync(UserA, requestId, text);

        Assert.Equal(first.Draft.Id, replay.Draft!.Id);
        Assert.Null(replay.Draft.PurposeWalletId);
        Assert.Null(replay.Draft.GoalId);
        Assert.Null(replay.Draft.SourceWalletId);
        Assert.Contains("ví nguồn", replay.Draft.MissingFields!);
        Assert.Equal(replacement, Assert.Single(replay.Draft.CandidateSourceWallets!).Id);
        Assert.Equal(1, replay.UsageToday);
    }

    [Fact]
    public async Task R2_BE_06_QueryPreservesArchivedWalletAndPausedPurposeInHistoricalReports()
    {
        var h = new TestHarness();
        var source = h.Ledger.AddSourceWallet(UserA, "Thẻ cũ", 500_000, "bank");
        var purpose = h.Ledger.AddPurposeWallet(UserA, "Du lịch", false);
        h.Ledger.SeedEntry(UserA, source, purpose, null, 50_000, true,
            new DateTimeOffset(2026, 10, 12, 4, 0, 0, TimeSpan.Zero), null);
        h.Ledger.SeedEntry(UserA, source, purpose, null, 80_000, true,
            new DateTimeOffset(2026, 11, 12, 4, 0, 0, TimeSpan.Zero), null);
        h.Ledger.ArchiveSourceWallet(source);

        var cashflow = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(),
            "Tổng chi mục đích Du lịch tháng trước");

        Assert.Equal("answer", cashflow.Kind);
        Assert.Equal(50_000, cashflow.Answer!.TotalExpenseVnd);
        Assert.Contains("Du lịch", cashflow.Answer.ScopeLabel);

        var comparison = await h.Assistant.QueryAsync(UserA, Guid.NewGuid(),
            "So sánh chi ví Thẻ cũ tháng trước và tháng này");
        var direct = await h.Assistant.CompareAsync(UserA, Guid.NewGuid(),
            new DateOnly(2026, 10, 1), new DateOnly(2026, 10, 31),
            new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 23), source, null);
        Assert.Equal("compare", comparison.Kind);
        Assert.Equal(direct.Compare!.ScopeLabel, comparison.Compare!.ScopeLabel);
        Assert.Contains("Thẻ cũ", comparison.Compare.ScopeLabel);
        var group = Assert.Single(comparison.Compare.Contributions);
        Assert.Equal("Du lịch", group.Name);
        Assert.Equal(50_000, group.FirstPeriodVnd);
        Assert.Equal(80_000, group.SecondPeriodVnd);
    }

    [Fact]
    public async Task Round3_4_U503U505_SingleSourceOfTruthRejectsAllGeminiFinancialTextAndRebuildsStoredReplay()
    {
        var h = new TestHarness();
        var cash = h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_500_000, "cash");
        var food = h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        h.Ledger.SeedEntry(UserA, cash, null, null, 500_000, false, new DateTimeOffset(2026, 11, 10, 9, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(UserA, cash, food, null, 200_000, true, new DateTimeOffset(2026, 11, 10, 12, 0, 0, TimeSpan.FromHours(7)), null);

        var fakeAi = new ContradictingAiStub();
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        // 1) Synonymous phrasing ("tiền vào 200.000 ₫, tiền ra 500.000 ₫") that bypasses slot regexes MUST NOT appear in answer
        var reqSwap = Guid.NewGuid();
        fakeAi.NextIntent = new PumiAiIntentResult("cashflow", FirstFrom: new DateOnly(2026, 11, 10), FirstTo: new DateOnly(2026, 11, 10));
        fakeAi.NextNarration = "Từ 10/11/2026–10/11/2026: tiền vào 200.000 ₫, tiền ra 500.000 ₫.";
        var cfRes = await assistant.QueryAsync(UserA, reqSwap, "Tổng thu chi ngày 10/11", default);
        Assert.Contains("Tổng thu 500.000", cfRes.Message, StringComparison.Ordinal);
        Assert.Contains("tổng chi 200.000", cfRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("tiền vào 200.000", cfRes.Message, StringComparison.OrdinalIgnoreCase);

        // 2) Wrong period date string from Gemini stub ("01/10/2026–05/10/2026") MUST NOT appear in answer
        fakeAi.NextNarration = "Kỳ 01/10/2026–05/10/2026: Tổng thu 500.000 ₫, tổng chi 200.000 ₫.";
        var wrongPeriodRes = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi ngày 10/11/2026", default);
        Assert.Contains("10/11/2026", wrongPeriodRes.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("01/10/2026", wrongPeriodRes.Message, StringComparison.Ordinal);

        // 3) Replaying a stored interaction rebuilds authoritative message from its typed backend payload
        var poisonedReqId = Guid.NewGuid();
        var poisonedPayload = cfRes.Answer!;
        var poisonedResp = new PumiAssistantResponse("answer", "tiền vào 200.000 ₫, tiền ra 500.000 ₫.", 0, Answer: poisonedPayload);
        await h.Drafts.AddInteractionAsync(
            PumiInteraction.Create(
                UserA,
                poisonedReqId,
                PumiInteractionKind.CashflowQuery,
                Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("query:tổng thu chi ngày 10/11 replay"))),
                "Tổng thu chi ngày 10/11 replay",
                JsonSerializer.Serialize(poisonedResp, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                new DateOnly(2026, 11, 23),
                h.Clock.GetUtcNow()),
            default);

        var replay = await assistant.QueryAsync(UserA, poisonedReqId, "Tổng thu chi ngày 10/11 replay", default);
        Assert.Contains("Tổng thu 500.000", replay.Message, StringComparison.Ordinal);
        Assert.Contains("tổng chi 200.000", replay.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("tiền vào 200.000", replay.Message, StringComparison.OrdinalIgnoreCase);
    }

    private sealed class StubReceiptRecognizer(ReceiptRecognition result) : IReceiptRecognizer
    {
        public Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct) =>
            Task.FromResult(result);
    }

    private sealed class InMemoryUnitOfWork(Func<Action>? beginSnapshot = null) : IUnitOfWork
    {
        private readonly SemaphoreSlim _txLock = new(1, 1);

        public Task ExecuteInTransactionAsync(Func<CancellationToken, Task> operation, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default) =>
            ExecuteInTransactionAsync(async token => { await operation(token); return true; }, isolationLevel, ct);

        public async Task<T> ExecuteInTransactionAsync<T>(Func<CancellationToken, Task<T>> operation, IsolationLevel isolationLevel = IsolationLevel.ReadCommitted, CancellationToken ct = default)
        {
            await _txLock.WaitAsync(ct);
            var rollback = beginSnapshot?.Invoke();
            try
            {
                return await operation(ct);
            }
            catch
            {
                rollback?.Invoke();
                throw;
            }
            finally
            {
                _txLock.Release();
            }
        }

        public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = 0, CancellationToken ct = default) => Task.CompletedTask;
        public Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default) => Task.CompletedTask;
    }

    internal sealed class InMemoryDraftStore : IDraftStore
    {
        private readonly List<Draft> _items = [];
        private readonly List<Draft> _pending = [];
        private readonly List<PumiInteraction> _interactions = [];
        private readonly List<PumiInteraction> _pendingInteractions = [];

        // Replay lookups run before the quota gate. Protect pending and saved rows as one snapshot.
        private readonly Lock _sync = new();

        public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult(_items.Concat(_pending).SingleOrDefault(x => x.UserId == userId && x.Id == draftId));
            }
        }

        public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult(_items.Concat(_pending).SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
            }
        }

        public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult(_items.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
            }
        }

        public Task AddDraftAsync(Draft draft, CancellationToken ct)
        {
            lock (_sync)
            {
                _pending.Add(draft);
            }
            return Task.CompletedTask;
        }

        public Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult(_interactions.Concat(_pendingInteractions).SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
            }
        }

        public Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult(_interactions.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
            }
        }

        public Task<IReadOnlyList<PumiInteraction>> ListConversationAsync(
            Guid userId, Guid conversationId, DateTimeOffset since, int take, CancellationToken ct)
        {
            lock (_sync)
            {
                return Task.FromResult<IReadOnlyList<PumiInteraction>>(
                    [.. _interactions.Where(x => x.UserId == userId && x.ConversationId == conversationId && x.CreatedAt >= since)
                        .OrderBy(x => x.CreatedAt).TakeLast(take)]);
            }
        }

        public Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct) => throw new NotSupportedException();

        public PumiStyle? Style { get; private set; }

        public Task<PumiStyle?> FindStyleAsync(Guid userId, CancellationToken ct) => Task.FromResult(Style);

        public Task SaveStyleAsync(Guid userId, PumiStyle style, CancellationToken ct)
        {
            Style = style;
            return Task.CompletedTask;
        }

        public Task AddInteractionAsync(PumiInteraction interaction, CancellationToken ct)
        {
            lock (_sync)
            {
                _pendingInteractions.Add(interaction);
            }
            return Task.CompletedTask;
        }

        public Task SaveChangesAsync(CancellationToken ct)
        {
            lock (_sync)
            {
                _items.AddRange(_pending);
                _pending.Clear();
                _interactions.AddRange(_pendingInteractions);
                _pendingInteractions.Clear();
            }
            return Task.CompletedTask;
        }
    }

    internal sealed class InMemoryLedgerFake : ILedgerQueryFacade, ILedgerCommandFacade
    {
        public List<(DateOnly StartOn, DateOnly EndOnExclusive)> ReportWindows { get; } = [];
        private readonly List<(Guid UserId, WalletSummary Wallet)> _wallets = [];
        private readonly List<(Guid UserId, PurposeSummary Purpose)> _purposes = [];
        private readonly List<(Guid UserId, EntrySummary Entry)> _entries = [];

        public (List<(Guid, WalletSummary)> Wallets, List<(Guid, EntrySummary)> Entries) Snapshot() =>
            ([.. _wallets], [.. _entries]);

        public void Restore((List<(Guid, WalletSummary)> Wallets, List<(Guid, EntrySummary)> Entries) snapshot)
        {
            _wallets.Clear();
            _wallets.AddRange(snapshot.Wallets);
            _entries.Clear();
            _entries.AddRange(snapshot.Entries);
        }

        public Guid AddSourceWallet(Guid userId, string name, long balance, string type, string? provider = null, bool awaitingReconciliation = false, DateTimeOffset? balanceConfirmedAt = null, long? confirmedBalanceVnd = null)
        {
            var id = Guid.NewGuid();
            _wallets.Add((userId, new WalletSummary(id, name, balance, provider, awaitingReconciliation, provider is null ? null : "acc", type, "#00583B", type, balanceConfirmedAt, ConfirmedBalanceVnd: confirmedBalanceVnd)));
            return id;
        }

        public Guid AddPurposeWallet(Guid userId, string name, bool active)
        {
            var id = Guid.NewGuid();
            _purposes.Add((userId, new PurposeSummary(id, name, active)));
            return id;
        }

        public void SeedEntry(Guid userId, Guid walletId, Guid? purposeId, Guid? goalId, long amount, bool isExpense, DateTimeOffset occurredAt, Guid? transferId) =>
            _entries.Add((userId, new EntrySummary(Guid.NewGuid(), walletId, purposeId, amount, isExpense, occurredAt, "seed", null, true, transferId, goalId)));

        public void ArchiveSourceWallet(Guid walletId)
        {
            var idx = _wallets.FindIndex(x => x.Wallet.Id == walletId);
            if (idx >= 0)
            {
                _wallets[idx] = (_wallets[idx].UserId, _wallets[idx].Wallet with { ArchivedAt = DateTimeOffset.UtcNow });
            }
        }

        public long GetBalance(Guid walletId) => _wallets.Single(x => x.Wallet.Id == walletId).Wallet.BalanceVnd;
        public IReadOnlyList<EntrySummary> EntriesFor(Guid userId) => _entries.Where(x => x.UserId == userId).Select(x => x.Entry).ToArray();

        public Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(_wallets.Where(x => x.UserId == userId).Sum(x => x.Wallet.BalanceVnd));
        public Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult(new Dictionary<Guid, long>());
        public Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0);
        /// <summary>Provides owned goal expense identifiers for Planning notification evaluation.</summary>
        public Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([]);
        public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) =>
            Task.FromResult(_purposes.Any(x => x.UserId == userId && x.Purpose.Id == purposeId && x.Purpose.IsActive));
        public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(_wallets.Any(x => x.UserId == userId && x.Wallet.Provider is null));
        public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) =>
            Task.FromResult(_wallets.Any(x => x.UserId == userId && x.Wallet.Id == walletId));
        public Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) =>
            Task.FromResult(_entries.Single(x => x.UserId == userId && x.Entry.Id == entryId).Entry);
        public Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<WalletSummary>>(_wallets.Where(x => x.UserId == userId).Select(x => x.Wallet).ToArray());
        public Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<PurposeSummary>>(_purposes.Where(x => x.UserId == userId).Select(x => x.Purpose).ToArray());
        public Task<IReadOnlyList<DailySpending>> GetDailySpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailySpending>>(
            [
                .. _entries.Where(x => x.UserId == userId && !x.Entry.TransferId.HasValue).Select(x => x.Entry)
                    .GroupBy(e => (Day: DateOnly.FromDateTime(e.OccurredAt.ToOffset(TimeSpan.FromHours(7)).Date), e.SourceWalletId, e.PurposeWalletId, e.GoalId, e.IsExpense))
                    .Where(g => g.Key.Day >= startOn && g.Key.Day < endOnExclusive)
                    .Select(g => new DailySpending(g.Key.Day, g.Key.SourceWalletId, g.Key.PurposeWalletId, g.Key.GoalId, g.Key.IsExpense,
                        g.Sum(e => e.AmountVnd), g.Count(), g.Max(e => e.AmountVnd)))
            ]);

        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, Guid? sourceWalletId = null, Guid? purposeWalletId = null, CancellationToken ct = default)
        {
            ReportWindows.Add((startOn, endOnExclusive));
            var offset = TimeSpan.FromHours(7);
            var from = new DateTimeOffset(startOn.ToDateTime(TimeOnly.MinValue), offset);
            var until = new DateTimeOffset(endOnExclusive.ToDateTime(TimeOnly.MinValue), offset);
            var groups = _entries
                .Where(x => x.UserId == userId && !x.Entry.TransferId.HasValue && x.Entry.OccurredAt >= from && x.Entry.OccurredAt < until &&
                            (!sourceWalletId.HasValue || x.Entry.SourceWalletId == sourceWalletId) &&
                            (!purposeWalletId.HasValue || x.Entry.PurposeWalletId == purposeWalletId))
                .GroupBy(x => (x.Entry.PurposeWalletId, x.Entry.GoalId, x.Entry.IsExpense))
                .Select(g => new SpendingGroup(g.Key.PurposeWalletId, g.Key.GoalId, g.Key.IsExpense, g.Sum(x => x.Entry.AmountVnd), g.Count()))
                .ToArray();
            return Task.FromResult<IReadOnlyList<SpendingGroup>>(groups);
        }

        public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) => Task.CompletedTask;
        public Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand cmd, CancellationToken ct = default)
        {
            var idx = _wallets.FindIndex(x => x.UserId == cmd.UserId && x.Wallet.Id == cmd.SourceWalletId);
            var current = _wallets[idx].Wallet;
            var delta = cmd.IsExpense ? -cmd.AmountVnd : cmd.AmountVnd;
            _wallets[idx] = (cmd.UserId, current with { BalanceVnd = current.BalanceVnd + delta });
            var entry = new EntrySummary(Guid.NewGuid(), cmd.SourceWalletId, cmd.PurposeWalletId, cmd.AmountVnd, cmd.IsExpense, cmd.OccurredAt, cmd.Note, null, true, null, cmd.GoalId);
            _entries.Add((cmd.UserId, entry));
            return Task.FromResult(entry);
        }
        public Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<EntrySummary>> SearchEntriesAsync(
            Guid userId,
            DateOnly startOn,
            DateOnly endOnExclusive,
            string? keyword = null,
            Guid? sourceWalletId = null,
            Guid? purposeWalletId = null,
            bool? isExpense = null,
            long? minAmountVnd = null,
            long? maxAmountVnd = null,
            int limit = 20,
            CancellationToken ct = default,
            bool? isClassified = null)
        {
            var fromUtc = new DateTimeOffset(startOn.ToDateTime(TimeOnly.MinValue), Pumo.Shared.BusinessCalendar.Offset);
            var untilUtc = new DateTimeOffset(endOnExclusive.ToDateTime(TimeOnly.MinValue), Pumo.Shared.BusinessCalendar.Offset);
            var query = _entries
                .Where(x => x.UserId == userId && x.Entry.TransferId is null &&
                            x.Entry.OccurredAt >= fromUtc && x.Entry.OccurredAt < untilUtc)
                .Select(x => x.Entry);
            if (sourceWalletId.HasValue)
                query = query.Where(e => e.SourceWalletId == sourceWalletId.Value);
            if (purposeWalletId.HasValue)
                query = query.Where(e => e.PurposeWalletId == purposeWalletId.Value);
            if (isExpense.HasValue)
                query = query.Where(e => e.IsExpense == isExpense.Value);
            if (isClassified.HasValue)
                query = query.Where(e => e.IsClassified == isClassified.Value);
            if (minAmountVnd.HasValue)
                query = query.Where(e => e.AmountVnd >= minAmountVnd.Value);
            if (maxAmountVnd.HasValue)
                query = query.Where(e => e.AmountVnd <= maxAmountVnd.Value);
            if (!string.IsNullOrWhiteSpace(keyword))
                query = query.Where(e => e.Note?.Contains(keyword.Trim(), StringComparison.OrdinalIgnoreCase) == true);
            IReadOnlyList<EntrySummary> result = query
                .OrderByDescending(e => e.OccurredAt)
                .ThenByDescending(e => e.Id)
                .Take(Math.Clamp(limit, 1, 20))
                .ToArray();
            return Task.FromResult(result);
        }
        public Task<EntrySummary> ClassifyInTransactionAsync(Guid userId, Guid entryId, Guid? purposeId, CancellationToken ct = default, string? note = null) => throw new NotImplementedException();
        public Task AdjustManualGoalExpenseInTransactionAsync(Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default, Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => throw new NotImplementedException();
    }

    internal sealed class InMemoryPlanningFake : IPlanningQueryFacade, IPlanningCommandFacade
    {
        private readonly List<(Guid UserId, GoalSummary Goal)> _goals = [];
        private readonly List<(Guid UserId, PeriodSummary Period)> _periods = [];
        private readonly Dictionary<Guid, PlanningBudgetOverview> _overviews = [];
        public bool ThrowOnNextGoalApply { get; set; }

        public void AddClosedPeriod(Guid userId, PeriodSummary period) =>
            _periods.Add((userId, period));

        public List<(Guid, GoalSummary)> Snapshot() => [.. _goals];

        public void Restore(List<(Guid, GoalSummary)> snapshot)
        {
            _goals.Clear();
            _goals.AddRange(snapshot);
        }

        public Guid AddGoal(Guid userId, string name, long target, long saved)
        {
            var id = Guid.NewGuid();
            _goals.Add((userId, new GoalSummary(id, name, target, saved, 0, "active")));
            return id;
        }

        public GoalSummary? GetGoal(Guid goalId) => _goals.SingleOrDefault(x => x.Goal.Id == goalId).Goal;

        public void SetOpenPeriod(Guid userId, PeriodSummary period, long confirmedBalance, long availableVnd, long shortfallVnd, IReadOnlyList<BudgetLine> lines)
        {
            _periods.RemoveAll(x => x.UserId == userId && x.Period.Id == period.Id);
            _periods.Add((userId, period));
            var budget = new BudgetSummary(period.Id, period.StartOn, period.EndOnExclusive, confirmedBalance, availableVnd, shortfallVnd, lines);
            var userPeriods = _periods.Where(x => x.UserId == userId).Select(x => x.Period).ToArray();
            _overviews[userId] = new PlanningBudgetOverview(period, budget, null, _goals.Where(x => x.UserId == userId).Select(x => x.Goal).ToArray(), userPeriods);
        }

        public void SetLatestPlan(Guid userId, BudgetPlan plan) =>
            _overviews[userId] = _overviews[userId] with { LatestPlan = plan };

        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
            Task.FromResult(_goals.Any(x => x.UserId == userId && x.Goal.Id == goalId && x.Goal.Status == "active"));

        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<GoalSummary>>(_goals.Where(x => x.UserId == userId).Select(x => x.Goal).ToArray());

        public Task<IReadOnlyList<Guid>> ListPeriodOwnersAsync(DateOnly today, DateOnly endsAfter, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<Guid>>([.. _periods.Where(p => p.Period.StartOn <= today && p.Period.EndOnExclusive > endsAfter).Select(p => p.UserId).Distinct()]);

        public Task<PlanningBudgetOverview> GetBudgetOverviewAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(_overviews.TryGetValue(userId, out var overview)
                ? overview
                : new PlanningBudgetOverview(null, null, null, _goals.Where(x => x.UserId == userId).Select(x => x.Goal).ToArray()));

        public Task<GoalExpenseSummary> ApplyGoalExpenseInTransactionAsync(Guid userId, Guid goalId, Guid transactionId, long amountVnd, CancellationToken ct = default)
        {
            if (ThrowOnNextGoalApply)
            {
                throw new InvalidOperationException("Simulated Planning failure for rollback verification.");
            }

            var idx = _goals.FindIndex(x => x.UserId == userId && x.Goal.Id == goalId);
            var goal = _goals[idx].Goal;
            var fromSaved = Math.Min(goal.SavedVnd, amountVnd);
            var topup = amountVnd - fromSaved;
            _goals[idx] = (userId, goal with { SavedVnd = goal.SavedVnd - fromSaved, SpentVnd = goal.SpentVnd + amountVnd });
            return Task.FromResult(new GoalExpenseSummary(transactionId, goalId, fromSaved, topup));
        }
    }

    private sealed class ContradictingAiStub : IPumiAssistantAi
    {
        public PumiAiInterpretRequest? LastInterpret { get; private set; }
        public PumiAiIntentResult NextIntent { get; set; } = new("clarify");
        public string NextNarration { get; set; } = "";

        public Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct)
        {
            LastInterpret = request;
            return Task.FromResult(NextIntent);
        }
    }

    private static readonly byte[] SampleReceiptPng = [1, 2, 3, 4];
    private static readonly byte[] AlternateReceiptPng = [5, 6, 7, 8];
    private static readonly byte[] OverQuotaReceiptPng = [9, 9, 9];

    [Fact]
    public async Task NFR07_RejectedReceiptConsumesOneQuotaReplaysWithoutAiAndConcurrentBurstCannotExceedFifteen()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 500_000, "cash");

        var failingCalls = 0;
        var unreadableReceipts = new CallbackReceiptRecognizer((_, _, _) =>
        {
            Interlocked.Increment(ref failingCalls);
            throw new DraftRuleException("Không đọc được một hóa đơn rõ ràng. Vui lòng chọn ảnh rõ hơn hoặc nhập thủ công.");
        });

        var reqId = Guid.NewGuid();
        var err1 = await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeReceiptAsync(user, reqId, "image/png", SampleReceiptPng, unreadableReceipts, default));
        Assert.Contains("Không đọc được", err1.Message, StringComparison.Ordinal);
        Assert.Equal(1, failingCalls);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(user, default));

        var err2 = await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeReceiptAsync(user, reqId, "image/png", SampleReceiptPng, unreadableReceipts, default));
        Assert.Equal(err1.Message, err2.Message);
        Assert.Equal(1, failingCalls);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(user, default));

        for (var i = 0; i < 13; i++)
        {
            var payload = new[] { (byte)i };
            await Assert.ThrowsAsync<DraftRuleException>(() =>
                h.DraftWorkflow.RecognizeReceiptAsync(user, Guid.NewGuid(), "image/png", payload, unreadableReceipts, default));
        }

        Assert.Equal(14, await h.DraftService.CountTodayAsync(user, default));
        Assert.Equal(14, failingCalls);

        var aiCalls = 0;
        var slowAi = new DelayedAiStub(async ct =>
        {
            Interlocked.Increment(ref aiCalls);
            await Task.Delay(15, ct);
            return new PumiAiIntentResult("balance", SourceWalletHint: "Tiền mặt");
        });
        var gatedAssistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, slowAi);

        var burstTasks = Enumerable.Range(0, 12)
            .Select(i => Task.Run(async () =>
            {
                try
                {
                    await gatedAssistant.QueryAsync(user, Guid.NewGuid(), $"Ví Tiền mặt còn bao nhiêu? #{i}", default);
                    return true;
                }
                catch (DraftRuleException)
                {
                    return false;
                }
            }))
            .ToArray();

        var outcomes = await Task.WhenAll(burstTasks);
        Assert.Equal(1, outcomes.Count(ok => ok));
        Assert.Equal(11, outcomes.Count(ok => !ok));
        Assert.Equal(1, aiCalls);
        Assert.Equal(15, await h.DraftService.CountTodayAsync(user, default));

        await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeReceiptAsync(user, Guid.NewGuid(), "image/png", OverQuotaReceiptPng, unreadableReceipts, default));
        Assert.Equal(14, failingCalls);
    }

    [Fact]
    public async Task NFR07_RejectedRequestIdReusedWithDifferentContentIsRejectedWithoutConsumingQuota()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 500_000, "cash");

        var calls = 0;
        var unreadableReceipts = new CallbackReceiptRecognizer((_, _, _) =>
        {
            Interlocked.Increment(ref calls);
            throw new DraftRuleException("Không đọc được một hóa đơn rõ ràng. Vui lòng chọn ảnh rõ hơn hoặc nhập thủ công.");
        });

        var reqId = Guid.NewGuid();
        await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeReceiptAsync(user, reqId, "image/png", SampleReceiptPng, unreadableReceipts, default));
        Assert.Equal(1, calls);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(user, default));

        var mismatch = await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeReceiptAsync(user, reqId, "image/png", AlternateReceiptPng, unreadableReceipts, default));
        Assert.Contains("Mã yêu cầu đã được dùng với nội dung khác.", mismatch.Message, StringComparison.Ordinal);
        Assert.Equal(1, calls);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(user, default));
    }

    [Fact]
    public async Task NFR07_QuotaGateCountsEachUserIndependently()
    {
        var h = new TestHarness();
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();
        h.Ledger.AddSourceWallet(userA, "Tiền mặt", 500_000, "cash");
        h.Ledger.AddSourceWallet(userB, "Tiền mặt", 500_000, "cash");

        var unreadableReceipts = new CallbackReceiptRecognizer((_, _, _) =>
            throw new DraftRuleException("Không đọc được một hóa đơn rõ ràng."));

        for (var i = 0; i < 13; i++)
        {
            await Assert.ThrowsAsync<DraftRuleException>(() =>
                h.DraftWorkflow.RecognizeReceiptAsync(userA, Guid.NewGuid(), "image/png", [(byte)(i + 1)], unreadableReceipts, default));
        }

        await h.Assistant.QueryAsync(userA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default);
        await h.Assistant.QueryAsync(userA, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu?", default);
        Assert.Equal(15, await h.DraftService.CountTodayAsync(userA, default));

        var userBTasks = Enumerable.Range(0, 5)
            .Select(i => Task.Run(() => h.Assistant.QueryAsync(userB, Guid.NewGuid(), $"Ví Tiền mặt còn bao nhiêu? #{i}", default)))
            .ToArray();

        var results = await Task.WhenAll(userBTasks);
        Assert.Equal(5, results.Length);
        Assert.All(results, r => Assert.Equal("answer", r.Kind));
        Assert.Equal(5, await h.DraftService.CountTodayAsync(userB, default));
        Assert.Equal(15, await h.DraftService.CountTodayAsync(userA, default));
    }

    [Fact]
    public async Task NFR07_CancelledWaiterReleasesQuotaGate()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 500_000, "cash");

        var enteredFirst = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseFirst = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var callIndex = 0;

        var blockingAi = new DelayedAiStub(async ct =>
        {
            var idx = Interlocked.Increment(ref callIndex);
            if (idx == 1)
            {
                enteredFirst.TrySetResult();
                await releaseFirst.Task.WaitAsync(ct);
            }

            return new PumiAiIntentResult("balance", SourceWalletHint: "Tiền mặt");
        });

        var gatedAssistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, blockingAi);

        var req1Task = Task.Run(() => gatedAssistant.QueryAsync(user, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu? 1", default));
        await enteredFirst.Task.WaitAsync(TimeSpan.FromSeconds(5));

        using var cts = new CancellationTokenSource();
        var req2Task = Task.Run(() => gatedAssistant.QueryAsync(user, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu? 2", cts.Token));
        await Task.Delay(50);
        cts.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => req2Task);

        releaseFirst.TrySetResult();
        await req1Task.WaitAsync(TimeSpan.FromSeconds(5));

        var req3Task = gatedAssistant.QueryAsync(user, Guid.NewGuid(), "Ví Tiền mặt còn bao nhiêu? 3", default);
        var completed = await Task.WhenAny(req3Task, Task.Delay(TimeSpan.FromSeconds(5)));
        Assert.Same(req3Task, completed);
        Assert.Equal("answer", (await req3Task).Kind);
    }

    [Fact]
    public async Task TextDraftRejectsNonFinancialSentenceAndKeepsDateAndNote()
    {
        var h = new TestHarness();
        h.Clock.Advance(TimeSpan.FromDays(1)); // 2026-11-24
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 500_000, "cash");

        var error = await Assert.ThrowsAsync<DraftRuleException>(() =>
            h.DraftWorkflow.RecognizeAsync(user, Guid.NewGuid(), "Hôm nay thời tiết thế nào?", default));
        Assert.Equal("Pumi chưa nhận ra giao dịch trong câu này. Hãy nêu số tiền hoặc nhập thủ công.", error.Message);
        Assert.Equal(1, await h.DraftService.CountTodayAsync(user, default));

        var valid = await h.DraftWorkflow.RecognizeAsync(user, Guid.NewGuid(), "Chi 85k ăn phở ngày 10/11/2026", default);
        Assert.Equal(85_000L, valid.AmountVnd);
        Assert.True(valid.IsExpense);
        Assert.Equal(new DateOnly(2026, 11, 10), valid.OccurredDate);
        Assert.Contains("ăn phở", valid.Note ?? "", StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task U503_U504_ReversedInvalidOrFutureDatesReturnClarify_SingleDateQueriesExactDay_AndFeb29RespectsTimeProviderYear()
    {
        var h = new TestHarness();
        h.Clock.Advance(TimeSpan.FromDays(1)); // 2026-11-24
        var user = Guid.NewGuid();
        var cash = h.Ledger.AddSourceWallet(user, "Tiền mặt", 2_000_000, "cash");
        var food = h.Ledger.AddPurposeWallet(user, "Ăn uống", true);

        h.Ledger.SeedEntry(user, cash, food, null, 120_000, true, new DateTimeOffset(2026, 11, 10, 10, 0, 0, TimeSpan.FromHours(7)), null);
        h.Ledger.SeedEntry(user, cash, food, null, 300_000, true, new DateTimeOffset(2026, 11, 11, 10, 0, 0, TimeSpan.FromHours(7)), null);

        var reversed = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Tổng thu chi từ 20/11/2026 đến 05/11/2026", default);
        Assert.Equal("clarify", reversed.Kind);
        Assert.Contains("Khoảng thời gian thống kê không hợp lệ", reversed.Message, StringComparison.Ordinal);

        var future = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Tổng thu chi ngày 31/12/2099", default);
        Assert.Equal("clarify", future.Kind);

        var singleDay = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Tổng thu chi ngày 10/11/2026", default);
        Assert.Equal("answer", singleDay.Kind);
        Assert.Equal(new DateOnly(2026, 11, 10), singleDay.Answer!.StartOn);
        Assert.Equal(new DateOnly(2026, 11, 10), singleDay.Answer.EndOnInclusive);
        Assert.Equal(120_000L, singleDay.Answer.TotalExpenseVnd);

        var feb29 = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Tổng thu chi từ 01/02 đến 29/02", default);
        Assert.Equal("clarify", feb29.Kind);
    }

    [Fact]
    public async Task U503_AllPurposesBalanceQueryReturnsPurposeRemainingOrWarnsWhenNoOpenPeriod()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 5_000_000, "cash");
        var foodId = h.Ledger.AddPurposeWallet(user, "Ăn uống", true);
        var travelId = h.Ledger.AddPurposeWallet(user, "Đi lại", true);

        // A) No open budget period
        var noPeriod = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Các ví mục đích còn lại bao nhiêu?", default);
        Assert.Equal("answer", noPeriod.Kind);
        Assert.True(noPeriod.Answer!.HasUnknownData);
        Assert.Equal(
            "Chưa có kỳ ngân sách đang mở để xác định phần còn lại của các ví mục đích.",
            noPeriod.Answer.UnknownReason);
        Assert.Empty(noPeriod.Answer.Wallets);

        // B) Open budget period with allocations
        var period = new PeriodSummary(Guid.NewGuid(), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1));
        h.Planning.SetOpenPeriod(
            user,
            period,
            confirmedBalance: 5_000_000,
            availableVnd: 4_000_000,
            shortfallVnd: 0,
            lines: [new BudgetLine(foodId, 1_000_000, 200_000, 800_000)]);

        foreach (var prompt in new[] { "Các ví mục đích còn lại bao nhiêu?", "Tất cả hạng mục còn bao nhiêu?" })
        {
            var res = await h.Assistant.QueryAsync(user, Guid.NewGuid(), prompt, default);
            Assert.Equal("answer", res.Kind);
            Assert.Equal(2, res.Answer!.Wallets.Count);
            Assert.All(res.Answer.Wallets, w =>
            {
                Assert.Equal("purpose", w.WalletKind);
                Assert.Null(w.BalanceVnd);
            });
            Assert.DoesNotContain(res.Answer.Wallets, w => w.Name == "Tiền mặt");
            var foodFact = Assert.Single(res.Answer.Wallets, w => w.WalletId == foodId);
            Assert.Equal(800_000L, foodFact.RemainingVnd);
            var travelFact = Assert.Single(res.Answer.Wallets, w => w.WalletId == travelId);
            Assert.Equal(0L, travelFact.RemainingVnd);
        }
    }

    [Fact]
    public async Task U502_ExplicitUnavailableOrPartialWallet_PurposeGoalCollision_AndInternalTransfer_NeverAutoAssignWrongTarget()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        var cashId = h.Ledger.AddSourceWallet(user, "Tiền mặt", 5_000_000, "cash");
        var momoId = h.Ledger.AddSourceWallet(user, "Momo", 1_000_000, "ewallet");
        h.Ledger.ArchiveSourceWallet(momoId);
        var foodId = h.Ledger.AddPurposeWallet(user, "Ăn uống", true);
        h.Ledger.AddPurposeWallet(user, "Ăn uống cuối tuần", false);
        h.Ledger.AddPurposeWallet(user, "Du lịch", true);
        var travelGoalId = h.Planning.AddGoal(user, "Du lịch Đà Lạt", 10_000_000, 1_000_000);

        // (a) Explicit archived wallet "Momo" must NOT silently fall back to single active manual wallet "Tiền mặt"
        var archivedWallet = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Chi 85k ăn uống từ ví Momo", default);
        Assert.Equal("draft", archivedWallet.Kind);
        Assert.Null(archivedWallet.Draft!.SourceWalletId);
        Assert.Contains("ví nguồn", archivedWallet.Draft.MissingFields ?? []);
        Assert.Contains(archivedWallet.Draft.CandidateSourceWallets ?? [], c => c.Id == cashId && c.Name == "Tiền mặt");
        Assert.Equal(foodId, archivedWallet.Draft.PurposeWalletId);

        // (b) Partial wallet name ("Tiền mặt công ty") and paused purpose ("Ăn uống cuối tuần") must NOT match substrings
        var partialAndPaused = await h.Assistant.QueryAsync(
            user, Guid.NewGuid(), "Chi 85k từ ví Tiền mặt công ty vào Ăn uống cuối tuần", default);
        Assert.Equal("draft", partialAndPaused.Kind);
        Assert.Null(partialAndPaused.Draft!.SourceWalletId);
        Assert.Null(partialAndPaused.Draft.PurposeWalletId);
        Assert.Null(partialAndPaused.Draft.GoalId);

        // (c) Purpose "Du lịch" vs Goal "Du lịch Đà Lạt": longest/explicit goal match wins
        var goalCollision = await h.Assistant.QueryAsync(
            user, Guid.NewGuid(), "Chi 500k từ Tiền mặt cho mục tiêu Du lịch Đà Lạt", default);
        Assert.Equal("draft", goalCollision.Kind);
        Assert.Equal(cashId, goalCollision.Draft!.SourceWalletId);
        Assert.Equal(travelGoalId, goalCollision.Draft.GoalId);
        Assert.Null(goalCollision.Draft.PurposeWalletId);

        // (d) Internal transfers return clarify with draft == null
        const string expectedTransferMsg =
            "Câu này là chuyển tiền giữa hai ví. Pumi không tạo nháp cho chuyển nội bộ; hãy dùng chức năng Chuyển tiền nội bộ.";
        foreach (var transferText in new[]
        {
            "Chuyển 500k từ ví Tiền mặt sang ví Phụ",
            "Chuyển trả 500k từ Tiền mặt qua Ngân hàng"
        })
        {
            var res = await h.Assistant.QueryAsync(user, Guid.NewGuid(), transferText, default);
            Assert.Equal("clarify", res.Kind);
            Assert.Null(res.Draft);
            Assert.Equal(expectedTransferMsg, res.Message);
        }

        // (e) Guard runs BEFORE AI stub even if AI returns intent = "transaction"
        var aiStub = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult("transaction", 500_000, true, new DateOnly(2026, 11, 23), "chuyển ví", "Tiền mặt")
        };
        var assistantWithAi = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, aiStub);
        var guarded = await assistantWithAi.QueryAsync(user, Guid.NewGuid(), "Chuyển 500k từ ví Tiền mặt sang ví Phụ", default);
        Assert.Equal("clarify", guarded.Kind);
        Assert.Null(guarded.Draft);
        Assert.Equal(expectedTransferMsg, guarded.Message);
        Assert.Null(aiStub.LastInterpret);
    }

    [Theory]
    [InlineData("Chuyển 200k cho mẹ")]
    [InlineData("Chuyển khoản 200k qua MoMo cho bạn")]
    public async Task U502_TransferWordWithoutFromToStillCreatesExpenseDraft(string text)
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        h.Ledger.AddSourceWallet(user, "Tiền mặt", 1_000_000, "cash");

        var res = await h.Assistant.QueryAsync(user, Guid.NewGuid(), text, default);
        Assert.Equal("draft", res.Kind);
        Assert.Equal(true, res.Draft!.IsExpense);
        Assert.Equal(200_000L, res.Draft.AmountVnd);
    }

    [Fact]
    public async Task U502_SingleManualWalletStillAutoAssignedWhenNoSourceNamed()
    {
        var h = new TestHarness();
        var user = Guid.NewGuid();
        var cashId = h.Ledger.AddSourceWallet(user, "Tiền mặt", 1_000_000, "cash");

        var res = await h.Assistant.QueryAsync(user, Guid.NewGuid(), "Chi 50k ăn sáng", default);
        Assert.Equal("draft", res.Kind);
        Assert.Equal(cashId, res.Draft!.SourceWalletId);
    }

    [Fact]
    public async Task ThisMonthCashflow_IgnoresEndOfMonthAiIntentAndClampsToToday()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");

        var fakeAi = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult(
                "cashflow",
                FirstFrom: new DateOnly(2026, 11, 1),
                FirstTo: new DateOnly(2026, 11, 30))
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        var res = await assistant.QueryAsync(UserA, Guid.NewGuid(), "Tổng thu chi tháng này", default);
        Assert.Equal("answer", res.Kind);
        Assert.Equal(new DateOnly(2026, 11, 1), res.Answer!.StartOn);
        Assert.Equal(new DateOnly(2026, 11, 23), res.Answer.EndOnInclusive);
    }

    [Fact]
    public async Task Clarify_SanitizesAsciiReasonAndOmitsIrrelevantCandidates()
    {
        var h = new TestHarness();
        h.Ledger.AddSourceWallet(UserA, "Tiền mặt", 1_000_000, "cash");
        h.Ledger.AddPurposeWallet(UserA, "Ăn uống", true);

        var fakeAi = new ContradictingAiStub
        {
            NextIntent = new PumiAiIntentResult("clarify", ClarifyReason: "User is asking about capabilities")
        };
        var assistant = new PumiAssistantService(
            h.UnitOfWork, h.Drafts, h.DraftService, new LocalHeuristicTextRecognizer(), h.Ledger, h.Planning, h.Clock, fakeAi);

        var english = await assistant.QueryAsync(UserA, Guid.NewGuid(), "bạn làm được gì", default);
        Assert.Equal("clarify", english.Kind);
        Assert.DoesNotContain("User is asking", english.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Pumi", english.Message, StringComparison.Ordinal);
        Assert.Empty(english.Clarify!.CandidateWallets);
        Assert.Empty(english.Clarify.CandidatePurposes);
        Assert.Empty(english.Clarify.CandidateGoals);

        const string vietnameseReason = "Bạn muốn mình hỗ trợ ghi giao dịch hay xem số dư?";
        fakeAi.NextIntent = new PumiAiIntentResult("clarify", ClarifyReason: vietnameseReason);
        var vietnamese = await assistant.QueryAsync(UserA, Guid.NewGuid(), "cần giúp đỡ", default);
        Assert.Equal("clarify", vietnamese.Kind);
        Assert.Equal(vietnameseReason, vietnamese.Message);
        Assert.Empty(vietnamese.Clarify!.CandidateWallets);
    }

    private sealed class CallbackReceiptRecognizer(
        Func<string, byte[], CancellationToken, Task<ReceiptRecognition>> callback) : IReceiptRecognizer
    {
        public Task<ReceiptRecognition> RecognizeReceiptAsync(string mime, byte[] bytes, CancellationToken ct) =>
            callback(mime, bytes, ct);
    }

    private sealed class DelayedAiStub(Func<CancellationToken, Task<PumiAiIntentResult>> callback) : IPumiAssistantAi
    {
        public Task<PumiAiIntentResult> InterpretAsync(PumiAiInterpretRequest request, CancellationToken ct) =>
            callback(ct);
    }
}
