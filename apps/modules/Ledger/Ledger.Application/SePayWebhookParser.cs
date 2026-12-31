// Purpose: Parse SePay webhook JSON payloads and share SePay JSON/Vietnam timestamp parsing helpers across Ledger layers.
using System.Globalization;
using System.Text.Json;

namespace Pumo.Ledger;

/// <summary>Shared JSON and Vietnam (UTC+7) timestamp parsing utilities for SePay API and webhook payloads.</summary>
public static class SePayJsonParsing
{
    private static readonly TimeSpan VietnamOffset = TimeSpan.FromHours(7);
    private static readonly string[] DateTimeFormats =
    [
        "yyyy-MM-dd HH:mm:ss",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss.fff",
        "yyyy-MM-dd'T'HH:mm:ss.fff",
        "yyyy-MM-dd HH:mm:ss.FFFFFFF",
        "yyyy-MM-dd'T'HH:mm:ss.FFFFFFF"
    ];

    /// <summary>Parses an ISO-8601 offset timestamp or a Vietnam local timestamp (UTC+7).</summary>
    public static bool TryParseVietnamTimestamp(string? raw, out DateTimeOffset timestamp)
    {
        timestamp = default;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (trimmed.EndsWith('z'))
            trimmed = trimmed[..^1] + "Z";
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

    /// <summary>Reads a trimmed string property from a JSON object.</summary>
    public static string? ReadString(JsonElement obj, string propertyName) =>
        obj.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()?.Replace("\0", string.Empty, StringComparison.Ordinal).Trim()
            : null;

    /// <summary>Reads a string or numeric identifier property from a JSON object.</summary>
    public static string? ReadId(JsonElement obj, string propertyName)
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

    /// <summary>Reads a boolean or integer/string flag property from a JSON object.</summary>
    public static bool? TryGetBoolOrIntFlag(JsonElement obj, string propertyName)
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

    /// <summary>Reads a VND monetary amount property from a JSON object, defaulting to 0 when absent or invalid.</summary>
    public static long ReadVnd(JsonElement obj, string propertyName) =>
        TryReadNullableVnd(obj, propertyName, out var value) ? value : 0;

    /// <summary>Attempts to parse a numeric or decimal-string VND property from a JSON object.</summary>
    public static bool TryReadNullableVnd(JsonElement obj, string propertyName, out long value)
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

            if (prop.TryGetDecimal(out var dec) &&
                decimal.Round(dec, 0, MidpointRounding.AwayFromZero) is >= long.MinValue and <= long.MaxValue)
            {
                value = (long)decimal.Round(dec, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }
        else if (prop.ValueKind == JsonValueKind.String)
        {
            var text = prop.GetString()?.Trim();
            if (!string.IsNullOrEmpty(text) &&
                decimal.TryParse(text, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed) &&
                decimal.Round(parsed, 0, MidpointRounding.AwayFromZero) is >= long.MinValue and <= long.MaxValue)
            {
                value = (long)decimal.Round(parsed, 0, MidpointRounding.AwayFromZero);
                return true;
            }
        }

        return false;
    }
}

/// <summary>Parses SePay incoming webhook JSON documents into provider-neutral bank movements.</summary>
public static class SePayWebhookParser
{
    /// <summary>Attempts to parse a SePay webhook JSON payload into a BankMovement and optional sub-account identifier.</summary>
    public static bool TryParseWebhookMovement(JsonElement root, out BankMovement movement, out string? subAccount)
    {
        movement = default!;
        subAccount = null;
        if (root.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var rawId = SePayJsonParsing.ReadId(root, "id");
        var rawSubAccount = SePayJsonParsing.ReadString(root, "subAccount") ?? SePayJsonParsing.ReadString(root, "sub_account");
        subAccount = string.IsNullOrWhiteSpace(rawSubAccount) ? null : rawSubAccount.Trim();
        var accountNumber = SePayJsonParsing.ReadString(root, "accountNumber")
            ?? SePayJsonParsing.ReadString(root, "account_number")
            ?? subAccount;
        var transferType = SePayJsonParsing.ReadString(root, "transferType") ?? SePayJsonParsing.ReadString(root, "transfer_type");
        var transferAmount = SePayJsonParsing.ReadVnd(root, "transferAmount");
        if (transferAmount <= 0)
        {
            transferAmount = SePayJsonParsing.ReadVnd(root, "transfer_amount");
        }

        if (string.IsNullOrWhiteSpace(rawId) ||
            string.IsNullOrWhiteSpace(accountNumber) ||
            transferAmount <= 0)
        {
            return false;
        }

        bool isExpense;
        if (string.Equals(transferType, "out", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = true;
        }
        else if (string.Equals(transferType, "in", StringComparison.OrdinalIgnoreCase))
        {
            isExpense = false;
        }
        else
        {
            return false;
        }

        var rawDate = SePayJsonParsing.ReadString(root, "transactionDate") ?? SePayJsonParsing.ReadString(root, "transaction_date");
        if (!SePayJsonParsing.TryParseVietnamTimestamp(rawDate, out var occurredAt))
        {
            return false;
        }

        var rawNote = SePayJsonParsing.ReadString(root, "content")
            ?? SePayJsonParsing.ReadString(root, "transaction_content")
            ?? SePayJsonParsing.ReadString(root, "description");
        var note = string.IsNullOrWhiteSpace(rawNote)
            ? null
            : (rawNote.Length <= 200 ? rawNote : rawNote[..200]);

        movement = new BankMovement(
            $"sepay:{rawId}",
            accountNumber.Trim(),
            transferAmount,
            isExpense,
            0,
            occurredAt,
            note,
            HasAuthoritativeBalance: false);
        return true;
    }
}
