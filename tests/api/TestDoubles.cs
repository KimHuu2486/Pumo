// Purpose: Provide shared in-memory test doubles, fake clocks, HTTP handlers, auth handlers and facade bases across API unit tests.
using System.Collections.Concurrent;
using System.Data;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Pumo.BuildingBlocks;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Pumi;
using Pumo.Shared;

namespace Pumo.Api.Tests;

internal sealed class FakeTimeProvider(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Current { get; set; } = now;
    public override DateTimeOffset GetUtcNow() => Current;
    public void Advance(TimeSpan delta) => Current = Current.Add(delta);
}

internal sealed class InMemoryUnitOfWork(Func<Action>? beginSnapshot = null) : IUnitOfWork, IDisposable
{
    private readonly ConcurrentDictionary<(int NamespaceId, string Key), SemaphoreSlim> _advisoryLocks = new();
    private readonly AsyncLocal<TransactionFrame?> _currentFrame = new();
    private int _transactionCount;
    private int _activeTransactions;
    private int _activeLocks;

    public int TransactionCount => Volatile.Read(ref _transactionCount);
    public int ActiveTransactions => Volatile.Read(ref _activeTransactions);
    public int ActiveLocks => Volatile.Read(ref _activeLocks);
    public bool InTransaction => _currentFrame.Value is not null || ActiveTransactions > 0;

    public void Dispose()
    {
        foreach (var entry in _advisoryLocks.Values)
        {
            entry.Dispose();
        }

        _advisoryLocks.Clear();
    }

    public Task ExecuteInTransactionAsync(
        Func<CancellationToken, Task> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default) =>
        ExecuteInTransactionAsync(async token =>
        {
            await operation(token);
            return true;
        }, isolationLevel, ct);

    public async Task<T> ExecuteInTransactionAsync<T>(
        Func<CancellationToken, Task<T>> operation,
        IsolationLevel isolationLevel = IsolationLevel.ReadCommitted,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(operation);

        if (_currentFrame.Value is { } ambient)
        {
            if (PostgresUnitOfWork.IsStricterIsolation(isolationLevel, ambient.IsolationLevel))
            {
                throw new InvalidOperationException(
                    $"Cannot nest transaction requesting stricter isolation level {isolationLevel} inside active {ambient.IsolationLevel} transaction.");
            }

            return await operation(ct);
        }

        var frame = new TransactionFrame(isolationLevel, beginSnapshot?.Invoke());
        _currentFrame.Value = frame;
        Interlocked.Increment(ref _transactionCount);
        Interlocked.Increment(ref _activeTransactions);
        try
        {
            return await operation(ct);
        }
        catch
        {
            frame.RollbackSnapshot?.Invoke();
            throw;
        }
        finally
        {
            _currentFrame.Value = null;
            Interlocked.Decrement(ref _activeTransactions);
            frame.ReleaseAll(ref _activeLocks);
        }
    }

    public Task AcquireOwnerLockAsync(Guid ownerId, int namespaceId = AdvisoryLockNamespaces.Owner, CancellationToken ct = default) =>
        AcquireKeyLockAsync(ownerId.ToString(), namespaceId, ct);

    public async Task AcquireKeyLockAsync(string key, int namespaceId, CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        var frame = _currentFrame.Value
            ?? throw new InvalidOperationException("PostgreSQL transaction-scoped advisory locks require an active transaction.");

        var lockId = (namespaceId, key);
        if (!frame.HeldLocks.Add(lockId))
        {
            return;
        }

        var semaphore = _advisoryLocks.GetOrAdd(lockId, static _ => new SemaphoreSlim(1, 1));
        try
        {
            await semaphore.WaitAsync(ct);
        }
        catch
        {
            frame.HeldLocks.Remove(lockId);
            throw;
        }

        frame.AcquiredSemaphores.Add(semaphore);
        Interlocked.Increment(ref _activeLocks);

        if (frame.AcquiredSemaphores.Count == 1 && beginSnapshot is not null)
        {
            frame.RollbackSnapshot = beginSnapshot.Invoke();
        }
    }

    private sealed class TransactionFrame(IsolationLevel isolationLevel, Action? rollbackSnapshot)
    {
        public IsolationLevel IsolationLevel { get; } = isolationLevel;
        public Action? RollbackSnapshot { get; set; } = rollbackSnapshot;
        public HashSet<(int NamespaceId, string Key)> HeldLocks { get; } = [];
        public List<SemaphoreSlim> AcquiredSemaphores { get; } = [];

