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
        public InMemoryInteractionStore Interactions { get; } = new();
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
            DraftService = new DraftService(Drafts, new LocalHeuristicTextRecognizer(), Clock, Interactions);
            DraftWorkflow = new DraftWorkflow(UnitOfWork, DraftService, Ledger, Ledger, Planning);
            Assistant = new PumiAssistantService(
                UnitOfWork,
                Drafts,
                Interactions,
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

    private sealed class InMemoryDraftStore : IDraftStore
    {
        private readonly List<Draft> _items = [];
        private readonly List<Draft> _pending = [];

        public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct) =>
            Task.FromResult(_items.Concat(_pending).SingleOrDefault(x => x.UserId == userId && x.Id == draftId));

        public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(_items.Concat(_pending).SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));

        public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(_items.Count(x => x.UserId == userId && x.BusinessDate == businessDate));

        public Task AddDraftAsync(Draft draft, CancellationToken ct)
        {
            _pending.Add(draft);
            return Task.CompletedTask;
        }

        public Task SaveChangesAsync(CancellationToken ct)
        {
            _items.AddRange(_pending);
            _pending.Clear();
            return Task.CompletedTask;
        }
    }

    private sealed class InMemoryInteractionStore : IPumiInteractionStore
    {
        private readonly List<PumiInteraction> _items = [];

        public Task<PumiInteraction?> FindByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
            Task.FromResult(_items.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));

        public Task<int> CountOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
            Task.FromResult(_items.Count(x => x.UserId == userId && x.BusinessDate == businessDate));

        public Task AddAsync(PumiInteraction interaction, CancellationToken ct)
        {
            _items.Add(interaction);
            return Task.CompletedTask;
        }

        public Task SaveChangesAsync(CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class InMemoryLedgerFake : ILedgerQueryFacade, ILedgerCommandFacade
    {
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

        public Guid AddSourceWallet(Guid userId, string name, long balance, string type, string? provider = null, bool awaitingReconciliation = false, DateTimeOffset? balanceConfirmedAt = null)
        {
            var id = Guid.NewGuid();
            _wallets.Add((userId, new WalletSummary(id, name, balance, provider, awaitingReconciliation, provider is null ? null : "acc", type, "#00583B", type, balanceConfirmedAt)));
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
        public Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, Guid? sourceWalletId = null, Guid? purposeWalletId = null, CancellationToken ct = default)
        {
            var offset = TimeSpan.FromHours(7);
            var from = new DateTimeOffset(startOn.ToDateTime(TimeOnly.MinValue), offset);
            var until = new DateTimeOffset(endOnExclusive.ToDateTime(TimeOnly.MinValue), offset);
            var groups = _entries
                .Where(x => x.UserId == userId && !x.Entry.TransferId.HasValue && x.Entry.OccurredAt >= from && x.Entry.OccurredAt < until &&
                            (!sourceWalletId.HasValue || x.Entry.SourceWalletId == sourceWalletId) &&
                            (!purposeWalletId.HasValue || x.Entry.PurposeWalletId == purposeWalletId))
                .GroupBy(x => (x.Entry.PurposeWalletId, x.Entry.GoalId, x.Entry.IsExpense))
                .Select(g => new SpendingGroup(g.Key.PurposeWalletId, g.Key.GoalId, g.Key.IsExpense, g.Sum(x => x.Entry.AmountVnd)))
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
        public Task AdjustManualGoalExpenseInTransactionAsync(Guid userId, Guid entryId, Guid goalId, long amountVnd, bool remove, CancellationToken ct = default, Guid? sourceWalletId = null, DateTimeOffset? occurredAt = null, string? note = null) => throw new NotImplementedException();
    }

    private sealed class InMemoryPlanningFake : IPlanningQueryFacade, IPlanningCommandFacade
    {
        private readonly List<(Guid UserId, GoalSummary Goal)> _goals = [];
        private readonly Dictionary<Guid, PlanningBudgetOverview> _overviews = [];
        public bool ThrowOnNextGoalApply { get; set; }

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
            var budget = new BudgetSummary(period.Id, period.StartOn, period.EndOnExclusive, confirmedBalance, availableVnd, shortfallVnd, lines);
            _overviews[userId] = new PlanningBudgetOverview(period, budget, null, _goals.Where(x => x.UserId == userId).Select(x => x.Goal).ToArray());
        }

        public Task<bool> IsGoalActiveAsync(Guid userId, Guid goalId, CancellationToken ct = default) =>
            Task.FromResult(_goals.Any(x => x.UserId == userId && x.Goal.Id == goalId && x.Goal.Status == "active"));

        public Task<IReadOnlyList<GoalSummary>> ListGoalsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<GoalSummary>>(_goals.Where(x => x.UserId == userId).Select(x => x.Goal).ToArray());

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
}
