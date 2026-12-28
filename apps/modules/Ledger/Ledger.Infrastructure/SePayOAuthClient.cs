// Purpose: Implement SePay OAuth 2.0 HTTP client (authorize/token/refresh/accounts/transactions/webhooks) and AES-256-GCM token protection.
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Polly.CircuitBreaker;
using Polly.Timeout;
using Pumo.BuildingBlocks.Infrastructure;

namespace Pumo.Ledger;

/// <summary>Configuration options for the SePay OAuth 2.0 integration.</summary>
public sealed record SePayOAuthOptions(
    string ClientId,
    string ClientSecret,
    string OAuthBaseUrl = "https://my.sepay.vn/",
    string ApiBaseUrl = "https://my.sepay.vn/api/v1/",
    string Scopes = "bank-account:read transaction:read webhook:read webhook:write");

/// <summary>Pure-.NET AES-256-GCM authenticated encryption protector for OAuth tokens stored in PostgreSQL.</summary>
public sealed class AesGcmTokenProtector : ITokenProtector
{
    private const byte FormatVersion = 0x01;
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private readonly byte[] _key;

    /// <summary>Initializes a new AES-256-GCM token protector from key material.</summary>
    public AesGcmTokenProtector(string secretMaterial)
    {
        if (string.IsNullOrWhiteSpace(secretMaterial))
        {
            throw new InvalidOperationException("Token encryption key material cannot be empty.");
        }

        _key = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.sepay.token.v1:{secretMaterial}"));
    }

    /// <inheritdoc />
    public string Protect(string plaintext)
    {
        var plainBytes = Encoding.UTF8.GetBytes(plaintext);
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var cipher = new byte[plainBytes.Length];
        var tag = new byte[TagSize];

        using var aes = new AesGcm(_key, TagSize);
        aes.Encrypt(nonce, plainBytes, cipher, tag);

        var payload = new byte[1 + NonceSize + TagSize + cipher.Length];
        payload[0] = FormatVersion;
        Buffer.BlockCopy(nonce, 0, payload, 1, NonceSize);
        Buffer.BlockCopy(tag, 0, payload, 1 + NonceSize, TagSize);
        Buffer.BlockCopy(cipher, 0, payload, 1 + NonceSize + TagSize, cipher.Length);
        return Convert.ToBase64String(payload);
    }

    /// <inheritdoc />
    public string Unprotect(string protectedText)
    {
        byte[] payload;
        try
        {
            payload = Convert.FromBase64String(protectedText);
        }
        catch (FormatException error)
        {
            throw new CryptographicException("Invalid protected token encoding.", error);
        }

        if (payload.Length < 1 + NonceSize + TagSize || payload[0] != FormatVersion)
        {
            throw new CryptographicException("Unsupported protected token payload.");
        }

        var nonce = payload.AsSpan(1, NonceSize);
        var tag = payload.AsSpan(1 + NonceSize, TagSize);
        var cipher = payload.AsSpan(1 + NonceSize + TagSize);
        var plainBytes = new byte[cipher.Length];

        using var aes = new AesGcm(_key, TagSize);
        aes.Decrypt(nonce, cipher, tag, plainBytes);
        return Encoding.UTF8.GetString(plainBytes);
    }
}

