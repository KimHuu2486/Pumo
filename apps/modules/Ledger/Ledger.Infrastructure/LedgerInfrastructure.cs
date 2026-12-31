// Purpose: Implement EF Core Ledger persistence, XePay HTTP gateway adapter and DI registration for Ledger.
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Http.Resilience;
using Microsoft.Extensions.Logging;
using Polly;
using Polly.CircuitBreaker;
using Polly.Timeout;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Shared;
using Pumo.Notifications;

namespace Pumo.Ledger;

/// <summary>EF Core DbContext owning the 'ledger' PostgreSQL schema.</summary>
public sealed class LedgerDbContext(
    DbContextOptions<LedgerDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    public DbSet<SourceWallet> SourceWallets => Set<SourceWallet>();
    public DbSet<PurposeWallet> PurposeWallets => Set<PurposeWallet>();
    public DbSet<LedgerEntry> Entries => Set<LedgerEntry>();
    public DbSet<BankConnection> BankConnections => Set<BankConnection>();
    /// <summary>Gets suggest-only keyword rules used to pre-fill pending expense classifications.</summary>
    public DbSet<ClassificationRule> ClassificationRules => Set<ClassificationRule>();
    /// <summary>Gets durable one-time SePay OAuth authorization attempts.</summary>
    public DbSet<SePayOAuthSession> OAuthSessions => Set<SePayOAuthSession>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("ledger");
        var oauthSession = modelBuilder.Entity<SePayOAuthSession>();
        oauthSession.ToTable("sepay_oauth_sessions");
        oauthSession.HasKey(x => x.StateHash);
        oauthSession.Property(x => x.StateHash).HasMaxLength(64);
        oauthSession.Property(x => x.CodeChallenge).HasMaxLength(43);
        oauthSession.HasIndex(x => x.ExpiresAt);

        var source = modelBuilder.Entity<SourceWallet>();
        source.ToTable("source_wallets", table =>
            table.HasCheckConstraint("nonnegative_manual_balance", """ "ProviderAccountId" IS NOT NULL OR "BalanceVnd" >= 0 """));
        source.Ignore(x => x.ConfirmedBalanceVnd);
        source.HasAlternateKey(x => new { x.UserId, x.Id });
        source.HasIndex(x => x.ArchivedAt);
        source.HasIndex(x => new { x.UserId, x.NormalizedName }).IsUnique().HasFilter(""" "DeletedAt" IS NULL """);
        source.HasIndex(x => new { x.Provider, x.ProviderAccountId }).IsUnique();

        var purpose = modelBuilder.Entity<PurposeWallet>();
        purpose.ToTable("purpose_wallets");
        purpose.HasAlternateKey(x => new { x.UserId, x.Id });
        purpose.HasIndex(x => new { x.UserId, x.NormalizedName }).IsUnique();

        var entry = modelBuilder.Entity<LedgerEntry>();
        entry.HasQueryFilter(x => !x.IsDeleted);
        entry.ToTable("transactions", table =>
        {
            table.HasCheckConstraint("valid_entry", """ "AmountVnd" > 0 AND ("IsExpense" OR "PurposeWalletId" IS NULL) """);
            table.HasCheckConstraint("valid_goal_link", """ "GoalId" IS NULL OR ("IsExpense" AND "PurposeWalletId" IS NULL AND "TransferId" IS NULL) """);
        });
        entry.HasIndex(x => new { x.SourceWalletId, x.ProviderEventId }).IsUnique();
        entry.HasIndex(x => new { x.UserId, x.ProviderEventId });
        entry.HasIndex(x => new { x.UserId, x.CreatedAt });
        entry.HasIndex(x => new { x.UserId, x.OccurredAt, x.Id });
        entry.HasIndex(x => new { x.UserId, x.OccurredAt, x.Id }, "ix_transactions_unclassified_active")
            .HasDatabaseName("ix_transactions_unclassified_active")
            .HasFilter(""" NOT "IsDeleted" AND NOT "IsClassified" """);
        entry.HasIndex(x => new { x.UserId, x.RequestId }).IsUnique();
        entry.HasIndex(x => new { x.TransferId, x.IsExpense }).IsUnique();
        entry.HasOne<SourceWallet>().WithMany().HasForeignKey(x => new { x.UserId, x.SourceWalletId })
            .HasPrincipalKey(x => new { x.UserId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        entry.HasOne<PurposeWallet>().WithMany().HasForeignKey(x => new { x.UserId, x.PurposeWalletId })
            .HasPrincipalKey(x => new { x.UserId, x.Id }).OnDelete(DeleteBehavior.Restrict);

        var connection = modelBuilder.Entity<BankConnection>();
        connection.ToTable("bank_connections");
        connection.HasIndex(x => new { x.UserId, x.Provider }).IsUnique();
        connection.HasIndex(x => new { x.Provider, x.WebhookSecret }).IsUnique();

        var rule = modelBuilder.Entity<ClassificationRule>();
        rule.ToTable("classification_rules");
        rule.HasKey(x => x.Id);
        rule.Property(x => x.Pattern).HasMaxLength(ClassificationRule.MaxPatternLength);
        rule.Property(x => x.NormalizedPattern).HasMaxLength(ClassificationRule.MaxPatternLength);
        rule.HasIndex(x => new { x.UserId, x.NormalizedPattern, x.IsExpense }).IsUnique();
        rule.HasOne<PurposeWallet>().WithMany().HasForeignKey(x => new { x.UserId, x.PurposeWalletId })
            .HasPrincipalKey(x => new { x.UserId, x.Id }).OnDelete(DeleteBehavior.Cascade);
    }
}

/// <summary>EF Core implementation of ILedgerStore.</summary>
internal sealed class EfLedgerStore(LedgerDbContext db, TimeProvider clock, IUnitOfWork unitOfWork, INotificationPublisher notices) : ILedgerStore
{
    private IQueryable<SourceWallet> ActiveSources => db.SourceWallets.Where(x => x.ArchivedAt == null && x.DeletedAt == null);

    public async Task AddOAuthSessionAsync(SePayOAuthSession session, DateTimeOffset now, CancellationToken ct)
    {
        await db.OAuthSessions.Where(x => x.ExpiresAt <= now).ExecuteDeleteAsync(ct);
        db.OAuthSessions.Add(session);
    }

    public Task<SePayOAuthSession?> FindOAuthSessionAsync(string stateHash, CancellationToken ct) =>
        db.OAuthSessions.SingleOrDefaultAsync(x => x.StateHash == stateHash, ct);

    public Task RemoveOAuthSessionAsync(SePayOAuthSession session, CancellationToken ct)
    {
        db.OAuthSessions.Remove(session);
        return Task.CompletedTask;
    }

    public Task<bool> OwnerProviderMovementExistsAsync(Guid owner, string provider, string eventId, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().AnyAsync(x => x.UserId == owner && x.ProviderEventId == eventId &&
            (eventId.StartsWith(provider + ":") || db.SourceWallets.Any(w => w.Id == x.SourceWalletId && w.Provider == provider)), ct);

    /// <summary>Finds already imported owner events in one query while preserving deleted and unlinked provider history.</summary>
    public async Task<HashSet<string>> FindExistingOwnerProviderEventIdsAsync(
        Guid owner, string provider, IReadOnlyCollection<string> providerEventIds, CancellationToken ct)
    {
        if (providerEventIds.Count == 0)
            return new HashSet<string>(StringComparer.Ordinal);

        var prefix = provider + ":";
        var existing = await db.Entries.IgnoreQueryFilters().AsNoTracking()
            .Where(x => x.UserId == owner && x.ProviderEventId != null && providerEventIds.Contains(x.ProviderEventId) &&
                (x.ProviderEventId.StartsWith(prefix) || db.SourceWallets.Any(w => w.Id == x.SourceWalletId && w.Provider == provider)))
            .Select(x => x.ProviderEventId!)
            .ToListAsync(ct);
        return existing.ToHashSet(StringComparer.Ordinal);
    }

    public Task<BankConnection?> FindBankConnectionAsync(Guid userId, string provider, CancellationToken ct) =>
        db.BankConnections.SingleOrDefaultAsync(x => x.UserId == userId && x.Provider == provider, ct);

    public Task<BankConnection?> FindBankConnectionReadOnlyAsync(Guid userId, string provider, CancellationToken ct) =>
        db.BankConnections.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == userId && x.Provider == provider, ct);

    public Task AddBankConnectionAsync(BankConnection connection, CancellationToken ct)
    {
        db.BankConnections.Add(connection);
        return Task.CompletedTask;
    }

    public Task RemoveBankConnectionAsync(BankConnection connection, CancellationToken ct)
    {
        db.BankConnections.Remove(connection);
        return Task.CompletedTask;
    }

    public Task<SourceWallet?> FindLifecycleWalletAsync(Guid owner, Guid id, CancellationToken ct) =>
        db.SourceWallets.SingleOrDefaultAsync(x => x.Id == id && x.UserId == owner, ct);

    public Task<bool> HasSourceHistoryAsync(Guid owner, Guid id, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().AnyAsync(x => x.UserId == owner && x.SourceWalletId == id, ct);

    // SumConfirmedBalanceAsync applies the ConfirmedBalanceVnd calculation to keep unconfirmed funds excluded.
    public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
        ActiveSources.Where(x => x.UserId == owner && x.ExcludeBalanceUntil != null && x.ExcludeBalanceUntil > start)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExcludeBalanceUntil, start), ct);

    public async Task ExpireArchivesAsync(DateTimeOffset cutoff, CancellationToken ct)
    {
        var owners = await db.SourceWallets.Where(x => x.DeletedAt == null && x.ArchivedAt <= cutoff)
            .Select(x => x.UserId).Distinct().OrderBy(x => x).ToArrayAsync(ct);
        foreach (var owner in owners)
        {
            await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.Owner, token);
                // Recheck after acquiring the owner lock: restore/archive may have changed eligibility.
                var expired = db.SourceWallets.Where(x => x.UserId == owner && x.DeletedAt == null && x.ArchivedAt <= cutoff);
                var ids = await expired.Select(x => x.Id).ToArrayAsync(token);
                await expired.ExecuteUpdateAsync(set => set.SetProperty(x => x.DeletedAt, x => x.ArchivedAt!.Value.AddDays(30))
                    .SetProperty(x => x.Name, "Ví đã xóa")
                    .SetProperty(x => x.Provider, (string?)null)
                    .SetProperty(x => x.ProviderAccountId, (string?)null)
                    .SetProperty(x => x.AwaitingReconciliation, false)
                    .SetProperty(x => x.BalanceVnd, x => x.BalanceVnd < 0 ? 0 : x.BalanceVnd), token);
                foreach (var id in ids)
                {
                    await notices.ResolveAsync(owner, "source", id, token);
                }
            }, ct: ct);
        }
    }

    public async Task<long> SumConfirmedBalanceAsync(Guid userId, CancellationToken ct) =>
        (long)Math.Clamp(await ActiveSources.Where(x => x.UserId == userId &&
                                 (x.ExcludeBalanceUntil == null || x.ExcludeBalanceUntil <= clock.GetUtcNow()))
            // BUG-03: a reconciling SePay wallet counts at most its frozen confirmed balance, minus expenses
            // imported but not yet deducted. Incomes during reconciliation and unapplied spending never leak.
            // Keep the SQL-translatable equivalent of SourceWallet.ConfirmedBalanceVnd here.
            .SumAsync(x => x.RequiresManualDeltaConfirmation
                ? (decimal)Math.Max(0L, Math.Min(x.BalanceVnd, x.ConfirmedBaselineVnd ?? x.BalanceVnd) - x.UnappliedExpenseVnd)
                : (decimal)x.BalanceVnd, ct), 0, long.MaxValue);

    public Task<Dictionary<Guid, long>> SumPurposeSpendingAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        CancellationToken ct) =>
        db.Entries
            .Where(x => x.UserId == userId && x.IsExpense && x.PurposeWalletId.HasValue &&
                        x.TransferId == null && x.OccurredAt >= fromUtc && x.OccurredAt < untilUtc)
            .GroupBy(x => x.PurposeWalletId!.Value)
            .Select(x => new { Id = x.Key, Spent = x.Sum(y => y.AmountVnd) })
            .ToDictionaryAsync(x => x.Id, x => x.Spent, ct);

    public Task<Dictionary<Guid, string>> GetPurposeNamesAsync(Guid userId, CancellationToken ct) =>
        db.PurposeWallets.AsNoTracking()
            .Where(x => x.UserId == userId)
            .ToDictionaryAsync(x => x.Id, x => x.Name, ct);

    public async Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct) =>
        await (from entry in db.Entries
               join source in ActiveSources on new { entry.UserId, Id = entry.SourceWalletId } equals new { source.UserId, source.Id }
               where entry.ProviderEventId != null && !entry.IsClassified && entry.TransferId == null
               select entry.UserId)
            .Distinct()
            .ToListAsync(ct);

    public Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct) =>
        (from entry in db.Entries
         join source in ActiveSources on new { entry.UserId, Id = entry.SourceWalletId } equals new { source.UserId, source.Id }
         where entry.UserId == userId && entry.ProviderEventId != null && !entry.IsClassified && entry.TransferId == null
         select entry.Id).CountAsync(ct);

    public Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct) =>
        db.PurposeWallets.AnyAsync(x => x.UserId == userId && x.Id == purposeId && x.IsActive, ct);

    public Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct) =>
        ActiveSources.AnyAsync(x => x.UserId == userId && x.Provider == null, ct);

    public Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct) =>
        ActiveSources.AnyAsync(x => x.UserId == userId && x.Id == walletId, ct);

    public async Task<(int SourceCount, int PurposeCount)> CountWalletsAsync(Guid userId, CancellationToken ct)
    {
        var sources = await db.SourceWallets.CountAsync(x => x.DeletedAt == null && x.UserId == userId, ct);
        var purposes = await db.PurposeWallets.CountAsync(x => x.UserId == userId, ct);
        return (sources, purposes);
    }

    public Task<bool> SourceNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct) =>
        db.SourceWallets.AnyAsync(
            x => x.DeletedAt == null && x.UserId == userId &&
                 (excludeWalletId == null || x.Id != excludeWalletId) && x.NormalizedName == normalizedName, ct);

    public Task<bool> PurposeNameExistsAsync(Guid userId, string normalizedName, Guid? excludeWalletId, CancellationToken ct) =>
        db.PurposeWallets.AnyAsync(
            x => x.UserId == userId && (excludeWalletId == null || x.Id != excludeWalletId) && x.NormalizedName == normalizedName, ct);

    public Task<bool> LinkedAccountOrNameExistsAsync(
        string provider,
        string providerAccountId,
        Guid userId,
        string normalizedName,
        Guid? excludeWalletId,
        CancellationToken ct) =>
        db.SourceWallets.AnyAsync(
            x => (x.Provider == provider && x.ProviderAccountId != null && x.ProviderAccountId.ToLower() == providerAccountId.ToLower()) ||
                 (x.DeletedAt == null && x.UserId == userId && x.Id != excludeWalletId && x.NormalizedName == normalizedName), ct);

    public async Task<HashSet<string>> FindLinkedAccountIdsAsync(
        string provider,
        IReadOnlyCollection<string> accountIds,
        CancellationToken ct)
    {
        if (accountIds.Count == 0)
        {
            return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }

        var normalizedAccountIds = accountIds.Select(id => id.ToLowerInvariant()).ToArray();
        var linked = await db.SourceWallets.AsNoTracking()
            .Where(x => x.Provider == provider &&
                        x.ProviderAccountId != null &&
                        normalizedAccountIds.Contains(x.ProviderAccountId.ToLower()))
            .Select(x => x.ProviderAccountId!)
            .ToListAsync(ct);

        return linked.ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    public Task<Guid?> FindOwnerByLinkedAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
        db.SourceWallets
            .Where(x => x.Provider == provider && x.ProviderAccountId != null && x.ProviderAccountId.ToLower() == providerAccountId.ToLower())
            .Select(x => (Guid?)x.UserId)
            .SingleOrDefaultAsync(ct);

    public Task<string?> FindLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct) =>
        ActiveSources
            .Where(x => x.UserId == userId && x.Id == walletId && x.Provider == provider)
            .Select(x => x.ProviderAccountId)
            .SingleOrDefaultAsync(ct);

    public Task<SourceWallet?> FindSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct) =>
        ActiveSources.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == walletId, ct);

    public Task<List<SourceWallet>> ListActiveLinkedWalletsAsync(Guid userId, string provider, CancellationToken ct) =>
        ActiveSources.Where(x => x.UserId == userId && x.Provider == provider).ToListAsync(ct);

    public Task<List<SourceWallet>> ListNonDeletedLinkedWalletsAsync(Guid userId, string provider, CancellationToken ct) =>
        db.SourceWallets
            .Where(x => x.UserId == userId && x.DeletedAt == null && x.Provider == provider && x.ProviderAccountId != null)
            .ToListAsync(ct);

    public Task<SourceWallet?> FindLinkedWalletByAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
        ActiveSources.SingleOrDefaultAsync(x => x.Provider == provider && x.ProviderAccountId != null && x.ProviderAccountId.ToLower() == providerAccountId.ToLower(), ct);

    public Task<Dictionary<Guid, SourceWallet>> FindManualWalletsByIdsAsync(
        Guid userId,
        IReadOnlyCollection<Guid> ids,
        CancellationToken ct) =>
        ActiveSources
            .Where(x => x.UserId == userId && x.Provider == null && ids.Contains(x.Id))
            .ToDictionaryAsync(x => x.Id, ct);

    public Task<PurposeWallet?> FindPurposeWalletAsync(Guid userId, Guid purposeId, CancellationToken ct) =>
        db.PurposeWallets.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == purposeId, ct);

    public Task<List<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct) =>
        db.SourceWallets.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderBy(x => x.Name)
            // Keep the SQL-translatable equivalent of SourceWallet.ConfirmedBalanceVnd here because the domain getter is ignored by EF.
            .Select(x => new WalletSummary(
                x.Id, x.Name, x.BalanceVnd, x.Provider, x.AwaitingReconciliation,
                x.ProviderAccountId, x.SourceType, x.Color, x.Icon, x.BalanceConfirmedAt, x.ArchivedAt, x.DeletedAt, x.ExcludeBalanceUntil,
                x.RequiresManualDeltaConfirmation
                    ? Math.Max(0L, Math.Min(x.BalanceVnd, x.ConfirmedBaselineVnd ?? x.BalanceVnd) - x.UnappliedExpenseVnd)
                    : x.BalanceVnd))
            .ToListAsync(ct);

    public Task<List<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct) =>
        db.PurposeWallets.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderBy(x => x.Name)
            .Select(x => new PurposeSummary(x.Id, x.Name, x.IsActive, x.Color, x.Icon))
            .ToListAsync(ct);

    public Task AddSourceWalletAsync(SourceWallet wallet, CancellationToken ct)
    {
        db.SourceWallets.Add(wallet);
        return Task.CompletedTask;
    }

    public Task AddPurposeWalletAsync(PurposeWallet wallet, CancellationToken ct)
    {
        db.PurposeWallets.Add(wallet);
        return Task.CompletedTask;
    }

    public Task<bool> HasAnyEntriesForPurposeAsync(Guid userId, Guid purposeId, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().AnyAsync(x => x.UserId == userId && x.PurposeWalletId == purposeId, ct);

    public void RemovePurposeWallet(PurposeWallet wallet) => db.PurposeWallets.Remove(wallet);

    public Task<List<ClassificationRuleSummary>> ListClassificationRulesAsync(Guid userId, CancellationToken ct) =>
        db.ClassificationRules.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderByDescending(x => x.CreatedAt)
            .Select(x => new ClassificationRuleSummary(x.Id, x.Pattern, x.IsExpense, x.PurposeWalletId, x.CreatedAt))
            .ToListAsync(ct);

    public Task<ClassificationRule?> FindClassificationRuleByPatternAsync(Guid userId, string normalizedPattern, bool isExpense, CancellationToken ct) =>
        db.ClassificationRules.SingleOrDefaultAsync(
            x => x.UserId == userId && x.NormalizedPattern == normalizedPattern && x.IsExpense == isExpense, ct);

    public Task<ClassificationRule?> FindClassificationRuleByIdAsync(Guid userId, Guid ruleId, CancellationToken ct) =>
        db.ClassificationRules.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == ruleId, ct);

    public Task<int> CountClassificationRulesAsync(Guid userId, CancellationToken ct) =>
        db.ClassificationRules.CountAsync(x => x.UserId == userId, ct);

    public Task AddClassificationRuleAsync(ClassificationRule rule, CancellationToken ct)
    {
        db.ClassificationRules.Add(rule);
        return Task.CompletedTask;
    }

    public void RemoveClassificationRule(ClassificationRule rule) => db.ClassificationRules.Remove(rule);

    public Task<LedgerEntry?> FindEntryAsync(Guid userId, Guid entryId, CancellationToken ct) =>
        db.Entries.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == entryId, ct);

    /// <summary>Queries owned, non-deleted goal expense identifiers by their occurrence timestamps.</summary>
    public async Task<IReadOnlyList<Guid>> ListGoalExpenseEntryIdsAsync(Guid userId, Guid goalId, DateTimeOffset fromInclusive, DateTimeOffset untilExclusive, CancellationToken ct) =>
        await db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId && x.GoalId == goalId && x.IsExpense &&
                        x.OccurredAt >= fromInclusive && x.OccurredAt < untilExclusive)
            .Select(x => x.Id).ToListAsync(ct);

    public Task<LedgerEntry?> FindEntryIncludingDeletedByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().SingleOrDefaultAsync(x => x.UserId == userId && x.RequestId == requestId, ct);

    public Task<List<LedgerEntry>> FindEntriesByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
        db.Entries.Where(x => x.UserId == userId && ids.Contains(x.Id)).ToListAsync(ct);

    /// <summary>Loads tracked transfer legs for the owner, including soft-deleted rows.</summary>
    public Task<List<LedgerEntry>> FindTransferLegsIncludingDeletedAsync(Guid userId, Guid transferId, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().Where(x => x.UserId == userId && x.TransferId == transferId).ToListAsync(ct);

    public Task<bool> ProviderMovementExistsAsync(Guid walletId, string providerEventId, CancellationToken ct) =>
        db.Entries.AnyAsync(x => x.SourceWalletId == walletId && x.ProviderEventId == providerEventId, ct);

    /// <summary>Reads synchronized movements after the baseline in one owner- and wallet-scoped query, retaining soft-deleted history.</summary>
    public Task<List<LedgerEntry>> ListStoredProviderEntriesAfterAsync(
        Guid userId, Guid walletId, DateTimeOffset after, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().AsNoTracking()
            .Where(x => x.UserId == userId && x.SourceWalletId == walletId &&
                        x.ProviderEventId != null && x.OccurredAt > after)
            .ToListAsync(ct);

    public async Task<HashSet<string>> FindExistingProviderEventIdsAsync(
        Guid walletId,
        IReadOnlyCollection<string> providerEventIds,
        CancellationToken ct)
    {
        if (providerEventIds.Count == 0)
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        var existing = await db.Entries.AsNoTracking()
            .Where(x => x.SourceWalletId == walletId &&
                        x.ProviderEventId != null &&
                        providerEventIds.Contains(x.ProviderEventId))
            .Select(x => x.ProviderEventId!)
            .ToListAsync(ct);

        return existing.ToHashSet(StringComparer.Ordinal);
    }

    public Task<bool> TransferIncomingLegExistsAsync(Guid userId, Guid transferId, Guid toWalletId, CancellationToken ct) =>
        db.Entries.AnyAsync(x => x.UserId == userId && x.TransferId == transferId && !x.IsExpense && x.SourceWalletId == toWalletId, ct);

    public Task<bool> ManualTransferCounterpartExistsAsync(
        Guid userId,
        Guid transferId,
        Guid excludeEntryId,
        Guid manualWalletId,
        CancellationToken ct) =>
        db.Entries.AnyAsync(
            x => x.UserId == userId && x.TransferId == transferId && x.Id != excludeEntryId &&
                 x.SourceWalletId == manualWalletId && x.ProviderEventId == null, ct);

    public Task<int> CountManualEntriesCreatedInRangeAsync(
        Guid userId,
        DateTimeOffset dayStartUtc,
        DateTimeOffset dayEndUtc,
        CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().CountAsync(
            x => x.UserId == userId && x.ProviderEventId == null && x.CreatedAt >= dayStartUtc && x.CreatedAt < dayEndUtc, ct);

    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, int offset, CancellationToken ct, bool? isClassified = null) =>
        db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId && (isClassified == null || x.IsClassified == isClassified))
            .OrderByDescending(x => x.OccurredAt)
            .ThenByDescending(x => x.Id)
            .Skip(offset)
            .Take(limit)
            .Select(x => new EntrySummary(
                x.Id, x.SourceWalletId, x.PurposeWalletId, x.AmountVnd, x.IsExpense,
                x.OccurredAt, x.Note, x.ProviderEventId, x.IsClassified, x.TransferId, x.GoalId))
            .ToListAsync(ct);

    public Task<List<EntrySummary>> SearchEntriesAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        string? keyword,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        bool? isExpense,
        long? minAmountVnd,
        long? maxAmountVnd,
        int limit,
        CancellationToken ct,
        bool? isClassified = null)
    {
        var query = db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId && x.TransferId == null && x.OccurredAt >= fromUtc && x.OccurredAt < untilUtc);
        if (sourceWalletId.HasValue)
            query = query.Where(x => x.SourceWalletId == sourceWalletId.Value);
        if (purposeWalletId.HasValue)
            query = query.Where(x => x.PurposeWalletId == purposeWalletId.Value);
        if (isExpense.HasValue)
            query = query.Where(x => x.IsExpense == isExpense.Value);
        if (isClassified.HasValue)
            query = query.Where(x => x.IsClassified == isClassified.Value);
        if (minAmountVnd.HasValue)
            query = query.Where(x => x.AmountVnd >= minAmountVnd.Value);
        if (maxAmountVnd.HasValue)
            query = query.Where(x => x.AmountVnd <= maxAmountVnd.Value);
        if (!string.IsNullOrWhiteSpace(keyword))
        {
            var lower = keyword.Trim().ToLowerInvariant();
            query = query.Where(x => x.Note != null && x.Note.ToLower().Contains(lower));
        }

        return query
            .OrderByDescending(x => x.OccurredAt)
            .ThenByDescending(x => x.Id)
            .Take(limit)
            .Select(x => new EntrySummary(
                x.Id, x.SourceWalletId, x.PurposeWalletId, x.AmountVnd, x.IsExpense,
                x.OccurredAt, x.Note, x.ProviderEventId, x.IsClassified, x.TransferId, x.GoalId))
            .ToListAsync(ct);
    }

    public async Task<List<DailySpending>> AggregateDailyAsync(
        Guid userId, DateTimeOffset fromUtc, DateTimeOffset untilUtc, CancellationToken ct)
    {
        // The range starts at midnight in Vietnam, which has no daylight saving time, so whole days count from there.
        var first = DateOnly.FromDateTime(fromUtc.ToOffset(BusinessCalendar.Offset).DateTime);
        var rows = await db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId && x.TransferId == null && x.OccurredAt >= fromUtc && x.OccurredAt < untilUtc)
            .GroupBy(x => new
            {
                Day = (x.OccurredAt - fromUtc).Days,
                x.SourceWalletId,
                x.PurposeWalletId,
                x.GoalId,
                x.IsExpense
            })
            .Select(x => new { x.Key, Total = x.Sum(y => y.AmountVnd), Count = x.Count(), Largest = x.Max(y => y.AmountVnd) })
            .ToListAsync(ct);
        return rows.ConvertAll(x => new DailySpending(
            first.AddDays(x.Key.Day), x.Key.SourceWalletId, x.Key.PurposeWalletId, x.Key.GoalId, x.Key.IsExpense,
            x.Total, x.Count, x.Largest));
    }

    public Task<List<SpendingGroup>> AggregateScopedReportAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        Guid? sourceWalletId,
        Guid? purposeWalletId,
        CancellationToken ct) =>
        db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId &&
                        x.TransferId == null &&
                        x.OccurredAt >= fromUtc &&
                        x.OccurredAt < untilUtc &&
                        (!sourceWalletId.HasValue || x.SourceWalletId == sourceWalletId.Value) &&
                        (!purposeWalletId.HasValue || x.PurposeWalletId == purposeWalletId.Value))
            .GroupBy(x => new { x.PurposeWalletId, x.GoalId, x.IsExpense })
            .Select(x => new SpendingGroup(x.Key.PurposeWalletId, x.Key.GoalId, x.Key.IsExpense, x.Sum(y => y.AmountVnd), x.Count()))
            .ToListAsync(ct);

    public Task AddEntryAsync(LedgerEntry entry, CancellationToken ct)
    {
        db.Entries.Add(entry);
        return Task.CompletedTask;
    }

    public Task AddEntriesAsync(IEnumerable<LedgerEntry> entries, CancellationToken ct)
    {
        db.Entries.AddRange(entries);
        return Task.CompletedTask;
    }

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>HTTP adapter translating XePay bank simulator endpoints into Ledger domain contracts.</summary>
public sealed class XePayGateway(HttpClient client) : IBankGateway, IBankSimulatorGateway
{
    public async Task<LinkedAccount> OpenAccountAsync(
        Guid ownerId,
        string institution,
        string name,
        long openingBalanceVnd,
        CancellationToken ct)
    {
        using var response = await SendResilientAsync(
            () => client.PostAsJsonAsync("/institutions/accounts", new { institution, name, openingBalanceVnd, ownerId }, ct));
        if (response.StatusCode == HttpStatusCode.UnprocessableEntity)
        {
            throw new LedgerRuleException("Kiểm tra tổ chức, tên và số dư ban đầu.");
        }

        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<LinkedAccount>(ct)
            ?? throw new HttpRequestException("XePay returned an empty account.");
    }

