// Purpose: Unit-test pure Domain aggregates and cryptographic adapters across bounded contexts in memory.
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Verifies pure domain invariants and password hashing without a database.</summary>
public sealed class DomainModelUnitTests
{
    /// <summary>Verifies matching passwords and rejects incorrect or malformed hashes.</summary>
    [Fact]
    public void Pbkdf2PasswordHasherVerifiesMatchingSecretAndRejectsTamperedInputs()
    {
        var hasher = new Pbkdf2PasswordHasher();
        var hash = hasher.Hash("PumoStrong!2026");

        Assert.True(hasher.Verify(hash, "PumoStrong!2026"));
        Assert.False(hasher.Verify(hash, "WrongPassword!2026"));
        Assert.False(hasher.Verify("not-base64!", "PumoStrong!2026"));
    }

    /// <summary>Verifies manual balance rules and linked balance reconciliation.</summary>
    [Fact]
    public void SourceWalletEnforcesNonnegativeManualBalanceAndReconciliationRules()
    {
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "Cash" };
        wallet.ApplyManualBalanceChange(500_000);
        Assert.Equal(500_000, wallet.BalanceVnd);
        Assert.Throws<LedgerRuleException>(() => wallet.ApplyManualBalanceChange(-600_000));

        var snapshot = new LinkedAccount("acc-1", "VCB", 1_200_000, DateTimeOffset.UtcNow);
        wallet.Link("xepay", snapshot, "bank");
        Assert.Throws<LedgerRuleException>(() => wallet.ApplyManualBalanceChange(100));

        wallet.UpdateBalanceFromMovement(new BankMovement("m1", "acc-1", 50_000, true, 0, snapshot.AsOf.AddMinutes(1), "Zero balance webhook"));
        Assert.True(wallet.AwaitingReconciliation);
        Assert.Equal(1_200_000, wallet.BalanceVnd);