/// <summary>HTTP adapter for SePay OAuth 2.0 authorization, token refresh, bank account listing, transaction sync and webhook registration.</summary>
public sealed class SePayOAuthClient(
    HttpClient http,
    SePayOAuthOptions options,
    TimeProvider clock,
    ILogger<SePayOAuthClient>? logger = null) : ISePayOAuthClient
{
    /// <summary>Browser-compatible default User-Agent preventing Cloudflare empty-UA or bot-UA HTTP 403 blocks.</summary>
    public const string DefaultUserAgent = "Mozilla/5.0 (compatible; PumoFinance/1.0)";

    private const string DefaultApiRoot = "https://my.sepay.vn/api/v1";

    private string OAuthRoot => options.OAuthBaseUrl.Trim().TrimEnd('/');
    private string ApiRoot => string.IsNullOrWhiteSpace(options.ApiBaseUrl)
        ? DefaultApiRoot
        : options.ApiBaseUrl.Trim().TrimEnd('/');

    /// <inheritdoc />
    public string BuildAuthorizeUrl(string redirectUri, string state)
    {
        var query = string.Join(
            "&",
            "response_type=code",
            $"client_id={Uri.EscapeDataString(options.ClientId)}",
            $"redirect_uri={Uri.EscapeDataString(redirectUri)}",
            $"scope={Uri.EscapeDataString(options.Scopes)}",
            $"state={Uri.EscapeDataString(state)}");
        return $"{OAuthRoot}/oauth/authorize?{query}";
    }

    /// <inheritdoc />
    public Task<OAuthTokenSet> ExchangeCodeAsync(string code, string redirectUri, CancellationToken ct) =>
        RequestTokensAsync(
            new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code",
                ["code"] = code,
                ["redirect_uri"] = redirectUri,
                ["client_id"] = options.ClientId,
                ["client_secret"] = options.ClientSecret
            },
            ct);

    /// <inheritdoc />
    public Task<OAuthTokenSet> RefreshTokenAsync(string refreshToken, CancellationToken ct) =>
        RequestTokensAsync(
            new Dictionary<string, string>
            {
                ["grant_type"] = "refresh_token",
                ["refresh_token"] = refreshToken,
                ["client_id"] = options.ClientId,
                ["client_secret"] = options.ClientSecret
            },
            ct);

    /// <inheritdoc />
    public async Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(string accessToken, CancellationToken ct)
    {
        using var response = await SendAuthorizedAsync(HttpMethod.Get, $"{ApiRoot}/bank-accounts?limit=100", accessToken, ct);
        response.EnsureSuccessStatusCode();

        using var document = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
            ?? throw new HttpRequestException("SePay returned an empty bank accounts response.");

        var now = clock.GetUtcNow();
        var result = new List<LinkedAccount>();
        foreach (var item in ExtractArray(document.RootElement, "data", "bankaccounts"))
        {
            if (TryParseAccount(item, now, out var account))
            {
                result.Add(account);
            }
        }

        return result;
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string accessToken, string accountNumber, CancellationToken ct) =>
        (await ListMovementPageAsync(accessToken, accountNumber, ct)).Movements;

    /// <inheritdoc />
    public async Task<BankMovementPage> ListMovementPageAsync(string accessToken, string accountNumber, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(accountNumber);
        const int PageSize = 100;
        const int MaxPages = 5;
        var encoded = Uri.EscapeDataString(accountNumber.Trim());
        var result = new List<BankMovement>();
        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        var isTruncated = false;

        for (var page = 1; page <= MaxPages + 1; page++)
        {
            var url = page == 1
                ? $"{ApiRoot}/transactions?account_number={encoded}&limit={PageSize}"
                : $"{ApiRoot}/transactions?account_number={encoded}&limit={PageSize}&page={page}";
            using var response = await SendAuthorizedAsync(HttpMethod.Get, url, accessToken, ct);
            response.EnsureSuccessStatusCode();

            using var document = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
                ?? throw new HttpRequestException("SePay returned an empty transactions response.");

            var rawCount = 0;
            var addedOnPage = 0;
            foreach (var item in ExtractArray(document.RootElement, "data", "transactions"))
            {
                rawCount++;
                // Probe the sixth page without importing it to distinguish 500 from a real history gap.
                if (page > MaxPages)
                {
                    isTruncated = true;
                    break;
                }
                if (TryParseTransaction(item, accountNumber, out var movement) && seenIds.Add(movement.Id))
                {
                    result.Add(movement);
                    addedOnPage++;
                }
            }

            if (rawCount < PageSize || addedOnPage == 0)
            {
                break;
            }

        }

        return new BankMovementPage(result, isTruncated);
    }

    /// <inheritdoc />
    public async Task<string?> EnsureWebhookAsync(string accessToken, string webhookUrl, string webhookApiKey, CancellationToken ct, string? rotationIds = null)
    {
        var allBanksPayload = BuildWebhookPayload(webhookUrl, webhookApiKey);
        var existingMatchingIds = new List<(string Id, long BankAccountId)>();

        using var listResponse = await SendAuthorizedAsync(HttpMethod.Get, $"{ApiRoot}/webhooks", accessToken, ct);
        if (listResponse.IsSuccessStatusCode)
        {
            using var existingDoc = await listResponse.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            if (existingDoc is not null)
            {
                foreach (var hook in ExtractArray(existingDoc.RootElement, "data", "webhooks"))
                {
                    if (!string.Equals(SePayJsonParsing.ReadString(hook, "webhook_url"), webhookUrl, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var existingId = SePayJsonParsing.ReadId(hook, "id");
                    if (!string.IsNullOrWhiteSpace(existingId))
                    {
                        existingMatchingIds.Add((existingId, SePayJsonParsing.ReadVnd(hook, "bank_account_id")));
                    }
                }
            }
        }
        else
        {
            logger?.LogWarning(
                "SePay GET /webhooks returned HTTP {StatusCode}{Excerpt}",
                (int)listResponse.StatusCode,
                await HttpResponseErrorReader.ReadExcerptAsync(listResponse, ct));
        }

        // Rotation must update every stored registration, never delete and recreate a live hook.
        // Validate the complete set before sending a key, including the per-bank fallback.
        if (rotationIds is not null)
        {
            var expected = rotationIds.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .ToHashSet(StringComparer.Ordinal);
            if (expected.Count == 0 || expected.Count != existingMatchingIds.Count ||
                !expected.SetEquals(existingMatchingIds.Select(hook => hook.Id)))
                return null;

            var complete = true;
            foreach (var (id, bankId) in existingMatchingIds)
            {
                var payload = bankId > 0 ? BuildWebhookPayload(webhookUrl, webhookApiKey, bankId) : allBanksPayload;
                using var response = await SendAuthorizedAsync(HttpMethod.Patch,
                    $"{ApiRoot}/webhooks/{Uri.EscapeDataString(id)}", accessToken, ct, payload);
                complete &= response.IsSuccessStatusCode;
            }
            return complete ? rotationIds : null;
        }

        var existingGlobal = existingMatchingIds.FirstOrDefault(x => x.BankAccountId <= 0);
        if (!string.IsNullOrWhiteSpace(existingGlobal.Id))
        {
            var escapedId = Uri.EscapeDataString(existingGlobal.Id);
            using var patchResponse = await SendAuthorizedAsync(HttpMethod.Patch, $"{ApiRoot}/webhooks/{escapedId}", accessToken, ct, allBanksPayload);
            if (patchResponse.IsSuccessStatusCode)
            {
                return existingGlobal.Id;
            }

            logger?.LogWarning(
                "SePay PATCH /webhooks/{WebhookId} returned HTTP {StatusCode}{Excerpt}",
                existingGlobal.Id,
                (int)patchResponse.StatusCode,
                await HttpResponseErrorReader.ReadExcerptAsync(patchResponse, ct));

            if (!await DeleteWebhookAsync(accessToken, existingGlobal.Id, ct))
            {
                return null;
            }
        }

        using var createResponse = await SendAuthorizedAsync(HttpMethod.Post, $"{ApiRoot}/webhooks", accessToken, ct, allBanksPayload);
        if (createResponse.IsSuccessStatusCode)
        {
            using var createdDoc = await createResponse.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            return ReadCreatedWebhookId(createdDoc);
        }

        logger?.LogWarning(
            "SePay POST /webhooks (bank_mode=all) returned HTTP {StatusCode}{Excerpt}",
            (int)createResponse.StatusCode,
            await HttpResponseErrorReader.ReadExcerptAsync(createResponse, ct));

        if (createResponse.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity)
        {
            return await EnsurePerAccountWebhooksAsync(accessToken, webhookUrl, webhookApiKey, existingMatchingIds, ct);
        }

        return null;
    }

    /// <inheritdoc />
    public async Task<bool> DeleteWebhookAsync(string accessToken, string webhookId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(webhookId))
        {
            return true;
        }

        var ids = webhookId.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var allSucceeded = true;
        foreach (var singleId in ids)
        {
            var escapedId = Uri.EscapeDataString(singleId);
            using var response = await SendAuthorizedAsync(HttpMethod.Delete, $"{ApiRoot}/webhooks/{escapedId}", accessToken, ct);
            if (!response.IsSuccessStatusCode && response.StatusCode != HttpStatusCode.NotFound)
            {
                allSucceeded = false;
            }
        }

        return allSucceeded;
    }

    private async Task<string?> EnsurePerAccountWebhooksAsync(
        string accessToken,
        string webhookUrl,
        string webhookApiKey,
        List<(string Id, long BankAccountId)> existingMatchingIds,
        CancellationToken ct)
    {
        using var accountsResp = await SendAuthorizedAsync(HttpMethod.Get, $"{ApiRoot}/bank-accounts?limit=100", accessToken, ct);
        if (!accountsResp.IsSuccessStatusCode)
        {
            return null;
        }

        using var accountsDoc = await accountsResp.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
        if (accountsDoc is null)
        {
            return null;
        }

        var registeredIds = new List<string>();
        foreach (var item in ExtractArray(accountsDoc.RootElement, "data", "bankaccounts"))
        {
            if (item.ValueKind != JsonValueKind.Object || SePayJsonParsing.TryGetBoolOrIntFlag(item, "active") == false)
            {
                continue;
            }

            var bankAccountId = SePayJsonParsing.ReadVnd(item, "id");
            if (bankAccountId <= 0)
            {
                continue;
            }

            var accountPayload = BuildWebhookPayload(webhookUrl, webhookApiKey, bankAccountId);
            var existingForAccount = existingMatchingIds.FirstOrDefault(x => x.BankAccountId == bankAccountId);
            if (!string.IsNullOrWhiteSpace(existingForAccount.Id))
            {
                var escapedId = Uri.EscapeDataString(existingForAccount.Id);
                using var patchResp = await SendAuthorizedAsync(HttpMethod.Patch, $"{ApiRoot}/webhooks/{escapedId}", accessToken, ct, accountPayload);
                if (patchResp.IsSuccessStatusCode)
                {
                    registeredIds.Add(existingForAccount.Id);
                    continue;
                }

                logger?.LogWarning(
                    "SePay PATCH /webhooks/{WebhookId} returned HTTP {StatusCode}{Excerpt}",
                    existingForAccount.Id,
                    (int)patchResp.StatusCode,
                    await HttpResponseErrorReader.ReadExcerptAsync(patchResp, ct));
                if (!await DeleteWebhookAsync(accessToken, existingForAccount.Id, ct)) continue;
            }

            using var postResp = await SendAuthorizedAsync(HttpMethod.Post, $"{ApiRoot}/webhooks", accessToken, ct, accountPayload);
            if (!postResp.IsSuccessStatusCode)
            {
                logger?.LogWarning(
                    "SePay POST /webhooks (bank_account_id={BankAccountId}) returned HTTP {StatusCode}{Excerpt}",
                    bankAccountId,
                    (int)postResp.StatusCode,
                    await HttpResponseErrorReader.ReadExcerptAsync(postResp, ct));
                continue;
            }

            using var createdDoc = await postResp.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            var createdId = ReadCreatedWebhookId(createdDoc);
            if (!string.IsNullOrWhiteSpace(createdId))
            {
                registeredIds.Add(createdId);
            }
        }

        return registeredIds.Count > 0 ? string.Join(",", registeredIds) : null;
    }

    private static string? ReadCreatedWebhookId(JsonDocument? createdDoc)
    {
        if (createdDoc is null)
        {
            return null;
        }

        return createdDoc.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
            ? SePayJsonParsing.ReadId(data, "id")
            : SePayJsonParsing.ReadId(createdDoc.RootElement, "id");
    }

    private static Dictionary<string, object> BuildWebhookPayload(
        string webhookUrl,
        string webhookApiKey,
        long? bankAccountId = null)
    {
        var payload = new Dictionary<string, object>(StringComparer.Ordinal)
        {
            ["name"] = "Pumo Personal Finance Sync",
            ["webhook_url"] = webhookUrl,
            ["event_type"] = "All",
            ["authen_type"] = "Api_Key",
            ["api_key"] = webhookApiKey,
            ["request_content_type"] = "Json",
            ["is_verify_payment"] = 0,
            ["skip_if_no_code"] = 0,
            ["only_va"] = 0,
            ["active"] = 1
        };
        if (bankAccountId is long id)
        {
            payload["bank_account_id"] = id;
        }
        else
        {
            payload["bank_mode"] = "all";
        }

        return payload;
    }

    private async Task<OAuthTokenSet> RequestTokensAsync(Dictionary<string, string> form, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{OAuthRoot}/oauth/token")
        {
            Content = new FormUrlEncodedContent(form)
        };
        using var response = await SendAsync(request, ct);
        if (!response.IsSuccessStatusCode)
        {
            var excerpt = await HttpResponseErrorReader.ReadExcerptAsync(response, ct);
            throw new HttpRequestException($"SePay OAuth token endpoint failed with HTTP {(int)response.StatusCode}{excerpt}");
        }

        using var doc = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
            ?? throw new HttpRequestException("SePay OAuth token response was empty.");

        var root = doc.RootElement.TryGetProperty("data", out var nested) && nested.ValueKind == JsonValueKind.Object
            ? nested
            : doc.RootElement;

        var accessToken = SePayJsonParsing.ReadString(root, "access_token");
        if (string.IsNullOrWhiteSpace(accessToken))
        {
            throw new HttpRequestException("SePay OAuth token response did not contain access_token.");
        }

        var refreshToken = SePayJsonParsing.ReadString(root, "refresh_token");
        var expiresIn = SePayJsonParsing.ReadVnd(root, "expires_in");
        var expiresAt = clock.GetUtcNow().AddSeconds(expiresIn > 0 ? expiresIn : 3600);
        return new OAuthTokenSet(accessToken, refreshToken, expiresAt);
    }

    private static JsonElement.ArrayEnumerator ExtractArray(JsonElement root, string primary, string fallback)
    {
        if (root.ValueKind == JsonValueKind.Array)
        {
            return root.EnumerateArray();
        }

        if (root.ValueKind == JsonValueKind.Object)
        {
            if (root.TryGetProperty(primary, out var p) && p.ValueKind == JsonValueKind.Array)
            {
                return p.EnumerateArray();
            }

            if (root.TryGetProperty(fallback, out var f) && f.ValueKind == JsonValueKind.Array)
            {
                return f.EnumerateArray();
            }
        }

        return default;
    }

    private async Task<HttpResponseMessage> SendAuthorizedAsync(
        HttpMethod method,
        string url,
        string accessToken,
        CancellationToken ct,
        object? jsonBody = null)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        if (jsonBody is not null)
        {
            request.Content = JsonContent.Create(jsonBody);
        }

        return await SendAsync(request, ct);
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (request.Headers.UserAgent.Count == 0 && http.DefaultRequestHeaders.UserAgent.Count == 0)
        {
            request.Headers.UserAgent.ParseAdd(DefaultUserAgent);
        }

        if (request.Headers.Accept.Count == 0 && http.DefaultRequestHeaders.Accept.Count == 0)
        {
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        }

        try
        {
            return await http.SendAsync(request, ct);
        }
        catch (Exception error) when (error is TimeoutRejectedException or BrokenCircuitException)
        {
            throw new HttpRequestException("SePay upstream request failed or timed out.", error);
        }
    }

    private static bool TryParseAccount(JsonElement item, DateTimeOffset fallbackAsOf, out LinkedAccount account)
    {
        account = default!;
        if (item.ValueKind != JsonValueKind.Object || SePayJsonParsing.TryGetBoolOrIntFlag(item, "active") == false)
        {
            return false;
        }

        var accountNumber = SePayJsonParsing.ReadString(item, "account_number");
        if (string.IsNullOrWhiteSpace(accountNumber))
        {
            return false;
        }

        string? nestedBank = null;
        if (item.TryGetProperty("bank", out var bankObj) && bankObj.ValueKind == JsonValueKind.Object)
        {
            nestedBank = SePayJsonParsing.ReadString(bankObj, "short_name") ?? SePayJsonParsing.ReadString(bankObj, "full_name");
        }

        var bankName = nestedBank
            ?? SePayJsonParsing.ReadString(item, "bank_short_name")
            ?? SePayJsonParsing.ReadString(item, "bank_brand_name")
            ?? SePayJsonParsing.ReadString(item, "name")
            ?? "Ngân hàng";
        var label = SePayJsonParsing.ReadString(item, "label");
        var displayName = !string.IsNullOrWhiteSpace(label)
            ? $"{bankName} · {label}"
            : $"{bankName} · {accountNumber}";
        if (displayName.Length > 80)
        {
            displayName = displayName[..80].TrimEnd();
        }

        var asOf = SePayJsonParsing.TryParseVietnamTimestamp(
            SePayJsonParsing.ReadString(item, "last_transaction") ?? SePayJsonParsing.ReadString(item, "last_transaction_date"),
            out var parsedAsOf)
            ? parsedAsOf
            : fallbackAsOf;

        account = new LinkedAccount(accountNumber.Trim(), displayName, 0, asOf, HasAuthoritativeBalance: false);
        return true;
    }

    private static bool TryParseTransaction(JsonElement item, string fallbackAccountNumber, out BankMovement movement)
    {
        movement = default!;
        if (item.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var rawId = SePayJsonParsing.ReadId(item, "id");
        if (string.IsNullOrWhiteSpace(rawId))
        {
            return false;
        }

        var subAccount = SePayJsonParsing.ReadString(item, "sub_account") ?? SePayJsonParsing.ReadString(item, "subAccount");
        var accountNumber = !string.IsNullOrWhiteSpace(fallbackAccountNumber) &&
                            string.Equals(subAccount, fallbackAccountNumber.Trim(), StringComparison.OrdinalIgnoreCase)
            ? fallbackAccountNumber.Trim()
            : (SePayJsonParsing.ReadString(item, "account_number") ?? fallbackAccountNumber).Trim();
        if (string.IsNullOrWhiteSpace(accountNumber))
        {
            return false;
        }

        var amountIn = SePayJsonParsing.ReadVnd(item, "amount_in");
        var amountOut = SePayJsonParsing.ReadVnd(item, "amount_out");
        var transferType = SePayJsonParsing.ReadString(item, "transfer_type");

        bool isExpense;
        long amountVnd;
        if (string.Equals(transferType, "out", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = true;
            amountVnd = amountOut > 0 ? amountOut : SePayJsonParsing.ReadVnd(item, "transfer_amount");
        }
        else if (string.Equals(transferType, "in", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = false;
            amountVnd = amountIn > 0 ? amountIn : SePayJsonParsing.ReadVnd(item, "transfer_amount");
        }
        else if (amountOut > 0 && amountIn == 0)
        {
            isExpense = true;
            amountVnd = amountOut;
        }
        else if (amountIn > 0 && amountOut == 0)
        {
            isExpense = false;
            amountVnd = amountIn;
        }
        else
        {
            return false;
        }

        if (amountVnd <= 0 || !SePayJsonParsing.TryParseVietnamTimestamp(SePayJsonParsing.ReadString(item, "transaction_date"), out var occurredAt))
        {
            return false;
        }

        var rawNote = SePayJsonParsing.ReadString(item, "transaction_content") ?? SePayJsonParsing.ReadString(item, "description");
        var note = string.IsNullOrWhiteSpace(rawNote)
            ? null
            : (rawNote.Length <= 200 ? rawNote : rawNote[..200]);

        movement = new BankMovement(
            $"sepay:{rawId}",
            accountNumber,
            amountVnd,
            isExpense,
            0,
            occurredAt,
            note,
            HasAuthoritativeBalance: false,
            SubAccount: subAccount);
        return true;
    }
}
