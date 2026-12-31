// Purpose: Verify keyword rule validation, skip classification, batch classify, permanent wallet deletion domain rules and PostgreSQL invariants.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;
using Pumo.Shared;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Focused unit tests for suggest-only classification rules and permanent wallet deletion invariants.</summary>
public sealed class WalletDeletionAndRulesTests
{
    [Theory]
    [InlineData("QR")]
    [InlineData("ab")]
    [InlineData("CHUYEN TIEN")]
    [InlineData("chuyển khoản")]
    [InlineData("MOMO")]
    [InlineData("MOMO\u200B")]
    [InlineData("   ")]
    public void ClassificationRule_rejects_short_invisible_or_generic_bank_tokens(string pattern)
    {
        Assert.Throws<LedgerRuleException>(() => ClassificationRule.ValidatePattern(pattern));
    }

    [Fact]
    public void ClassificationRule_enforces_boundary_lengths_and_normalizes_whitespace()
    {
        Assert.Throws<LedgerRuleException>(() => ClassificationRule.ValidatePattern("  ab  "));
        Assert.Throws<LedgerRuleException>(() => ClassificationRule.ValidatePattern(new string('A', ClassificationRule.MaxPatternLength + 1)));

        var (minClean, minNorm) = ClassificationRule.ValidatePattern("  KFC  ");
        Assert.Equal("KFC", minClean);
        Assert.Equal("KFC", minNorm);

        var maxInput = new string('B', ClassificationRule.MaxPatternLength);
        var (maxClean, _) = ClassificationRule.ValidatePattern(maxInput);
        Assert.Equal(ClassificationRule.MaxPatternLength, maxClean.Length);

        var (clean, normalized) = ClassificationRule.ValidatePattern("  Highlands   Coffee  ");
        Assert.Equal("Highlands Coffee", clean);
        Assert.Equal("HIGHLANDS COFFEE", normalized);
    }

    [Fact]
    public void LedgerEntry_classify_supports_skip_without_breaking_non_skip_validation()
    {
        var now = DateTimeOffset.UtcNow;
        var entry = new LedgerEntry(50_000, now, "GrabFood")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-1"
        };

        // Without skip, expense still requires a purpose wallet.
        Assert.Throws<LedgerRuleException>(() => entry.Classify(null, purposeIsActive: false));

        // With skip, expense can be marked classified with null purpose wallet and is idempotent.
        Assert.True(entry.Classify(null, purposeIsActive: false, skip: true));
        Assert.True(entry.IsClassified);
        Assert.Null(entry.PurposeWalletId);
        Assert.False(entry.Classify(null, purposeIsActive: false, skip: true));

        // Cannot reclassify a skipped entry into a purpose wallet.
        Assert.Throws<LedgerRuleException>(() => entry.Classify(Guid.NewGuid(), purposeIsActive: true));
    }

    [Fact]
    public void LedgerEntry_classify_skip_rejects_purpose_manual_transfer_goal_and_already_classified()
    {
        var now = DateTimeOffset.UtcNow;
        var baseEntry = new LedgerEntry(50_000, now, "GrabFood")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-2"
        };

        Assert.Throws<LedgerRuleException>(() => baseEntry.Classify(Guid.NewGuid(), purposeIsActive: true, skip: true));

        var manual = new LedgerEntry(10_000, now, "Manual")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = null
        };
        Assert.Throws<LedgerRuleException>(() => manual.Classify(null, purposeIsActive: false, skip: true));

        var transfer = new LedgerEntry(10_000, now, "Transfer")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-3"
        };
        transfer.JoinTransfer(Guid.NewGuid());
        Assert.Throws<LedgerRuleException>(() => transfer.Classify(null, purposeIsActive: false, skip: true));

        var goalLinked = new LedgerEntry(10_000, now, "Goal")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-4"
        };
        goalLinked.AssignGoal(Guid.NewGuid());
        Assert.Throws<LedgerRuleException>(() => goalLinked.Classify(null, purposeIsActive: false, skip: true));

        var assigned = new LedgerEntry(10_000, now, "Assigned")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-5"
        };
        Assert.True(assigned.Classify(Guid.NewGuid(), purposeIsActive: true));
        Assert.Throws<LedgerRuleException>(() => assigned.Classify(null, purposeIsActive: false, skip: true));
    }
}