        public void ReleaseAll(ref int activeLocksCounter)
        {
            for (var i = AcquiredSemaphores.Count - 1; i >= 0; i--)
            {
                Interlocked.Decrement(ref activeLocksCounter);
                AcquiredSemaphores[i].Release();
            }

            AcquiredSemaphores.Clear();
            HeldLocks.Clear();
        }
    }
}

internal sealed class StubHttpHandler(
    Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
{
    public StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> responder)
        : this((req, _) => Task.FromResult(responder(req)))
    {
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
        handler(request, cancellationToken);
}

internal sealed class TestUserAuthHandlerOptions : AuthenticationSchemeOptions
{
    public bool RequireHeader { get; set; }
    public Guid DefaultUserId { get; set; } = Guid.Parse("11111111-1111-4111-8111-111111111111");
}

internal sealed class TestUserAuthHandler(
    IOptionsMonitor<TestUserAuthHandlerOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder) : AuthenticationHandler<TestUserAuthHandlerOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        Guid userId;
        if (Request.Headers.TryGetValue("X-Test-User", out var rawUser) && Guid.TryParse(rawUser, out var parsed))
        {
            userId = parsed;
        }
        else if (Options.RequireHeader)
        {
            return Task.FromResult(AuthenticateResult.NoResult());
        }
        else
        {
            userId = Options.DefaultUserId;
        }

        var identity = new ClaimsIdentity(
            [
                new Claim("sub", userId.ToString()),
                new Claim("sid", Guid.NewGuid().ToString()),
                new Claim("role", AccountRoleCodes.UserCode),
                new Claim(ClaimTypes.Role, AccountRoleCodes.UserCode)
            ],
            Scheme.Name,
            "sub",
            "role");
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
    }
}

internal sealed class RecordingNotificationPublisher : INotificationPublisher
{
    public List<NotificationRequest> Published { get; } = [];

    public Task PublishAsync(NotificationRequest request, CancellationToken ct = default)
    {
        Published.Add(request);
        return Task.CompletedTask;
    }

    public Task ResolveAsync(Guid userId, string targetType, Guid targetId, CancellationToken ct = default) =>
        Task.CompletedTask;
}

internal sealed class RecordingIntegrationEventPublisher : IIntegrationEventPublisher
{
    public List<IIntegrationEvent> Published { get; } = [];

    public void Publish<TEvent>(TEvent integrationEvent) where TEvent : class, IIntegrationEvent =>
        Published.Add(integrationEvent);
}

internal sealed class InMemoryPumiStore : IDraftStore
{
    private readonly object _sync = new();
    private readonly List<Draft> _drafts = [];
    private readonly List<Draft> _pendingDrafts = [];
    private readonly List<PumiInteraction> _interactions = [];
    private readonly List<PumiInteraction> _pendingInteractions = [];

    public (List<Draft> Drafts, List<PumiInteraction> Interactions) Snapshot()
    {
        lock (_sync)
        {
            return (_drafts.Select(CloneDraft).ToList(), [.. _interactions]);
        }
    }

    public void Restore((List<Draft> Drafts, List<PumiInteraction> Interactions) snapshot)
    {
        lock (_sync)
        {
            _drafts.Clear();
            _drafts.AddRange(snapshot.Drafts.Select(CloneDraft));
            _pendingDrafts.Clear();
            _interactions.Clear();
            _interactions.AddRange(snapshot.Interactions);
            _pendingInteractions.Clear();
        }
    }