        wallet.ReconcileBalance(new LinkedAccount("acc-1", "VCB", 1_150_000, snapshot.AsOf.AddMinutes(2)));
        Assert.False(wallet.AwaitingReconciliation);
        Assert.Equal(1_150_000, wallet.BalanceVnd);
    }

    /// <summary>Verifies manual expenses accept no target or one target, and income accepts none.</summary>
    [Fact]
    public void ManualEntryAcceptsOptionalExpenseTargetButNeverTwoOrAnyOnIncome()
    {
        var purpose = Guid.NewGuid();
        var goal = Guid.NewGuid();
        Assert.True(LedgerEntry.HasValidManualTarget(true, null, null));
        Assert.True(LedgerEntry.HasValidManualTarget(true, purpose, null));
        Assert.True(LedgerEntry.HasValidManualTarget(true, null, goal));
        Assert.False(LedgerEntry.HasValidManualTarget(true, purpose, goal));
        Assert.True(LedgerEntry.HasValidManualTarget(false, null, null));
        Assert.False(LedgerEntry.HasValidManualTarget(false, purpose, null));
        Assert.False(LedgerEntry.HasValidManualTarget(false, null, goal));
    }

    /// <summary>Verifies saved funds are spent first and top-up funds are refunded first.</summary>
    [Fact]
    public void GoalExpenseSplitConsumesSavedFundsFirstAndRefundsTopupBeforeSavings()
    {
        var goal = new Goal(Guid.NewGuid(), Guid.NewGuid(), "MacBook", 20_000_000);
        goal.ChangeSavings(5_000_000);

        var expense = goal.RecordExpense(Guid.NewGuid(), 7_000_000);
        Assert.Equal(5_000_000, expense.FromSavedVnd);
        Assert.Equal(2_000_000, expense.TopupVnd);
        Assert.Equal(0, goal.SavedVnd);
        Assert.Equal(7_000_000, goal.SpentVnd);

        goal.AdjustExpense(expense, 4_000_000);
        Assert.Equal(4_000_000, expense.FromSavedVnd);
        Assert.Equal(0, expense.TopupVnd);
        Assert.Equal(1_000_000, goal.SavedVnd);
        Assert.Equal(4_000_000, goal.SpentVnd);
    }

    /// <summary>Verifies recurring schedules and confirmed drafts reject invalid terminal transitions.</summary>
    [Fact]
    public void ScheduleAndDraftEnforceTerminalLifecycleTransitions()
    {
        var schedule = new Schedule(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new ScheduleDetails("Internet", 250_000, true, "monthly", new DateOnly(2026, 11, 1), null, null, 1, null));

        schedule.AdvanceDueDate();
        Assert.Equal(new DateOnly(2026, 12, 1), schedule.NextDueOn);
        Assert.True(schedule.ChangeStatus(ScheduleStatus.Deleted));
        Assert.Throws<RecurringRuleException>(() => schedule.ChangeStatus(ScheduleStatus.Active));

        var draft = new Draft { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), RequestId = Guid.NewGuid(), Text = "chi 50k" };
        var txId = Guid.NewGuid();
        draft.Confirm(txId);
        draft.Confirm(txId);
        Assert.Throws<DraftRuleException>(() => draft.Cancel());
    }

    /// <summary>Verifies moderator creation assigns the moderator role and preserves password verification.</summary>
    [Fact]
    public void AccountCreateModeratorAssignsModeratorRoleAndUnlockedState()
    {
        var hasher = new Pbkdf2PasswordHasher();
        var hash = hasher.Hash("PumoMod!2026");
        var mod = Account.CreateModerator(Guid.NewGuid(), "mod@pumo.vn", "Quản trị viên Pumo", hash);

        Assert.Equal(AccountRole.Mod, mod.Role);
        Assert.False(mod.Locked);
        Assert.True(hasher.Verify(mod.PasswordHash, "PumoMod!2026"));
    }

    /// <summary>Verifies goal targets cover accumulated funds and goal appearance updates persist.</summary>
    [Fact]
    public void GoalRejectsTargetBelowAccumulatedFundsAndPersistsAppearance()
    {
        var goal = new Goal(Guid.NewGuid(), Guid.NewGuid(), "Du lịch Đà Lạt", 5_000_000, "#D92D20", "travel");
        Assert.Equal("#D92D20", goal.Color);
        Assert.Equal("travel", goal.Icon);

        goal.ChangeSavings(1_500_000);
        goal.RecordExpense(Guid.NewGuid(), 800_000);
        Assert.Equal(700_000, goal.SavedVnd);
        Assert.Equal(800_000, goal.SpentVnd);

        Assert.Throws<PlanningRuleException>(() => goal.UpdateDetails(null, 1_499_999));
        goal.UpdateDetails("Du lịch Hội An", 1_500_000, "#0B57D0", "shopping");
        Assert.Equal("Du lịch Hội An", goal.Name);
        Assert.Equal(1_500_000, goal.TargetVnd);
        Assert.Equal("#0B57D0", goal.Color);
        Assert.Equal("shopping", goal.Icon);

        // Top-up expense exceeding TargetVnd still allows renaming/restyling when TargetVnd is unchanged (P2-8).
        goal.RecordExpense(Guid.NewGuid(), 1_000_000);
        Assert.Equal(0, goal.SavedVnd);
        Assert.Equal(1_800_000, goal.SpentVnd);
        goal.UpdateDetails("Du lịch Huế", 1_500_000, "#00583B", "target");
        Assert.Equal("Du lịch Huế", goal.Name);
        Assert.Throws<PlanningRuleException>(() => goal.UpdateDetails("Du lịch Huế", 1_400_000));
    }

    /// <summary>Verifies clamped SePay delta wallets can recover via ConfirmDeltaBalance or Unlink while authoritative wallets still require sync.</summary>
    [Fact]
    public void ClampedSePayDeltaWalletRecoversViaConfirmBalanceOrUnlink()
    {
        var linkedAt = new DateTimeOffset(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);
        var account = new LinkedAccount("SEPAY-VA-9", "OCB · VA", 0, linkedAt, HasAuthoritativeBalance: false);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "OCB", NormalizedName = "OCB" };
        wallet.Link("sepay", account, "bank", linkedAt, initialBalanceVnd: 100_000);

        // Outgoing movement larger than estimated balance clamps to 0 and enters AwaitingReconciliation.
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:clamp-1", "SEPAY-VA-9", 250_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(5), "Out-of-order debit", HasAuthoritativeBalance: false));
        Assert.True(wallet.AwaitingReconciliation);
        Assert.Null(wallet.BalanceConfirmedAt);
        Assert.True(wallet.RequiresManualDeltaConfirmation);
        Assert.Null(wallet.ExcludeBalanceUntil);

        // Path 1: Owner re-confirms current SePay balance -> clears reconciliation hold and resumes delta tracking.
        wallet.ConfirmDeltaBalance(850_000, linkedAt.AddMinutes(10));
        Assert.False(wallet.AwaitingReconciliation);
        Assert.False(wallet.RequiresManualDeltaConfirmation);
        Assert.Equal(linkedAt.AddMinutes(10), wallet.DeltaBaselineAt);
        Assert.Null(wallet.ExcludeBalanceUntil);
        Assert.Equal(850_000, wallet.BalanceVnd);

        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:after-confirm", "SEPAY-VA-9", 50_000, IsExpense: false, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(12), "Deposit", HasAuthoritativeBalance: false));
        Assert.Equal(900_000, wallet.BalanceVnd);

        // Path 2: Clamped SePay wallet can also be unlinked directly by confirming manual carry-over balance.
        wallet.UpdateBalanceFromMovement(new BankMovement(
            "sepay:clamp-2", "SEPAY-VA-9", 2_000_000, IsExpense: true, BalanceAfterVnd: 0,
            linkedAt.AddMinutes(15), "Second clamp", HasAuthoritativeBalance: false));
        Assert.True(wallet.AwaitingReconciliation);

        wallet.Unlink("SEPAY-VA-9", expectedBalance: 300_000, linkedAt.AddMinutes(20));
        Assert.Null(wallet.Provider);
        Assert.False(wallet.AwaitingReconciliation);
        Assert.False(wallet.RequiresManualDeltaConfirmation);
        Assert.Null(wallet.ExcludeBalanceUntil);
        Assert.Equal(300_000, wallet.BalanceVnd);
    }
}