/// <summary>PostgreSQL integration tests for permanent wallet deletion, suggest-only rules and atomic batch classification.</summary>
public sealed class WalletDeletionAndRulesPostgresTests : PostgresWorkflowTests
{
    [PostgresFact]
    public async Task DeleteUnusedPurpose_blocks_active_and_soft_deleted_entries_and_cascades_rules()
    {
        var owner = Guid.NewGuid();
        Guid purposeWithActiveEntry;
        Guid purposeWithDeletedEntry;
        Guid unusedPurposeWithRule;
        Guid ruleId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
            var db = scope.ServiceProvider.GetRequiredService<LedgerDbContext>();

            var src = await wallets.CreateWalletAsync(owner, "Cash", 500_000, default);
            var activePurpose = await wallets.CreatePurposeAsync(owner, "Food");
            var deletedEntryPurpose = await wallets.CreatePurposeAsync(owner, "Legacy");
            var unusedPurpose = await wallets.CreatePurposeAsync(owner, "TempRule");

            purposeWithActiveEntry = activePurpose.Id;
            purposeWithDeletedEntry = deletedEntryPurpose.Id;
            unusedPurposeWithRule = unusedPurpose.Id;

            await ledger.RecordAsync(owner, Guid.NewGuid(), src.Id, activePurpose.Id, true, 50_000, clock.GetUtcNow(), "Lunch");
            var toDelete = await ledger.RecordAsync(owner, Guid.NewGuid(), src.Id, deletedEntryPurpose.Id, true, 25_000, clock.GetUtcNow(), "Old");

            // Soft-delete the entry directly to mirror historical rows still holding the FK ON DELETE RESTRICT.
            var tracked = await db.Entries.SingleAsync(x => x.Id == toDelete.Id);
            tracked.Remove();
            await db.SaveChangesAsync();

            var rule = await ledger.UpsertClassificationRuleAsync(owner, "TEMPSHOP", isExpense: true, unusedPurpose.Id);
            ruleId = rule.Id;
        }