    public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct)
    {
        lock (_sync)
        {
            return Task.FromResult(_drafts.SingleOrDefault(x => x.UserId == userId && x.Id == draftId));
        }
    }

    public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct)
    {
        lock (_sync)
        {
            return Task.FromResult(_drafts.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
        }
    }

    public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct)
    {
        lock (_sync)
        {
            return Task.FromResult(_drafts.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
        }
    }

    public Task AddDraftAsync(Draft draft, CancellationToken ct)
    {
        lock (_sync)
        {
            _pendingDrafts.Add(draft);
        }

        return Task.CompletedTask;
    }

    public Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct)
    {
        lock (_sync)
        {
            return Task.FromResult(_interactions.SingleOrDefault(x => x.UserId == userId && x.RequestId == requestId));
        }
    }

    public Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct)
    {
        lock (_sync)
        {
            return Task.FromResult(_interactions.Count(x => x.UserId == userId && x.BusinessDate == businessDate));
        }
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
            _drafts.AddRange(_pendingDrafts);
            _pendingDrafts.Clear();
            _interactions.AddRange(_pendingInteractions);
            _pendingInteractions.Clear();
        }

        return Task.CompletedTask;
    }

    private static Draft CloneDraft(Draft source)
    {
        var copy = new Draft
        {
            Id = source.Id,
            UserId = source.UserId,
            RequestId = source.RequestId,
            Text = source.Text,
            AmountVnd = source.AmountVnd,
            IsExpense = source.IsExpense,
            BusinessDate = source.BusinessDate,
            ReceiptDate = source.ReceiptDate,
            Merchant = source.Merchant,
            ExpiresAt = source.ExpiresAt,
            Note = source.Note,
            OccurredDate = source.OccurredDate,
            SourceWalletId = source.SourceWalletId,
            PurposeWalletId = source.PurposeWalletId,
            GoalId = source.GoalId,
            CandidatesJson = source.CandidatesJson
        };
        if (source.TransactionId is Guid txId)
        {
            copy.Confirm(txId);
        }
        else if (source.Cancelled)
        {
            copy.Cancel();
        }

        return copy;
    }
}

internal abstract class StubLedgerQueryFacadeBase : ILedgerQueryFacade
{
    public virtual Task<long> GetConfirmedBalanceAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0L);
    public virtual Task<Dictionary<Guid, long>> GetPurposeSpendingAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
        Task.FromResult(new Dictionary<Guid, long>());
    public virtual Task<LedgerPeriodSnapshot> GetPeriodSnapshotAsync(Guid userId, DateOnly startOn, DateOnly endOnExclusive, CancellationToken ct = default) =>
        throw new NotImplementedException();
    public virtual Task<IReadOnlyList<Guid>> ListWalletOwnersAsync(CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<Guid>>([]);
    public virtual Task<int> CountUnclassifiedEntriesAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(0);
    public virtual Task<bool> IsPurposeActiveAsync(Guid userId, Guid purposeId, CancellationToken ct = default) => Task.FromResult(false);
    public virtual Task<bool> HasManualWalletAsync(Guid userId, CancellationToken ct = default) => Task.FromResult(true);
    public virtual Task<bool> OwnsSourceWalletAsync(Guid userId, Guid walletId, CancellationToken ct = default) => Task.FromResult(true);
    public virtual Task<EntrySummary> GetEntryAsync(Guid userId, Guid entryId, CancellationToken ct = default) => throw new NotImplementedException();
    public virtual Task<IReadOnlyList<WalletSummary>> ListSourceWalletsAsync(Guid userId, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<WalletSummary>>([]);
    public virtual Task<IReadOnlyList<PurposeSummary>> ListPurposeWalletsAsync(Guid userId, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<PurposeSummary>>([]);
    public virtual Task<IReadOnlyList<SpendingGroup>> GetScopedReportAsync(
        Guid userId,
        DateOnly startOn,
        DateOnly endOnExclusive,
        Guid? sourceWalletId = null,
        Guid? purposeWalletId = null,
        CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<SpendingGroup>>([]);
}

internal abstract class StubLedgerCommandFacadeBase : StubLedgerQueryFacadeBase, ILedgerCommandFacade
{
    public virtual Task<EntrySummary> RecordManualEntryInTransactionAsync(RecordManualEntryCommand command, CancellationToken ct = default) =>
        throw new NotImplementedException();
    public virtual Task<EntrySummary> AssignGoalInTransactionAsync(Guid userId, Guid entryId, Guid goalId, CancellationToken ct = default) =>
        throw new NotImplementedException();
    public virtual Task AdjustManualGoalExpenseInTransactionAsync(
        Guid userId,
        Guid entryId,
        Guid goalId,
        long amountVnd,
        bool remove,
        CancellationToken ct = default,
        Guid? sourceWalletId = null,
        DateTimeOffset? occurredAt = null,
        string? note = null) =>
        throw new NotImplementedException();
    public virtual Task ResumeUnreconciledBalancesFromAsync(Guid owner, DateTimeOffset start, CancellationToken ct = default) =>
        Task.CompletedTask;
}
