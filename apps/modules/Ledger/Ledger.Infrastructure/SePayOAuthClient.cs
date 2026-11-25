// Purpose: Implement SePay OAuth 2.0 HTTP client (authorize/token/refresh/accounts/transactions/webhooks) and AES-256-GCM token protection.
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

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

    public AesGcmTokenProtector(string secretMaterial)
    {
        if (string.IsNullOrWhiteSpace(secretMaterial))
        {
            throw new InvalidOperationException("Token encryption key material cannot be empty.");
        }

        _key = SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.sepay.token.v1:{secretMaterial}"));
    }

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
    private static readonly TimeSpan VietnamOffset = TimeSpan.FromHours(7);
    private static readonly string[] DateTimeFormats =
    [
        "yyyy-MM-dd HH:mm:ss",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss.fff",
        "yyyy-MM-dd'T'HH:mm:ss.fff"
    ];

    private string OAuthRoot => options.OAuthBaseUrl.Trim().TrimEnd('/');
    private string ApiRoot => options.ApiBaseUrl.Trim().TrimEnd('/');

    public string BuildAuthorizeUrl(string redirectUri, string state)
    {
        var query = string.Join(
            "&",
            $"response_type=code",
            $"client_id={Uri.EscapeDataString(options.ClientId)}",
            $"redirect_uri={Uri.EscapeDataString(redirectUri)}",
            $"scope={Uri.EscapeDataString(options.Scopes)}",
            $"state={Uri.EscapeDataString(state)}");
        return $"{OAuthRoot}/oauth/authorize?{query}";
    }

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

    public async Task<IReadOnlyList<LinkedAccount>> ListAccountsAsync(string accessToken, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{ApiRoot}/bank-accounts?limit=100");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var response = await http.SendAsync(request, ct);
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

    public async Task<IReadOnlyList<BankMovement>> ListMovementsAsync(string accessToken, string accountNumber, CancellationToken ct)
    {
        const int PageSize = 100;
        const int MaxPages = 5;
        var encoded = Uri.EscapeDataString(accountNumber.Trim());
        var result = new List<BankMovement>();
        var seenIds = new HashSet<string>(StringComparer.Ordinal);

        for (var page = 1; page <= MaxPages; page++)
        {
            var url = page == 1
                ? $"{ApiRoot}/transactions?account_number={encoded}&limit={PageSize}"
                : $"{ApiRoot}/transactions?account_number={encoded}&limit={PageSize}&page={page}";
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var response = await http.SendAsync(request, ct);
            response.EnsureSuccessStatusCode();

            using var document = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
                ?? throw new HttpRequestException("SePay returned an empty transactions response.");

            var rawCount = 0;
            var addedOnPage = 0;
            foreach (var item in ExtractArray(document.RootElement, "data", "transactions"))
            {
                rawCount++;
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

        return result;
    }

    public async Task<string?> EnsureWebhookAsync(string accessToken, string webhookUrl, string webhookApiKey, CancellationToken ct)
    {
        var allBanksPayload = CreateAllBanksWebhookPayload(webhookUrl, webhookApiKey);
        var existingMatchingIds = new List<(string Id, long BankAccountId)>();

        using var listRequest = new HttpRequestMessage(HttpMethod.Get, $"{ApiRoot}/webhooks");
        listRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var listResponse = await http.SendAsync(listRequest, ct);
        if (listResponse.IsSuccessStatusCode)
        {
            using var existingDoc = await listResponse.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            if (existingDoc is not null)
            {
                foreach (var hook in ExtractArray(existingDoc.RootElement, "data", "webhooks"))
                {
                    if (!string.Equals(ReadString(hook, "webhook_url"), webhookUrl, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var existingId = ReadId(hook, "id");
                    if (!string.IsNullOrWhiteSpace(existingId))
                    {
                        existingMatchingIds.Add((existingId, ReadVnd(hook, "bank_account_id")));
                    }
                }
            }
        }
        else
        {
            logger?.LogWarning(
                "SePay GET /webhooks returned HTTP {StatusCode}{Excerpt}",
                (int)listResponse.StatusCode,
                await ReadErrorExcerptAsync(listResponse, ct));
        }

        var existingGlobal = existingMatchingIds.FirstOrDefault(x => x.BankAccountId <= 0);
        if (!string.IsNullOrWhiteSpace(existingGlobal.Id))
        {
            var escapedId = Uri.EscapeDataString(existingGlobal.Id);
            using var patchRequest = new HttpRequestMessage(HttpMethod.Patch, $"{ApiRoot}/webhooks/{escapedId}")
            {
                Content = JsonContent.Create(allBanksPayload)
            };
            patchRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var patchResponse = await http.SendAsync(patchRequest, ct);
            if (patchResponse.IsSuccessStatusCode)
            {
                return existingGlobal.Id;
            }

            logger?.LogWarning(
                "SePay PATCH /webhooks/{WebhookId} returned HTTP {StatusCode}{Excerpt}",
                existingGlobal.Id,
                (int)patchResponse.StatusCode,
                await ReadErrorExcerptAsync(patchResponse, ct));

            if (!await DeleteWebhookAsync(accessToken, existingGlobal.Id, ct))
            {
                return null;
            }
        }

        using var createRequest = new HttpRequestMessage(HttpMethod.Post, $"{ApiRoot}/webhooks")
        {
            Content = JsonContent.Create(allBanksPayload)
        };
        createRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var createResponse = await http.SendAsync(createRequest, ct);
        if (createResponse.IsSuccessStatusCode)
        {
            using var createdDoc = await createResponse.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            if (createdDoc is null)
            {
                return null;
            }

            if (createdDoc.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object)
            {
                return ReadId(data, "id");
            }

            return ReadId(createdDoc.RootElement, "id");
        }

        var createExcerpt = await ReadErrorExcerptAsync(createResponse, ct);
        logger?.LogWarning(
            "SePay POST /webhooks (bank_mode=all) returned HTTP {StatusCode}{Excerpt}",
            (int)createResponse.StatusCode,
            createExcerpt);

        if (createResponse.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity)
        {
            return await EnsurePerAccountWebhooksAsync(accessToken, webhookUrl, webhookApiKey, existingMatchingIds, ct);
        }

        return null;
    }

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
            using var deleteRequest = new HttpRequestMessage(HttpMethod.Delete, $"{ApiRoot}/webhooks/{escapedId}");
            deleteRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var response = await http.SendAsync(deleteRequest, ct);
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
        using var accountsReq = new HttpRequestMessage(HttpMethod.Get, $"{ApiRoot}/bank-accounts?limit=100");
        accountsReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var accountsResp = await http.SendAsync(accountsReq, ct);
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
            if (item.ValueKind != JsonValueKind.Object || TryGetBoolOrIntFlag(item, "active") == false)
            {
                continue;
            }

            var bankAccountId = ReadVnd(item, "id");
            if (bankAccountId <= 0)
            {
                continue;
            }

            var accountPayload = CreateAccountWebhookPayload(bankAccountId, webhookUrl, webhookApiKey);
            var existingForAccount = existingMatchingIds.FirstOrDefault(x => x.BankAccountId == bankAccountId);
            if (!string.IsNullOrWhiteSpace(existingForAccount.Id))
            {
                var escapedId = Uri.EscapeDataString(existingForAccount.Id);
                using var patchReq = new HttpRequestMessage(HttpMethod.Patch, $"{ApiRoot}/webhooks/{escapedId}")
                {
                    Content = JsonContent.Create(accountPayload)
                };
                patchReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                using var patchResp = await http.SendAsync(patchReq, ct);
                if (patchResp.IsSuccessStatusCode)
                {
                    registeredIds.Add(existingForAccount.Id);
                    continue;
                }
            }

            using var postReq = new HttpRequestMessage(HttpMethod.Post, $"{ApiRoot}/webhooks")
            {
                Content = JsonContent.Create(accountPayload)
            };
            postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var postResp = await http.SendAsync(postReq, ct);
            if (!postResp.IsSuccessStatusCode)
            {
                logger?.LogWarning(
                    "SePay POST /webhooks (bank_account_id={BankAccountId}) returned HTTP {StatusCode}{Excerpt}",
                    bankAccountId,
                    (int)postResp.StatusCode,
                    await ReadErrorExcerptAsync(postResp, ct));
                continue;
            }

            using var createdDoc = await postResp.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
            var createdId = createdDoc is null
                ? null
                : (createdDoc.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
                    ? ReadId(data, "id")
                    : ReadId(createdDoc.RootElement, "id"));
            if (!string.IsNullOrWhiteSpace(createdId))
            {
                registeredIds.Add(createdId);
            }
        }

        return registeredIds.Count > 0 ? string.Join(",", registeredIds) : null;
    }

    private static object CreateAllBanksWebhookPayload(string webhookUrl, string webhookApiKey) => new
    {
        name = "Pumo Personal Finance Sync",
        webhook_url = webhookUrl,
        event_type = "All",
        bank_mode = "all",
        authen_type = "Api_Key",
        api_key = webhookApiKey,
        request_content_type = "Json",
        is_verify_payment = 0,
        skip_if_no_code = 0,
        only_va = 0,
        active = 1
    };

    private static object CreateAccountWebhookPayload(long bankAccountId, string webhookUrl, string webhookApiKey) => new
    {
        bank_account_id = bankAccountId,
        name = "Pumo Personal Finance Sync",
        webhook_url = webhookUrl,
        event_type = "All",
        authen_type = "Api_Key",
        api_key = webhookApiKey,
        request_content_type = "Json",
        is_verify_payment = 0,
        skip_if_no_code = 0,
        only_va = 0,
        active = 1
    };

    private async Task<OAuthTokenSet> RequestTokensAsync(Dictionary<string, string> form, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{OAuthRoot}/oauth/token")
        {
            Content = new FormUrlEncodedContent(form)
        };
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode)
        {
            var excerpt = await ReadErrorExcerptAsync(response, ct);
            throw new HttpRequestException($"SePay OAuth token endpoint failed with HTTP {(int)response.StatusCode}{excerpt}");
        }

        using var doc = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
            ?? throw new HttpRequestException("SePay OAuth token response was empty.");

        var root = doc.RootElement.TryGetProperty("data", out var nested) && nested.ValueKind == JsonValueKind.Object
            ? nested
            : doc.RootElement;

        var accessToken = ReadString(root, "access_token");
        if (string.IsNullOrWhiteSpace(accessToken))
        {
            throw new HttpRequestException("SePay OAuth token response did not contain access_token.");
        }

        var refreshToken = ReadString(root, "refresh_token");
        var expiresIn = ReadVnd(root, "expires_in");
        var expiresAt = clock.GetUtcNow().AddSeconds(expiresIn > 0 ? expiresIn : 3600);
        return new OAuthTokenSet(accessToken, refreshToken, expiresAt);
    }

    private static IEnumerable<JsonElement> ExtractArray(JsonElement root, string primary, string fallback)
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

        return [];
    }

    private static bool TryParseAccount(JsonElement item, DateTimeOffset fallbackAsOf, out LinkedAccount account)
    {
        account = default!;
        if (item.ValueKind != JsonValueKind.Object || TryGetBoolOrIntFlag(item, "active") == false)
        {
            return false;
        }

        var accountNumber = ReadString(item, "account_number");
        if (string.IsNullOrWhiteSpace(accountNumber))
        {
            return false;
        }

        string? nestedBank = null;
        if (item.TryGetProperty("bank", out var bankObj) && bankObj.ValueKind == JsonValueKind.Object)
        {
            nestedBank = ReadString(bankObj, "short_name") ?? ReadString(bankObj, "full_name");
        }

        var bankName = nestedBank
            ?? ReadString(item, "bank_short_name")
            ?? ReadString(item, "bank_brand_name")
            ?? ReadString(item, "name")
            ?? "Ngân hàng";
        var label = ReadString(item, "label");
        var displayName = !string.IsNullOrWhiteSpace(label)
            ? $"{bankName} · {label}"
            : $"{bankName} · {accountNumber}";
        if (displayName.Length > 80)
        {
            displayName = displayName[..80].TrimEnd();
        }

        var asOf = TryParseVietnamTimestamp(
            ReadString(item, "last_transaction") ?? ReadString(item, "last_transaction_date"),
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

        var rawId = ReadId(item, "id");
        if (string.IsNullOrWhiteSpace(rawId))
        {
            return false;
        }

        var subAccount = ReadString(item, "sub_account") ?? ReadString(item, "subAccount");
        var accountNumber = !string.IsNullOrWhiteSpace(fallbackAccountNumber) &&
                            string.Equals(subAccount, fallbackAccountNumber.Trim(), StringComparison.OrdinalIgnoreCase)
            ? fallbackAccountNumber.Trim()
            : (ReadString(item, "account_number") ?? fallbackAccountNumber).Trim();
        if (string.IsNullOrWhiteSpace(accountNumber))
        {
            return false;
        }

        var amountIn = ReadVnd(item, "amount_in");
        var amountOut = ReadVnd(item, "amount_out");
        var transferType = ReadString(item, "transfer_type");

        bool isExpense;
        long amountVnd;
        if (string.Equals(transferType, "out", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = true;
            amountVnd = amountOut > 0 ? amountOut : ReadVnd(item, "transfer_amount");
        }
        else if (string.Equals(transferType, "in", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = false;
            amountVnd = amountIn > 0 ? amountIn : ReadVnd(item, "transfer_amount");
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

        if (amountVnd <= 0 || !TryParseVietnamTimestamp(ReadString(item, "transaction_date"), out var occurredAt))
        {
            return false;
        }

        var rawNote = ReadString(item, "transaction_content") ?? ReadString(item, "description");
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
            HasAuthoritativeBalance: false);
        return true;
    }

    private static bool TryParseVietnamTimestamp(string? raw, out DateTimeOffset timestamp)
    {
        timestamp = default;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (DateTimeOffset.TryParse(
                trimmed,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AllowWhiteSpaces,
                out var explicitOffset) &&
            (trimmed.EndsWith('Z') || trimmed.Contains('+', StringComparison.Ordinal) ||
             (trimmed.Length > 19 && trimmed[19..].Contains('-', StringComparison.Ordinal))))
        {
            timestamp = explicitOffset;
            return true;
        }

        if (DateTime.TryParseExact(trimmed, DateTimeFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var local))
        {
            timestamp = new DateTimeOffset(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), VietnamOffset);
            return true;
        }

        return false;
    }

    private static string? ReadString(JsonElement obj, string propertyName) =>
        obj.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()?.Trim()
            : null;

    private static string? ReadId(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetProperty(propertyName, out var prop))
        {
            return null;
        }

        return prop.ValueKind switch
        {
            JsonValueKind.String => prop.GetString()?.Trim(),
            JsonValueKind.Number => prop.GetRawText(),
            _ => null
        };
    }

    private static bool? TryGetBoolOrIntFlag(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetProperty(propertyName, out var prop))
        {
            return null;
        }

        return prop.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.Number when prop.TryGetInt32(out var num) => num != 0,
            JsonValueKind.String when prop.GetString() is { } text =>
                text != "0" && !string.Equals(text, "false", StringComparison.OrdinalIgnoreCase),
            _ => null
        };
    }

    private static long ReadVnd(JsonElement obj, string propertyName) =>
        TryReadNullableVnd(obj, propertyName, out var value) ? value : 0;

    private static bool TryReadNullableVnd(JsonElement obj, string propertyName, out long value)
    {
        value = 0;
        if (!obj.TryGetProperty(propertyName, out var prop) || prop.ValueKind == JsonValueKind.Null)
        {
            return false;
        }

        if (prop.ValueKind == JsonValueKind.Number)
        {
            if (prop.TryGetInt64(out var integer))
            {
                value = integer;
                return true;
            }

            if (prop.TryGetDecimal(out var dec))
            {
                value = (long)decimal.Round(dec, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }
        else if (prop.ValueKind == JsonValueKind.String)
        {
            var text = prop.GetString()?.Trim();
            if (!string.IsNullOrEmpty(text) &&
                decimal.TryParse(text, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
            {
                value = (long)decimal.Round(parsed, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }

        return false;
    }

    private static async Task<string> ReadErrorExcerptAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            var body = (await response.Content.ReadAsStringAsync(ct)).Trim();
            if (string.IsNullOrEmpty(body))
            {
                return ".";
            }

            return $": {(body.Length > 300 ? body[..300] : body)}";
        }
        catch
        {
            return ".";
        }
    }
}