    public async Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct)
    {
        using var response = await SendResilientAsync(() => client.GetAsync("/gateway/accounts", ct));
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<List<LinkedAccount>>(ct) ?? [];
    }

    public async Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            throw new LedgerRuleException("Chọn tài khoản XePay.");
        }

        using var response = await SendResilientAsync(() => client.GetAsync($"/gateway/accounts/{Uri.EscapeDataString(id)}", ct));
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            throw new LedgerRuleException("Không tìm thấy tài khoản XePay.");
        }

        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<LinkedAccount>(ct)
            ?? throw new HttpRequestException("XePay returned an empty snapshot.");
    }

    public async Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct)
    {
        using var response = await SendResilientAsync(
            () => client.GetAsync($"/gateway/accounts/{Uri.EscapeDataString(id)}/movements", ct));
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<List<BankMovement>>(ct) ?? [];
    }

    private static async Task<HttpResponseMessage> SendResilientAsync(Func<Task<HttpResponseMessage>> send)
    {
        try
        {
            return await send();
        }
        catch (Exception error) when (error is TimeoutRejectedException or BrokenCircuitException)
        {
            throw new HttpRequestException("XePay upstream request failed or timed out.", error);
        }
    }
}

/// <summary>DI registration entry point for the Ledger bounded context.</summary>
public static class LedgerModule
{
    private const string OutboundUserAgent = "Pumo-Api/1.0";