        await using (var verifyScope = services.CreateAsyncScope())
        {
            var wallets = verifyScope.ServiceProvider.GetRequiredService<WalletService>();
            var ledger = verifyScope.ServiceProvider.GetRequiredService<LedgerService>();

            await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.DeleteUnusedPurposeAsync(owner, purposeWithActiveEntry, default));
            await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.DeleteUnusedPurposeAsync(owner, purposeWithDeletedEntry, default));

            await wallets.DeleteUnusedPurposeAsync(owner, unusedPurposeWithRule, default);

            var purposes = await wallets.ListPurposesAsync(owner, default);
            Assert.DoesNotContain(purposes, p => p.Id == unusedPurposeWithRule);
            var rules = await ledger.ListClassificationRulesAsync(owner);
            Assert.DoesNotContain(rules, r => r.Id == ruleId);
        }
    }

    [PostgresFact]
    public async Task DeleteUnusedPurpose_blocks_planning_and_recurring_references()
    {
        var owner = Guid.NewGuid();
        Guid allocPurposeId;
        Guid planPurposeId;
        Guid schedulePurposeId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var planning = scope.ServiceProvider.GetRequiredService<PlanningWorkflow>();
            var recurring = scope.ServiceProvider.GetRequiredService<RecurringService>();

            var allocPurpose = await wallets.CreatePurposeAsync(owner, "AllocOnly");
            var planPurpose = await wallets.CreatePurposeAsync(owner, "PlanOnly");
            var schedulePurpose = await wallets.CreatePurposeAsync(owner, "ScheduleOnly");

            allocPurposeId = allocPurpose.Id;
            planPurposeId = planPurpose.Id;
            schedulePurposeId = schedulePurpose.Id;

            var today = BusinessCalendar.Today(clock);
            await wallets.CreateWalletAsync(owner, "Cash", 500_000, default);
            var period = await planning.CreatePeriodAsync(owner, today, "monthly");
            await planning.ChangeAllocationAsync(owner, period.Id, Guid.NewGuid(), null, allocPurpose.Id, 100_000, default);

            await planning.SavePlanAsync(owner, new BudgetPlan(period.End.AddDays(1), "month",
            [
                new BudgetPlanRule(planPurpose.Id, "purpose", 200_000, 1, false)
            ]));

            await recurring.CreateAsync(owner, "Gym", 100_000, true, "monthly", today.AddDays(1), schedulePurpose.Id, null);
        }

        await using var checkScope = services.CreateAsyncScope();
        var checkWallets = checkScope.ServiceProvider.GetRequiredService<WalletService>();
        await Assert.ThrowsAsync<LedgerRuleException>(() => checkWallets.DeleteUnusedPurposeAsync(owner, allocPurposeId, default));
        await Assert.ThrowsAsync<LedgerRuleException>(() => checkWallets.DeleteUnusedPurposeAsync(owner, planPurposeId, default));
        await Assert.ThrowsAsync<LedgerRuleException>(() => checkWallets.DeleteUnusedPurposeAsync(owner, schedulePurposeId, default));
    }

    [PostgresFact]
    public async Task DeleteArchivedSource_rejects_active_is_idempotent_and_preserves_history()
    {
        var owner = Guid.NewGuid();
        Guid walletId;
        Guid entryId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();

            var src = await wallets.CreateWalletAsync(owner, "ArchiveMe", 250_000, default);
            var food = await wallets.CreatePurposeAsync(owner, "Food");
            walletId = src.Id;

            var entry = await ledger.RecordAsync(owner, Guid.NewGuid(), src.Id, food.Id, true, 50_000, clock.GetUtcNow(), "Coffee");
            entryId = entry.Id;

            // Active wallet cannot be permanently deleted.
            await Assert.ThrowsAsync<LedgerRuleException>(() => wallets.DeleteArchivedAsync(owner, walletId, default));

            await wallets.ArchiveAsync(owner, walletId, default);
            await wallets.DeleteArchivedAsync(owner, walletId, default);
            // Second delete is idempotent.
            await wallets.DeleteArchivedAsync(owner, walletId, default);

            // Reusing the wallet name is now allowed because the deleted wallet released its slot and name.
            var recreated = await wallets.CreateWalletAsync(owner, "ArchiveMe", 0, default);
            Assert.NotEqual(walletId, recreated.Id);
        }

        await using var verifyScope = services.CreateAsyncScope();
        var verifyLedger = verifyScope.ServiceProvider.GetRequiredService<LedgerService>();
        var entries = await verifyLedger.ListEntriesAsync(owner, 20);
        Assert.Contains(entries, e => e.Id == entryId);
    }

    [PostgresFact]
    public async Task BatchClassify_rolls_back_all_items_on_error_and_validates_inputs()
    {
        var owner = Guid.NewGuid();
        Guid firstId;
        Guid secondId;
        Guid purposeId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();
            var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
            var at = clock.GetUtcNow();

            var purpose = await wallets.CreatePurposeAsync(owner, "Food");
            purposeId = purpose.Id;
            await bank.LinkAsync(owner, "sepay", new LinkedAccount("batch-acc", "MB Bank", 1_000_000, at, false), initialBalanceVnd: 1_000_000);
            await bank.ApplyMovementAsync("sepay", new BankMovement("mv-1", "batch-acc", 50_000, true, 950_000, at.AddMinutes(1), "GRABFOOD 1"), expectedOwnerId: owner);
            await bank.ApplyMovementAsync("sepay", new BankMovement("mv-2", "batch-acc", 60_000, true, 890_000, at.AddMinutes(2), "GRABFOOD 2"), expectedOwnerId: owner);

            var pending = await ledger.ListEntriesAsync(owner, 20, isClassified: false);
            Assert.Equal(2, pending.Count);
            firstId = pending[0].Id;
            secondId = pending[1].Id;

            // Reject duplicate and null items before opening a transaction.
            await Assert.ThrowsAsync<LedgerRuleException>(() => ledger.BatchClassifyAsync(owner, [null!]));
            await Assert.ThrowsAsync<LedgerRuleException>(() => ledger.BatchClassifyAsync(owner,
            [
                new BatchClassifyItem(firstId, purposeId),
                new BatchClassifyItem(firstId, null, Skip: true)
            ]));

            // Second item fails (skip with purposeWalletId) => first item must roll back.
            await Assert.ThrowsAsync<LedgerRuleException>(() => ledger.BatchClassifyAsync(owner,
            [
                new BatchClassifyItem(firstId, purposeId),
                new BatchClassifyItem(secondId, purposeId, Skip: true)
            ]));
        }

        // Verify rollback from a brand-new DbContext scope.
        await using (var checkScope = services.CreateAsyncScope())
        {
            var ledger = checkScope.ServiceProvider.GetRequiredService<LedgerService>();
            var stillPending = await ledger.ListEntriesAsync(owner, 20, isClassified: false);
            Assert.Equal(2, stillPending.Count);

            // Reject rememberPattern combined with skip.
            await Assert.ThrowsAsync<LedgerRuleException>(() =>
                ledger.ClassifyAsync(owner, firstId, null, skip: true, rememberPattern: "GRABFOOD"));

            var result = await ledger.BatchClassifyAsync(owner,
            [
                new BatchClassifyItem(firstId, purposeId),
                new BatchClassifyItem(secondId, null, Skip: true)
            ]);
            Assert.Equal(1, result.ClassifiedCount);
            Assert.Equal(1, result.SkippedCount);
        }
    }

    [PostgresFact]
    public async Task SyncedMovement_matching_rule_remains_unclassified_suggest_only()
    {
        var owner = Guid.NewGuid();
        var at = clock.GetUtcNow();

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();
            var bank = scope.ServiceProvider.GetRequiredService<BankSynchronization>();

            var food = await wallets.CreatePurposeAsync(owner, "Food");
            await ledger.UpsertClassificationRuleAsync(owner, "HIGHLANDS", isExpense: true, food.Id);
            await bank.LinkAsync(owner, "sepay", new LinkedAccount("suggest-acc", "VCB", 500_000, at, false), initialBalanceVnd: 500_000);
            await bank.ApplyMovementAsync("sepay", new BankMovement("mv-suggest", "suggest-acc", 55_000, true, 445_000, at.AddMinutes(1), "Thanh toan HIGHLANDS Coffee"), expectedOwnerId: owner);
        }

        await using var verifyScope = services.CreateAsyncScope();
        var verifyLedger = verifyScope.ServiceProvider.GetRequiredService<LedgerService>();
        var pending = await verifyLedger.ListEntriesAsync(owner, 10, isClassified: false);
        var entry = Assert.Single(pending);
        Assert.False(entry.IsClassified);
        Assert.Null(entry.PurposeWalletId);
    }

    [PostgresFact]
    public async Task ClassificationRule_upsert_enforces_cap_and_owner_isolation()
    {
        var owner = Guid.NewGuid();
        var otherOwner = Guid.NewGuid();
        Guid ruleId;

        await using (var scope = services.CreateAsyncScope())
        {
            var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
            var ledger = scope.ServiceProvider.GetRequiredService<LedgerService>();

            var p1 = await wallets.CreatePurposeAsync(owner, "Food");
            var p2 = await wallets.CreatePurposeAsync(owner, "Coffee");

            var created = await ledger.UpsertClassificationRuleAsync(owner, "Merchant 000", true, p1.Id);
            ruleId = created.Id;
            var updated = await ledger.UpsertClassificationRuleAsync(owner, "  merchant   000 ", true, p2.Id);
            Assert.Equal(created.Id, updated.Id);
            Assert.Equal(p2.Id, updated.PurposeWalletId);

            for (var i = 1; i < ClassificationRule.MaxRulesPerUser; i++)
            {
                await ledger.UpsertClassificationRuleAsync(owner, $"Merchant {i:D3}", true, p1.Id);
            }

            // 101st distinct rule is rejected, but updating an existing rule at the cap still succeeds.
            await Assert.ThrowsAsync<LedgerRuleException>(() =>
                ledger.UpsertClassificationRuleAsync(owner, "Merchant 999", true, p1.Id));
            var updatedAtCap = await ledger.UpsertClassificationRuleAsync(owner, "Merchant 000", true, p1.Id);
            Assert.Equal(p1.Id, updatedAtCap.PurposeWalletId);

            // Other owner deleting ruleId must not affect owner's rule.
            await ledger.DeleteClassificationRuleAsync(otherOwner, ruleId);
            var list = await ledger.ListClassificationRulesAsync(owner);
            Assert.Equal(ClassificationRule.MaxRulesPerUser, list.Count);
            Assert.Contains(list, r => r.Id == ruleId);
        }
    }
}
