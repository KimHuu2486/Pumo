// Purpose: Manage per-user SePay OAuth 2.0 connections, token refresh, user-scoped bank gateways and per-user webhook verification.
using System.Security.Cryptography;
using System.Text;
using Pumo.BuildingBlocks;
using Pumo.Notifications;

namespace Pumo.Ledger;

/// <summary>Application service coordinating per-user SePay OAuth 2.0 token lifecycle and user-isolated gateways.</summary>
public sealed class SePayConnectionService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    ITokenProtector? protector = null,
    ISePayOAuthClient? oauthClient = null,
    IIntegrationEventPublisher? events = null,
    INotificationPublisher? notices = null)
{
    // Fixed stripes bound memory while serializing refreshes for the same owner across request scopes.
    private static readonly SemaphoreSlim[] RefreshLocks =
        Enumerable.Range(0, 256).Select(_ => new SemaphoreSlim(1, 1)).ToArray();

    /// <summary>Identifies the SePay bank connection provider.</summary>
    public const string Provider = "sepay";

    /// <summary>Stores a short-lived one-time state and returns the verifier the web or mobile caller must retain.</summary>
    public async Task<string> RegisterOAuthStateAsync(Guid owner, string state, CancellationToken ct = default)
    {
        var verifier = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.BankConnection, token);
            await store.AddOAuthSessionAsync(new SePayOAuthSession
            {
                StateHash = HashState(state), UserId = owner, CodeChallenge = Challenge(verifier),
                ExpiresAt = clock.GetUtcNow().AddMinutes(10)
            }, clock.GetUtcNow(), token);
            await store.SaveChangesAsync(token);
        }, ct: ct);
        return verifier;
    }

    /// <summary>Consumes a state after validating the caller's S256 proof, before the external code exchange.</summary>
    public Task ConsumeOAuthStateAsync(Guid owner, string state, string? verifier, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(owner, AdvisoryLockNamespaces.BankConnection, token);
            var session = await store.FindOAuthSessionAsync(HashState(state), token);
            if (session is null || session.UserId != owner || session.ExpiresAt <= clock.GetUtcNow() ||
                verifier is null || verifier.Length is < 43 or > 128 ||
                !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(session.CodeChallenge), Encoding.ASCII.GetBytes(Challenge(verifier))))
                throw new LedgerRuleException("Phiên xác thực SePay hoặc mã PKCE không hợp lệ, đã dùng hoặc hết hạn. Vui lòng kết nối lại.");
            await store.RemoveOAuthSessionAsync(session, token);
            await store.SaveChangesAsync(token);
        }, ct: ct);

    private static string HashState(string state) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(state)));
    private static string Challenge(string verifier) => Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)))
        .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>Gets whether server-side SePay OAuth 2.0 credentials and token encryption are configured.</summary>
    public bool IsConfigured => oauthClient is not null && protector is not null;

    /// <summary>Reads the SePay connection status for the specified account.</summary>
    public async Task<SePayConnectionStatus> GetStatusAsync(Guid userId, bool xePayEnabled, CancellationToken ct = default)
    {
        var connection = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
        return new SePayConnectionStatus(
            OAuthEnabled: IsConfigured,
            XePayEnabled: xePayEnabled,
            Connected: connection is not null,
            ConnectedAt: connection?.ConnectedAt,
            WebhookRegistered: !string.IsNullOrWhiteSpace(connection?.RemoteWebhookId));
    }

    /// <summary>Registers or refreshes an HTTPS webhook and reports whether a missing registration was healed.</summary>
    public async Task<bool> EnsureWebhookRegisteredAsync(
        Guid userId,
        string? publicWebhookBaseUrl,
        CancellationToken ct = default,
        bool forceRefresh = false)
    {
        if (!IsConfigured ||
            string.IsNullOrWhiteSpace(publicWebhookBaseUrl) ||
            !Uri.TryCreate(publicWebhookBaseUrl.Trim(), UriKind.Absolute, out var baseUri) ||
            !string.Equals(baseUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var existing = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
        if (existing is null)
        {
            return false;
        }

        var snapshot = (existing.UpdatedAt, existing.WebhookSecret);
        var wasMissing = string.IsNullOrWhiteSpace(existing.RemoteWebhookId);
        if (!wasMissing && !forceRefresh)
        {
            return false;
        }

        string accessToken;
        try
        {
            accessToken = await GetValidAccessTokenAsync(userId, ct);
        }
        catch (LedgerRuleException)
        {
            return false;
        }

        var webhookSecret = !string.IsNullOrWhiteSpace(existing.WebhookSecret)
            ? existing.WebhookSecret
            : Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        var webhookUrl = $"{baseUri.AbsoluteUri.TrimEnd('/')}/api/v1/sepay/webhook/{userId}";

        string? remoteWebhookId;
        try
        {
            remoteWebhookId = await oauthClient!.EnsureWebhookAsync(accessToken, webhookUrl, webhookSecret, ct);
        }
        catch (Exception error) when (error is HttpRequestException or System.Text.Json.JsonException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(remoteWebhookId))
        {
            return false;
        }

        var saved = false;
        string? reassertSecret = null;
        string? reassertProtectedToken = null;
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.BankConnection, token);
            var current = await store.FindBankConnectionAsync(userId, Provider, token);
            if (current is null) return;
            if (current.UpdatedAt != snapshot.UpdatedAt || current.WebhookSecret != snapshot.WebhookSecret)
            {
                if (!string.IsNullOrWhiteSpace(current.WebhookSecret) && current.WebhookSecret != webhookSecret)
                {
                    reassertSecret = current.WebhookSecret;
                    reassertProtectedToken = current.ProtectedAccessToken;
                }
                return;
            }
            current.WebhookSecret = webhookSecret;
            current.RemoteWebhookId = remoteWebhookId;
            current.UpdatedAt = clock.GetUtcNow();
            await store.SaveChangesAsync(token);
            saved = true;
        }, ct: ct);

        if (reassertSecret is not null)
        {
            var reassertToken = accessToken;
            if (!string.IsNullOrWhiteSpace(reassertProtectedToken))
            {
                try
                {
                    reassertToken = UnprotectToken(reassertProtectedToken);
                }
                catch (LedgerRuleException)
                {
                    // Fall back to the token already validated before the lock.
                }
            }

            await TryReassertWebhookAsync(reassertToken, webhookUrl, reassertSecret, ct);
        }
        return saved && wasMissing;
    }

    /// <summary>Builds the SePay OAuth 2.0 authorization URL for the popup flow.</summary>
    public string BuildAuthorizeUrl(string redirectUri, string state)
    {
        EnsureConfigured();
        return oauthClient!.BuildAuthorizeUrl(redirectUri, state);
    }

    /// <summary>Exchanges an OAuth authorization code for encrypted per-user tokens and registers a per-user webhook when HTTPS base URL is configured.</summary>
    public async Task<SePayConnectionStatus> CompleteOAuthAsync(
        Guid userId,
        string code,
        string redirectUri,
        string? publicWebhookBaseUrl,
        bool xePayEnabled,
        CancellationToken ct = default)
    {
        EnsureConfigured();
        if (string.IsNullOrWhiteSpace(code))
        {
            throw new LedgerRuleException("Thiếu mã xác thực OAuth từ SePay.");
        }

        var existing = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
        var snapshot = (existing?.UpdatedAt, existing?.WebhookSecret);
        // Perform external OAuth code exchange outside DB transactions/locks.
        var tokens = await oauthClient!.ExchangeCodeAsync(code.Trim(), redirectUri, ct);
        var webhookSecret = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

        // SePay's documented client flow here has no PKCE parameters. Pumo verifies S256 before this exchange.
        var accounts = await oauthClient.ListAccountsAsync(tokens.AccessToken, ct);
        if (!string.IsNullOrWhiteSpace(existing?.RemoteWebhookId))
        {
            try
            {
                await oauthClient.DeleteWebhookAsync(UnprotectToken(existing.ProtectedAccessToken), existing.RemoteWebhookId, ct);
            }
            catch (Exception error) when (error is HttpRequestException or LedgerRuleException ||
                (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                // A stale remote registration cannot authenticate after the local secret rotation.
            }
        }

        string? remoteWebhookId = null;
        string? webhookUrl = null;
        if (!string.IsNullOrWhiteSpace(publicWebhookBaseUrl) &&
            Uri.TryCreate(publicWebhookBaseUrl.Trim(), UriKind.Absolute, out var baseUri) &&
            string.Equals(baseUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            webhookUrl = $"{baseUri.AbsoluteUri.TrimEnd('/')}/api/v1/sepay/webhook/{userId}";
            try
            {
                remoteWebhookId = await oauthClient.EnsureWebhookAsync(tokens.AccessToken, webhookUrl, webhookSecret, ct);
            }
            catch (Exception error) when (error is HttpRequestException or System.Text.Json.JsonException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                // Best-effort webhook auto-setup; clear stale remote ID if webhook registration failed.
                remoteWebhookId = null;
            }
        }

        var now = clock.GetUtcNow();
        var protectedAccess = protector!.Protect(tokens.AccessToken);
        var protectedRefresh = string.IsNullOrWhiteSpace(tokens.RefreshToken)
            ? null
            : protector.Protect(tokens.RefreshToken);

        var needsRemoteReassert = false;
        var connectionDisconnected = false;
        try
        {
            await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
                await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.BankConnection, token);
                var current = await store.FindBankConnectionAsync(userId, Provider, token);
                if (existing is not null && current is null)
                {
                    connectionDisconnected = true;
                    throw new LedgerRuleException("Kết nối SePay vừa bị ngắt, vui lòng liên kết lại.") { StatusCode = 409 };
                }
                if (current is null)
                {
                    await store.AddBankConnectionAsync(new BankConnection
                    {
                        Id = Guid.NewGuid(),
                        UserId = userId,
                        Provider = Provider,
                        ProtectedAccessToken = protectedAccess,
                        ProtectedRefreshToken = protectedRefresh,
                        AccessTokenExpiresAt = tokens.ExpiresAt,
                        WebhookSecret = webhookSecret,
                        RemoteWebhookId = remoteWebhookId,
                        ConnectedAt = now,
                        UpdatedAt = now
                    }, token);
                }
                else
                {
                    needsRemoteReassert = current.UpdatedAt != snapshot.UpdatedAt || current.WebhookSecret != snapshot.WebhookSecret;
                    current.ProtectedAccessToken = protectedAccess;
                    current.ProtectedRefreshToken = protectedRefresh;

                    current.AccessTokenExpiresAt = tokens.ExpiresAt;
                    current.WebhookSecret = webhookSecret;
                    current.RemoteWebhookId = remoteWebhookId;
                    current.UpdatedAt = now;
                }

                var accountIds = accounts.Select(a => a.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
                foreach (var wallet in await store.ListActiveLinkedWalletsAsync(userId, Provider, token))
                {
                    if (wallet.ProviderAccountId is null || !accountIds.Contains(wallet.ProviderAccountId))
                    {
                        wallet.RequireReconciliation();
                        if (notices is not null)
                            await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
                        events?.Publish(new FinancialStateChangedEvent(userId));
                    }
                }

                await store.SaveChangesAsync(token);
            }, ct: ct);
        }
        catch (LedgerRuleException) when (connectionDisconnected)
        {
            if (!string.IsNullOrWhiteSpace(remoteWebhookId))
                await TryDeleteWebhookAsync(tokens.AccessToken, remoteWebhookId, ct);
            throw;
        }

        if (needsRemoteReassert && webhookUrl is not null)
            await TryReassertWebhookAsync(tokens.AccessToken, webhookUrl, webhookSecret, ct);

        return new SePayConnectionStatus(
            OAuthEnabled: true,
            XePayEnabled: xePayEnabled,
            Connected: true,
            ConnectedAt: existing?.ConnectedAt ?? now,
            WebhookRegistered: !string.IsNullOrWhiteSpace(remoteWebhookId));
    }

    /// <summary>Removes the user's SePay connection and attempts to delete its remote webhook.</summary>
    public async Task DisconnectAsync(Guid userId, CancellationToken ct = default)
    {
        var existing = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
        var snapshot = (existing?.UpdatedAt, existing?.WebhookSecret, existing?.RemoteWebhookId);
        BankConnection? additionalCleanup = null;
        if (IsConfigured)
        {
            if (existing is not null && !string.IsNullOrWhiteSpace(existing.RemoteWebhookId))
            {
                try
                {
                    string? accessToken = null;
                    if (existing.AccessTokenExpiresAt > clock.GetUtcNow())
                    {
                        accessToken = protector!.Unprotect(existing.ProtectedAccessToken);
                    }
                    else if (!string.IsNullOrWhiteSpace(existing.ProtectedRefreshToken))
                    {
                        accessToken = await GetValidAccessTokenAsync(userId, ct);
                    }

                    if (!string.IsNullOrWhiteSpace(accessToken))
                    {
                        await oauthClient!.DeleteWebhookAsync(accessToken, existing.RemoteWebhookId, ct);
                    }
                }
                catch (Exception error) when (error is HttpRequestException or CryptographicException or LedgerRuleException ||
                                              (error is OperationCanceledException && !ct.IsCancellationRequested))
                {
                    // Best-effort remote webhook cleanup; EnsureWebhookAsync also rotates api_key on reconnect.
                }
            }
        }

        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.Owner, token);
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.BankConnection, token);
            var current = await store.FindBankConnectionAsync(userId, Provider, token);
            var linkedWallets = await store.ListActiveLinkedWalletsAsync(userId, Provider, token);
            var changed = false;
            var walletsMarked = false;
            if (current is not null)
            {
                if (current.RemoteWebhookId != snapshot.RemoteWebhookId) additionalCleanup = current;
                await store.RemoveBankConnectionAsync(current, token);
                changed = true;
            }

            foreach (var wallet in linkedWallets)
            {
                if (!wallet.AwaitingReconciliation)
                {
                    wallet.RequireReconciliation();
                    changed = true;
                    walletsMarked = true;
                }

                if (notices is not null)
                {
                    await ReconciliationNotifications.PublishAsync(notices, wallet, clock, token);
                }
            }

            if (changed)
            {
                await store.SaveChangesAsync(token);
            }

            if (walletsMarked)
            {
                events?.Publish(new FinancialStateChangedEvent(userId));
            }
        }, ct: ct);

        if (IsConfigured && additionalCleanup is not null && !string.IsNullOrWhiteSpace(additionalCleanup.RemoteWebhookId))
        {
            try
            {
                await TryDeleteWebhookAsync(UnprotectToken(additionalCleanup.ProtectedAccessToken), additionalCleanup.RemoteWebhookId, ct);
            }
            catch (LedgerRuleException)
            {
                // The local disconnect succeeds even if the saved token can no longer be decrypted.
            }
        }
    }

    /// <summary>Best-effort remote secret repair after committing a concurrent local update.</summary>
    private async Task TryReassertWebhookAsync(string accessToken, string url, string secret, CancellationToken ct)
    {
        try
        {
            await oauthClient!.EnsureWebhookAsync(accessToken, url, secret, ct);
        }
        catch (Exception error) when (error is HttpRequestException or System.Text.Json.JsonException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            // A remote failure must not undo the committed connection state.
        }
    }

    /// <summary>Best-effort cleanup after rollback or after removing a concurrently replaced connection.</summary>
    private async Task TryDeleteWebhookAsync(string accessToken, string webhookId, CancellationToken ct)
    {
        try
        {
            await oauthClient!.DeleteWebhookAsync(accessToken, webhookId, ct);
        }
        catch (Exception error) when (error is HttpRequestException or System.Text.Json.JsonException or LedgerRuleException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            // Remote cleanup must not change the local transaction outcome.
        }
    }

    /// <summary>Returns a decrypted access token, refreshing expiring tokens when possible.</summary>
    public async Task<string> GetValidAccessTokenAsync(Guid userId, CancellationToken ct = default)
    {
        EnsureConfigured();
        var refreshLock = RefreshLocks[(uint)userId.GetHashCode() % (uint)RefreshLocks.Length];
        await refreshLock.WaitAsync(ct);
        try
        {
            // Re-read after taking the gate so a waiting request observes the rotated tokens.
            return await GetValidAccessTokenCoreAsync(userId, ct);
        }
        finally
        {
            refreshLock.Release();
        }
    }

    /// <summary>Reads or refreshes tokens while the owner's local refresh gate is held.</summary>
    private async Task<string> GetValidAccessTokenCoreAsync(Guid userId, CancellationToken ct)
    {
        EnsureConfigured();
        var connection = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct)
            ?? throw new LedgerRuleException("Bạn chưa kết nối tài khoản SePay. Hãy bấm Kết nối SePay trước.");

        var now = clock.GetUtcNow();
        if (connection.AccessTokenExpiresAt > now.AddMinutes(2))
        {
            return UnprotectToken(connection.ProtectedAccessToken);
        }

        if (string.IsNullOrWhiteSpace(connection.ProtectedRefreshToken))
        {
            throw new LedgerRuleException("Phiên SePay đã hết hạn. Vui lòng kết nối lại SePay.");
        }

        var refreshToken = UnprotectToken(connection.ProtectedRefreshToken);
        OAuthTokenSet refreshed;
        try
        {
            refreshed = await oauthClient!.RefreshTokenAsync(refreshToken, ct);
        }
        catch (HttpRequestException)
        {
            var latest = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
            var refreshedNow = clock.GetUtcNow();
            if (latest is not null &&
                (latest.AccessTokenExpiresAt > refreshedNow.AddMinutes(1) ||
                 (!string.Equals(latest.ProtectedRefreshToken, connection.ProtectedRefreshToken, StringComparison.Ordinal) &&
                  latest.AccessTokenExpiresAt > refreshedNow)))
            {
                return UnprotectToken(latest.ProtectedAccessToken);
            }

            throw new LedgerRuleException("Phiên SePay đã hết hạn hoặc bị thu hồi. Vui lòng kết nối lại SePay.");
        }

        var protectedAccess = protector!.Protect(refreshed.AccessToken);
        var protectedRefresh = string.IsNullOrWhiteSpace(refreshed.RefreshToken)
            ? connection.ProtectedRefreshToken
            : protector.Protect(refreshed.RefreshToken);

        string? winnerAccessToken = null;
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(userId, AdvisoryLockNamespaces.BankConnection, token);
            var current = await store.FindBankConnectionAsync(userId, Provider, token);
            if (current is not null)
            {
                if (current.AccessTokenExpiresAt > refreshed.ExpiresAt)
                {
                    winnerAccessToken = UnprotectToken(current.ProtectedAccessToken);
                    return;
                }

                current.ProtectedAccessToken = protectedAccess;
                current.ProtectedRefreshToken = protectedRefresh;
                current.AccessTokenExpiresAt = refreshed.ExpiresAt;
                current.UpdatedAt = clock.GetUtcNow();
                await store.SaveChangesAsync(token);
            }
        }, ct: ct);

        return winnerAccessToken ?? refreshed.AccessToken;
    }

    /// <summary>Creates a user-scoped bank gateway backed by that user's SePay OAuth tokens.</summary>
    public IBankGateway CreateUserGateway(Guid userId)
    {
        EnsureConfigured();
        return new UserScopedSePayGateway(this, oauthClient!, userId);
    }

    /// <summary>Verifies the user's webhook API key with constant-time comparison.</summary>
    public async Task<bool> VerifyWebhookSecretAsync(Guid userId, string suppliedSecret, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(suppliedSecret))
        {
            return false;
        }

        var connection = await store.FindBankConnectionReadOnlyAsync(userId, Provider, ct);
        if (connection is null || string.IsNullOrWhiteSpace(connection.WebhookSecret))
        {
            return false;
        }

        var expected = Encoding.UTF8.GetBytes(connection.WebhookSecret);
        var actual = Encoding.UTF8.GetBytes(suppliedSecret.Trim());
        return expected.Length == actual.Length && CryptographicOperations.FixedTimeEquals(expected, actual);
    }

    private string UnprotectToken(string protectedValue)
    {
        try
        {
            return protector!.Unprotect(protectedValue);
        }
        catch (CryptographicException)
        {
            throw new LedgerRuleException("Khóa mã hóa SePay đã thay đổi. Vui lòng kết nối lại SePay.");
        }
    }

    private void EnsureConfigured()
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("SePay OAuth 2.0 chưa được cấu hình (cần SePay:ClientId và SePay:ClientSecret).");
        }
    }

    private sealed class UserScopedSePayGateway(
        SePayConnectionService connections,
        ISePayOAuthClient client,
        Guid userId) : IBankGateway
    {
        public async Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(CancellationToken ct)
        {
            var token = await connections.GetValidAccessTokenAsync(userId, ct);
            return await client.ListAccountsAsync(token, ct);
        }

        public async Task<LinkedAccount> ReadAccountAsync(string id, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                throw new LedgerRuleException("Chọn tài khoản ngân hàng SePay.");
            }

            var normalized = id.Trim();
            var accounts = await ListAccountsAsync(ct);
            return accounts.FirstOrDefault(account => string.Equals(account.Id, normalized, StringComparison.OrdinalIgnoreCase))
                ?? throw new LedgerRuleException("Không tìm thấy tài khoản ngân hàng trên SePay.");
        }

        public async Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct) =>
            (await ListMovementPageAsync(id, ct)).Movements;

        public async Task<BankMovementPage> ListMovementPageAsync(string id, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                return new BankMovementPage([], IsTruncated: false);
            }

            var token = await connections.GetValidAccessTokenAsync(userId, ct);
            return await client.ListMovementPageAsync(token, id.Trim(), ct);
        }
    }
}