    public static IServiceCollection AddLedgerModule(this IServiceCollection services)
    {
        services.AddModuleDbContext<LedgerDbContext>("ledger");
        services.AddScoped<ILedgerStore, EfLedgerStore>();
        services.AddHostedService<ArchiveExpiryWorker>();
        services.AddScoped<WalletService>();
        services.AddScoped<LedgerService>();
        services.AddScoped<ILedgerQueryFacade>(sp => sp.GetRequiredService<LedgerService>());
        services.AddScoped<ILedgerCommandFacade>(sp => sp.GetRequiredService<LedgerService>());
        services.AddScoped<BankSynchronization>();
        services.AddScoped<SePayConnectionService>();
        services.AddScoped<LedgerTransfers>();
        return services;
    }

    public static IServiceCollection AddXePayGateway(this IServiceCollection services, string? baseUrl = null)
    {
        var resolvedBase = string.IsNullOrWhiteSpace(baseUrl) ? "http://127.0.0.1:3002" : baseUrl.Trim();
        services.AddHttpClient<XePayGateway>(client =>
        {
            client.BaseAddress = new Uri(resolvedBase);
            client.DefaultRequestHeaders.UserAgent.ParseAdd(OutboundUserAgent);
            client.Timeout = Timeout.InfiniteTimeSpan;
        }).AddStandardResilienceHandler(options => ConfigureIdempotentReadResilience(
            options,
            attemptTimeout: TimeSpan.FromSeconds(5),
            totalTimeout: TimeSpan.FromSeconds(12)));
        services.AddTransient<IBankGateway>(sp => sp.GetRequiredService<XePayGateway>());
        services.AddTransient<IBankSimulatorGateway>(sp => sp.GetRequiredService<XePayGateway>());
        return services;
    }

