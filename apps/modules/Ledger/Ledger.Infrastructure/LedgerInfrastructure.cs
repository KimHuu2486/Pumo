// Purpose: Implement EF Core Ledger persistence, XePay HTTP gateway adapter and DI registration for Ledger.
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Http.Resilience;
using Microsoft.Extensions.Logging;
using Polly;
using Polly.CircuitBreaker;
using Polly.Timeout;
using Pumo.BuildingBlocks.Infrastructure;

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

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("ledger");

        var source = modelBuilder.Entity<SourceWallet>();
        source.ToTable("source_wallets", table =>
            table.HasCheckConstraint("nonnegative_manual_balance", """ "ProviderAccountId" IS NOT NULL OR "BalanceVnd" >= 0 """));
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
        entry.HasIndex(x => new { x.UserId, x.CreatedAt });
        entry.HasIndex(x => new { x.UserId, x.OccurredAt, x.Id });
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
    }
}

/// <summary>EF Core implementation of ILedgerStore.</summary>
internal sealed class EfLedgerStore(LedgerDbContext db, TimeProvider clock) : ILedgerStore
{
    private IQueryable<SourceWallet> ActiveSources => db.SourceWallets.Where(x => x.ArchivedAt == null && x.DeletedAt == null);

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

    public Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct) =>
        ActiveSources.Where(x => x.UserId == owner && x.ExcludeBalanceUntil == DateTimeOffset.MaxValue)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ExcludeBalanceUntil, start), ct);

    public Task ExpireArchivesAsync(DateTimeOffset cutoff, CancellationToken ct) =>
        db.SourceWallets.Where(x => x.DeletedAt == null && x.ArchivedAt <= cutoff)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.DeletedAt, x => x.ArchivedAt!.Value.AddDays(30))
                .SetProperty(x => x.Name, "Ví đã xóa")
                .SetProperty(x => x.Provider, (string?)null)
                .SetProperty(x => x.ProviderAccountId, (string?)null)
                .SetProperty(x => x.BalanceVnd, x => x.BalanceVnd < 0 ? 0 : x.BalanceVnd), ct);

    public Task<long> SumConfirmedBalanceAsync(Guid userId, CancellationToken ct) =>
        ActiveSources.Where(x => x.UserId == userId && (x.ExcludeBalanceUntil == null || x.ExcludeBalanceUntil <= clock.GetUtcNow())).SumAsync(x => x.BalanceVnd, ct);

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
            x => (x.Provider == provider && x.ProviderAccountId == providerAccountId) ||
                 (x.DeletedAt == null && x.UserId == userId && x.Id != excludeWalletId && x.NormalizedName == normalizedName), ct);

    public async Task<HashSet<string>> ListLinkedAccountIdsAsync(string provider, CancellationToken ct) =>
        (await db.SourceWallets
            .Where(x => x.Provider == provider && x.ProviderAccountId != null)
            .Select(x => x.ProviderAccountId!)
            .ToListAsync(ct))
        .ToHashSet(StringComparer.Ordinal);

    public Task<Guid?> FindOwnerByLinkedAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
        db.SourceWallets
            .Where(x => x.Provider == provider && x.ProviderAccountId == providerAccountId)
            .Select(x => (Guid?)x.UserId)
            .SingleOrDefaultAsync(ct);

    public Task<string?> FindLinkedAccountIdAsync(Guid userId, Guid walletId, string provider, CancellationToken ct) =>
        ActiveSources
            .Where(x => x.UserId == userId && x.Id == walletId && x.Provider == provider)
            .Select(x => x.ProviderAccountId)
            .SingleOrDefaultAsync(ct);

    public Task<SourceWallet?> FindSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct) =>
        ActiveSources.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == walletId, ct);

    public Task<SourceWallet?> FindLinkedWalletByAccountAsync(string provider, string providerAccountId, CancellationToken ct) =>
        ActiveSources.SingleOrDefaultAsync(x => x.Provider == provider && x.ProviderAccountId == providerAccountId, ct);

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
            .Select(x => new WalletSummary(
                x.Id, x.Name, x.BalanceVnd, x.Provider, x.AwaitingReconciliation,
                x.ProviderAccountId, x.SourceType, x.Color, x.Icon, x.BalanceConfirmedAt, x.ArchivedAt, x.DeletedAt, x.ExcludeBalanceUntil))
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

    public Task<LedgerEntry?> FindEntryAsync(Guid userId, Guid entryId, CancellationToken ct) =>
        db.Entries.SingleOrDefaultAsync(x => x.UserId == userId && x.Id == entryId, ct);

    public Task<LedgerEntry?> FindEntryIncludingDeletedByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
        db.Entries.IgnoreQueryFilters().SingleOrDefaultAsync(x => x.UserId == userId && x.RequestId == requestId, ct);

    public Task<List<LedgerEntry>> FindEntriesByIdsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
        db.Entries.Where(x => x.UserId == userId && ids.Contains(x.Id)).ToListAsync(ct);

    public Task<bool> ProviderMovementExistsAsync(Guid walletId, string providerEventId, CancellationToken ct) =>
        db.Entries.AnyAsync(x => x.SourceWalletId == walletId && x.ProviderEventId == providerEventId, ct);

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

    public Task<List<EntrySummary>> ListEntriesAsync(Guid userId, int limit, int offset, CancellationToken ct) =>
        db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId)
            .OrderByDescending(x => x.OccurredAt)
            .ThenByDescending(x => x.Id)
            .Skip(offset)
            .Take(limit)
            .Select(x => new EntrySummary(
                x.Id, x.SourceWalletId, x.PurposeWalletId, x.AmountVnd, x.IsExpense,
                x.OccurredAt, x.Note, x.ProviderEventId, x.IsClassified, x.TransferId, x.GoalId))
            .ToListAsync(ct);

    public Task<List<SpendingGroup>> AggregateReportAsync(
        Guid userId,
        DateTimeOffset fromUtc,
        DateTimeOffset untilUtc,
        CancellationToken ct) =>
        db.Entries.AsNoTracking()
            .Where(x => x.UserId == userId && x.TransferId == null && x.OccurredAt >= fromUtc && x.OccurredAt < untilUtc)
            .GroupBy(x => new { x.PurposeWalletId, x.GoalId, x.IsExpense })
            .Select(x => new SpendingGroup(x.Key.PurposeWalletId, x.Key.GoalId, x.Key.IsExpense, x.Sum(y => y.AmountVnd)))
            .ToListAsync(ct);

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
            .Select(x => new SpendingGroup(x.Key.PurposeWalletId, x.Key.GoalId, x.Key.IsExpense, x.Sum(y => y.AmountVnd)))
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
        services.AddScoped<LedgerReports>();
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
        services.AddSingleton(options);
        services.AddSingleton<ITokenProtector>(_ => new AesGcmTokenProtector(tokenEncryptionKey));
        services.AddHttpClient<SePayOAuthClient>(client =>
        {
            client.DefaultRequestHeaders.UserAgent.ParseAdd(OutboundUserAgent);
            client.Timeout = Timeout.InfiniteTimeSpan;
        }).AddStandardResilienceHandler(options => ConfigureIdempotentReadResilience(
            options,
            attemptTimeout: TimeSpan.FromSeconds(10),
            totalTimeout: TimeSpan.FromSeconds(20)));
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
            var isIdempotentRead = method == HttpMethod.Get || method == HttpMethod.Head || method == HttpMethod.Options;
            return ValueTask.FromResult(isIdempotentRead && HttpClientResiliencePredicates.IsTransient(args.Outcome));
        };
    }
}

internal sealed class ArchiveExpiryWorker(
    IServiceScopeFactory scopes,
    PostgresWorkerLeaderLock leaderLock,
    TimeProvider clock,
    ILogger<ArchiveExpiryWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), clock);
        do
        {
            try
            {
                await using var lease = await leaderLock.TryAcquireAsync("worker:archive-expiry", stoppingToken);
                if (lease is null)
                {
                    continue;
                }

                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<ILedgerStore>().ExpireArchivesAsync(clock.GetUtcNow().AddDays(-30), stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                log.LogError(e, "Unable to expire archived source wallets");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
