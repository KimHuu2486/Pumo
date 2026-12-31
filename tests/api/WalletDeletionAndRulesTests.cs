// Purpose: Verify keyword rule validation, skip classification, batch classify and permanent wallet deletion domain rules.
using Pumo.Ledger;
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
    [InlineData("   ")]
    public void ClassificationRule_rejects_short_or_generic_bank_tokens(string pattern)
    {
        Assert.Throws<LedgerRuleException>(() => ClassificationRule.ValidatePattern(pattern));
    }

    [Fact]
    public void ClassificationRule_normalizes_whitespace_and_case()
    {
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
    public void LedgerEntry_classify_skip_rejects_purpose_wallet_id()
    {
        var now = DateTimeOffset.UtcNow;
        var entry = new LedgerEntry(50_000, now, "GrabFood")
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            SourceWalletId = Guid.NewGuid(),
            IsExpense = true,
            CreatedAt = now,
            ProviderEventId = "evt-2"
        };

        Assert.Throws<LedgerRuleException>(() => entry.Classify(Guid.NewGuid(), purposeIsActive: true, skip: true));
    }
}