    public static IServiceCollection AddSePayOAuth(
        this IServiceCollection services,
        SePayOAuthOptions options,
        string tokenEncryptionKey)
    {
        ArgumentNullException.ThrowIfNull(options);
        services.AddSingleton(options);
        services.AddSingleton<ITokenProtector>(_ => new AesGcmTokenProtector(tokenEncryptionKey));
        services.AddHttpClient<SePayOAuthClient>(client =>
        {
            client.DefaultRequestHeaders.UserAgent.ParseAdd(SePayOAuthClient.DefaultUserAgent);
            client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            client.Timeout = Timeout.InfiniteTimeSpan;
        }).ConfigurePrimaryHttpMessageHandler((handler, _) =>
        {
            if (handler is SocketsHttpHandler socketsHandler)
            {
                socketsHandler.AllowAutoRedirect = false;
                socketsHandler.PooledConnectionLifetime = TimeSpan.FromMinutes(2);
            }
        }).AddStandardResilienceHandler(resilience => ConfigureIdempotentReadResilience(
            resilience,
            attemptTimeout: TimeSpan.FromSeconds(15),
            totalTimeout: TimeSpan.FromSeconds(30)));
        services.AddTransient<ISePayOAuthClient>(sp => sp.GetRequiredService<SePayOAuthClient>());
        return services;
    }

