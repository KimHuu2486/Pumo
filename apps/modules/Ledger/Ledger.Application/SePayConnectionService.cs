// Purpose: Define the application service contract for per-user SePay OAuth 2.0 connections, token refresh and webhook verification.
using Pumo.BuildingBlocks;

namespace Pumo.Ledger;

/// <summary>Application service coordinating per-user SePay OAuth 2.0 token lifecycle and user-isolated gateways.</summary>
public sealed class SePayConnectionService(
    IUnitOfWork unitOfWork,
    ILedgerStore store,
    TimeProvider clock,
    ITokenProtector? protector = null,
    ISePayOAuthClient? oauthClient = null)
{
    public const string Provider = "sepay";

    /// <summary>Gets whether server-side SePay OAuth 2.0 credentials and token encryption are configured.</summary>
    public bool IsConfigured => oauthClient is not null && protector is not null;

    /// <summary>Reads the SePay connection status for the specified account.</summary>
    public Task<SePayConnectionStatus> GetStatusAsync(Guid userId, bool xePayEnabled, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.SePayConnectionService.GetStatusAsync");

    /// <summary>Builds the SePay OAuth 2.0 authorization URL for the popup flow.</summary>
    public string BuildAuthorizeUrl(string redirectUri, string state)
    {
        EnsureConfigured();
        return oauthClient!.BuildAuthorizeUrl(redirectUri, state);
    }

    /// <summary>Exchanges an OAuth authorization code for encrypted per-user tokens and registers a per-user webhook when HTTPS base URL is configured.</summary>
    public Task<SePayConnectionStatus> CompleteOAuthAsync(
        Guid userId,
        string code,
        string redirectUri,
        string? publicWebhookBaseUrl,
        bool xePayEnabled,
        CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.SePayConnectionService.CompleteOAuthAsync");

    /// <summary>Removes the stored SePay OAuth 2.0 connection for the specified user.</summary>
    public Task DisconnectAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.SePayConnectionService.DisconnectAsync");

    /// <summary>Returns a valid decrypted access token for the user, refreshing automatically when near expiry.</summary>
    public Task<string> GetValidAccessTokenAsync(Guid userId, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.SePayConnectionService.GetValidAccessTokenAsync");

    /// <summary>Creates a user-scoped bank gateway backed by that user's SePay OAuth tokens.</summary>
    public IBankGateway CreateUserGateway(Guid userId)
    {
        EnsureConfigured();
        return new UserScopedSePayGateway(this, oauthClient!, userId);
    }

    /// <summary>Verifies the per-user webhook API key sent by SePay using constant-time comparison.</summary>
    public Task<bool> VerifyWebhookSecretAsync(Guid userId, string suppliedSecret, CancellationToken ct = default) =>
        throw new NotImplementedException("TODO: Pumo.Ledger.SePayConnectionService.VerifyWebhookSecretAsync");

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

        public async Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string id, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                return [];
            }

            var token = await connections.GetValidAccessTokenAsync(userId, ct);
            return await client.ListMovementsAsync(token, id.Trim(), ct);
        }
    }
}