    private static void ConfigureIdempotentReadResilience(
        HttpStandardResilienceOptions options,
        TimeSpan attemptTimeout,
        TimeSpan totalTimeout)
    {
        options.AttemptTimeout.Timeout = attemptTimeout;
        options.TotalRequestTimeout.Timeout = totalTimeout;
        options.CircuitBreaker.SamplingDuration = TimeSpan.FromTicks(Math.Max(attemptTimeout.Ticks * 2, TimeSpan.FromSeconds(30).Ticks));
        options.Retry.MaxRetryAttempts = 2;
        options.Retry.Delay = TimeSpan.FromMilliseconds(300);
        options.Retry.BackoffType = DelayBackoffType.Exponential;
        options.Retry.UseJitter = true;
        options.Retry.ShouldHandle = args =>
        {
            var method = args.Outcome.Result?.RequestMessage?.Method ?? args.Context.GetRequestMessage()?.Method;
            var isIdempotentRead = method == HttpMethod.Get;
            return ValueTask.FromResult(isIdempotentRead && HttpClientResiliencePredicates.IsTransient(args.Outcome));
        };
    }
}

internal sealed class ArchiveExpiryWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<ArchiveExpiryWorker> log)
    : LeaderPeriodicWorker(scopes, leaderLock, clock, log, "worker:archive-expiry", TimeSpan.FromHours(1))
{
    protected override Task ExecuteSweepAsync(IServiceProvider services, CancellationToken stoppingToken) =>
        services.GetRequiredService<ILedgerStore>().ExpireArchivesAsync(Clock.GetUtcNow().AddDays(-30), stoppingToken);
}
