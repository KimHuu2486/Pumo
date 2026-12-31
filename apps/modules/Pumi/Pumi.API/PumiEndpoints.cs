// Purpose: Expose Pumi insights, assistant queries, usage and transaction draft endpoints.
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Pumi.Api;

/// <summary>HTTP presentation endpoints for the Pumi bounded context.</summary>
public static class PumiEndpoints
{
    public static void MapPumiEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/pumi")
            .WithTags("Pumi")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

        routes.MapGet("/drafts/{id:guid}", (ClaimsPrincipal principal, Guid id, PumiAssistantService assistant, CancellationToken ct) =>
            assistant.ReadDraftAsync(RequestOwner.GetId(principal), id, ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/insights", (ClaimsPrincipal principal, PumiInsightService insights, CancellationToken ct) =>
            insights.ReadAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/streak", (ClaimsPrincipal principal, PumiStreakService streaks, CancellationToken ct) =>
            streaks.ReadAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/style", (ClaimsPrincipal principal, PumiStyleService styles, CancellationToken ct) =>
            styles.ReadAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapPut("/style", (ClaimsPrincipal principal, PumiStyle style, PumiStyleService styles, CancellationToken ct) =>
            styles.SaveAsync(RequestOwner.GetId(principal), style, ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/usage/today", (ClaimsPrincipal principal, DraftService drafts, CancellationToken ct) =>
            drafts.CountTodayAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("/zalo-bot/status", (ClaimsPrincipal principal, PumiZaloBotService zaloBot, CancellationToken ct) =>
            zaloBot.GetStatusAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapPost("/zalo-bot/link-code", async (ClaimsPrincipal principal, PumiZaloBotService zaloBot, CancellationToken ct) =>
        {
            try
            {
                return Results.Ok(await zaloBot.CreateLinkCodeAsync(RequestOwner.GetId(principal), ct));
            }
            catch (ZaloBotUnavailableException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status503ServiceUnavailable);
            }
        }).RequireRateLimiting("authenticated-api");

        routes.MapDelete("/zalo-bot/link", async (ClaimsPrincipal principal, PumiZaloBotService zaloBot, CancellationToken ct) =>
        {
            await zaloBot.UnlinkAsync(RequestOwner.GetId(principal), ct);
            return TypedResults.NoContent();
        }).RequireRateLimiting("authenticated-api");

        routes.MapPut("/zalo-bot/alerts", async (ClaimsPrincipal principal, UpdateZaloBotAlertsRequest request, PumiZaloBotService zaloBot, CancellationToken ct) =>
        {
            try
            {
                return Results.Ok(await zaloBot.SetAlertsEnabledAsync(RequestOwner.GetId(principal), request.Enabled, ct));
            }
            catch (ZaloBotUnavailableException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            catch (KeyNotFoundException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status404NotFound);
            }
        }).RequireRateLimiting("authenticated-api");

        routes.MapGet("/telegram-bot/status", (ClaimsPrincipal principal, PumiTelegramBotService telegramBot, CancellationToken ct) =>
            telegramBot.GetStatusAsync(RequestOwner.GetId(principal), ct))
            .RequireRateLimiting("authenticated-api");

        routes.MapPost("/telegram-bot/link-code", async (ClaimsPrincipal principal, PumiTelegramBotService telegramBot, CancellationToken ct) =>
        {
            try
            {
                return Results.Ok(await telegramBot.CreateLinkCodeAsync(RequestOwner.GetId(principal), ct));
            }
            catch (TelegramBotUnavailableException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status503ServiceUnavailable);
            }
        }).RequireRateLimiting("authenticated-api");

        routes.MapDelete("/telegram-bot/link", async (ClaimsPrincipal principal, PumiTelegramBotService telegramBot, CancellationToken ct) =>
        {
            await telegramBot.UnlinkAsync(RequestOwner.GetId(principal), ct);
            return TypedResults.NoContent();
        }).RequireRateLimiting("authenticated-api");

        routes.MapPut("/telegram-bot/alerts", async (ClaimsPrincipal principal, UpdateTelegramBotAlertsRequest request, PumiTelegramBotService telegramBot, CancellationToken ct) =>
        {
            try
            {
                return Results.Ok(await telegramBot.SetAlertsEnabledAsync(RequestOwner.GetId(principal), request.Enabled, ct));
            }
            catch (TelegramBotUnavailableException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            catch (KeyNotFoundException ex)
            {
                return Results.Problem(detail: ex.Message, statusCode: StatusCodes.Status404NotFound);
            }
        }).RequireRateLimiting("authenticated-api");

        var recognition = routes.MapGroup("")
            .RequireRateLimiting("pumi-ai")
            .AddEndpointFilter(async (context, next) =>
        {
            try
            {
                return await next(context);
            }
            catch (PumiProviderBusyException busy)
            {
                context.HttpContext.Response.Headers.RetryAfter =
                    busy.RetryAfterSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
                return Results.Problem(
                    detail: $"Pumi đang bị giới hạn lượt gọi. Vui lòng thử lại sau {busy.RetryAfterSeconds} giây. Yêu cầu này chưa tính vào lượt hôm nay.",
                    statusCode: StatusCodes.Status502BadGateway);
            }
            catch (Exception error) when (error is HttpRequestException ||
                                          (error is OperationCanceledException && !context.HttpContext.RequestAborted.IsCancellationRequested))
            {
                return Results.Problem(
                    detail: "Dịch vụ nhận diện Gemini tạm thời không sẵn sàng. Vui lòng thử lại.",
                    statusCode: StatusCodes.Status502BadGateway);
            }
        });

        recognition.MapPost("/drafts/text", async (
            ClaimsPrincipal principal,
            RecognizeTextRequest request,
            DraftWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.RecognizeAsync(RequestOwner.GetId(principal), request.RequestId, request.Text, ct)));

        recognition.MapPost("/assistant/query", async (
            ClaimsPrincipal principal,
            AssistantQueryRequest request,
            PumiAssistantService assistant,
            CancellationToken ct) =>
            TypedResults.Ok(await assistant.QueryAsync(RequestOwner.GetId(principal), request.RequestId, request.Text, ct, request.ConversationId)));

        routes.MapDelete("/conversations/{id:guid}", async (
            ClaimsPrincipal principal, Guid id, PumiAssistantService assistant, CancellationToken ct) =>
        {
            await assistant.ForgetConversationAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        }).RequireRateLimiting("authenticated-api");

        recognition.MapPost("/assistant/compare", async (
            ClaimsPrincipal principal,
            CompareAssistantRequest request,
            PumiAssistantService assistant,
            CancellationToken ct) =>
            TypedResults.Ok(await assistant.CompareAsync(
                RequestOwner.GetId(principal),
                request.RequestId,
                request.FirstFrom,
                request.FirstTo,
                request.SecondFrom,
                request.SecondTo,
                request.SourceWalletId,
                request.PurposeWalletId,
                ct)));

        var concurrency = app.ServiceProvider.GetRequiredService<IConfiguration>().GetValue<int>("Pumi:ReceiptConcurrency");
        RouteHandlerBuilder receipt;
        if (concurrency == 0)
        {
            receipt = recognition.MapPost("/drafts/receipt", RecognizeReceiptAsync);
        }
        else
        {
            // With a shared memory limit, acquire a slot before binding the large JSON body.
            var uploads = new ReceiptUploads(concurrency, app.ServiceProvider
                .GetRequiredService<Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>()
                .Value.SerializerOptions);
            app.ServiceProvider.GetRequiredService<Microsoft.Extensions.Hosting.IHostApplicationLifetime>()
                .ApplicationStopped.Register(uploads.Dispose);
            receipt = recognition.MapPost("/drafts/receipt", uploads.HandleAsync)
                .Accepts<ReceiptRequest>("application/json");
        }
        receipt.WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(ReceiptUploads.BodyLimit));

        routes.MapPost("/drafts/{id:guid}/cancel", async (
            ClaimsPrincipal principal,
            Guid id,
            DraftWorkflow workflow,
            CancellationToken ct) =>
        {
            await workflow.CancelAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        }).RequireRateLimiting("authenticated-api");

        routes.MapPut("/drafts/{id:guid}/confirmation", async (
            ClaimsPrincipal principal,
            Guid id,
            ConfirmDraftRequest request,
            DraftWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.ConfirmAsync(
                RequestOwner.GetId(principal), id, request.SourceWalletId, request.PurposeWalletId,
                request.GoalId, request.IsExpense, request.AmountVnd, request.OccurredAt, request.Note, ct)))
            .RequireRateLimiting("authenticated-api");
    }

    internal static async Task<IResult> RecognizeReceiptAsync(
        ClaimsPrincipal principal, ReceiptRequest request, DraftWorkflow workflow, CancellationToken ct)
    {
        if (request.Image is not { Length: > 0 })
        {
            return Results.Problem(
                detail: "Chọn ảnh PNG hoặc JPEG tối đa 5 MB.",
                statusCode: StatusCodes.Status400BadRequest);
        }

        if (request.Image.Length > 5_242_880)
        {
            return Results.Problem(
                detail: "Ảnh hóa đơn vượt quá 5 MB.",
                statusCode: StatusCodes.Status413PayloadTooLarge);
        }

        var validSignature = request.MimeType switch
        {
            "image/png" => request.Image.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
            "image/jpeg" => request.Image.AsSpan().StartsWith(new byte[] { 255, 216, 255 }),
            _ => false
        };
        if (!validSignature)
        {
            return Results.Problem(
                detail: "Chọn ảnh PNG hoặc JPEG tối đa 5 MB.",
                statusCode: StatusCodes.Status400BadRequest);
        }

        if (!workflow.CanRecognizeReceipts)
        {
            return Results.Problem("Chưa cấu hình Gemini để nhận diện hóa đơn.", statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        return Results.Ok(await workflow.RecognizeReceiptAsync(
            RequestOwner.GetId(principal),
            request.RequestId,
            request.MimeType,
            request.Image,
            ct));
    }

    /// <summary>Maps the anonymous Zalo Bot Platform webhook endpoint protected by secret token verification.</summary>
    public static void MapPumiZaloBotWebhook(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/v1/pumi/zalo-bot/webhook", ReceiveZaloBotWebhookAsync)
            .AllowAnonymous()
            .WithTags("Pumi")
            .WithMetadata(new RequestSizeLimitAttribute(32_768))
            .RequireRateLimiting("zalo-bot-webhook");
    }

    /// <summary>Maps the anonymous Telegram Bot API webhook endpoint protected by secret token verification.</summary>
    public static void MapPumiTelegramBotWebhook(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/v1/pumi/telegram-bot/webhook", ReceiveTelegramBotWebhookAsync)
            .AllowAnonymous()
            .WithTags("Pumi")
            .WithMetadata(new RequestSizeLimitAttribute(32_768))
            .RequireRateLimiting("telegram-bot-webhook");
    }

    private static async Task<IResult> ReceiveTelegramBotWebhookAsync(
        HttpContext context,
        PumiTelegramBotService telegramBot,
        CancellationToken ct)
    {
        var botClient = context.RequestServices.GetService<ITelegramBotClient>();
        if (botClient?.IsConfigured != true)
        {
            return Results.Problem(
                detail: "Trợ lý Pumi trên Telegram chưa được cấu hình.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        var providedSecret = context.Request.Headers["X-Telegram-Bot-Api-Secret-Token"].FirstOrDefault();
        if (!botClient.VerifyWebhookSecret(providedSecret))
        {
            return Results.Json(new { ok = false, message = "Unauthorized" }, statusCode: StatusCodes.Status403Forbidden);
        }

        JsonDocument document;
        try
        {
            document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: ct);
        }
        catch (JsonException)
        {
            return Results.Ok(new { ok = true });
        }

        using (document)
        {
            var incoming = ParseTelegramBotUpdatePayload(document.RootElement);
            if (incoming is null)
            {
                return Results.Ok(new { ok = true });
            }

            try
            {
                await telegramBot.HandleWebhookUpdateAsync(incoming, ct, status =>
                    context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("Pumo.Pumi.TelegramBot")
                        .LogWarning("Telegram rejected bot reply with HTTP {StatusCode}. No retry scheduled.", status));
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                var logger = context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("Pumo.Pumi.TelegramBot");
                logger?.LogWarning(ex, "Telegram Bot webhook handling failed.");
                return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
            }
        }

        return Results.Ok(new { ok = true });
    }

    private static TelegramBotIncomingUpdate? ParseTelegramBotUpdatePayload(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var updateId = ReadString(root, "update_id");

        if (root.TryGetProperty("callback_query", out var callback) && callback.ValueKind == JsonValueKind.Object)
        {
            var callbackId = ReadString(callback, "id");
            var data = ReadString(callback, "data");
            if (string.IsNullOrWhiteSpace(data))
            {
                return null;
            }

            string? chatId = null;
            var chatType = "private";
            if (callback.TryGetProperty("message", out var cbMessage) && cbMessage.ValueKind == JsonValueKind.Object &&
                cbMessage.TryGetProperty("chat", out var cbChat) && cbChat.ValueKind == JsonValueKind.Object)
            {
                chatId = ReadString(cbChat, "id");
                chatType = ReadString(cbChat, "type") ?? "private";
            }

            var (senderId, senderName, senderUsername) = ReadTelegramSender(callback);
            chatId ??= senderId;
            if (string.IsNullOrWhiteSpace(chatId))
            {
                return null;
            }

            var dedup = !string.IsNullOrWhiteSpace(updateId) ? $"tg-upd:{updateId}" : callbackId;
            return new TelegramBotIncomingUpdate(dedup, chatId, chatType, senderId ?? chatId, senderName, null, callbackId, data, senderUsername);
        }

        if (!root.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var text = ReadString(message, "text");
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        string? msgChatId = null;
        var msgChatType = "private";
        if (message.TryGetProperty("chat", out var chat) && chat.ValueKind == JsonValueKind.Object)
        {
            msgChatId = ReadString(chat, "id");
            msgChatType = ReadString(chat, "type") ?? "private";
        }

        var (msgSenderId, msgSenderName, msgSenderUsername) = ReadTelegramSender(message);
        msgChatId ??= msgSenderId;
        if (string.IsNullOrWhiteSpace(msgChatId))
        {
            return null;
        }

        var messageId = ReadString(message, "message_id");
        var msgDedup = !string.IsNullOrWhiteSpace(updateId) ? $"tg-upd:{updateId}" : messageId;
        return new TelegramBotIncomingUpdate(msgDedup, msgChatId, msgChatType, msgSenderId ?? msgChatId, msgSenderName, text, SenderUsername: msgSenderUsername);
    }

    private static (string? SenderId, string? SenderName, string? SenderUsername) ReadTelegramSender(JsonElement container)
    {
        if (!container.TryGetProperty("from", out var from) || from.ValueKind != JsonValueKind.Object)
        {
            return (null, null, null);
        }

        var id = ReadString(from, "id");
        var firstName = ReadString(from, "first_name")?.Trim();
        var lastName = ReadString(from, "last_name")?.Trim();
        var username = ReadString(from, "username")?.Trim().TrimStart('@');
        var fullName = string.Join(' ', new[] { firstName, lastName }.Where(s => !string.IsNullOrWhiteSpace(s)));
        var name = string.IsNullOrWhiteSpace(fullName) ? username : fullName;
        return (id, string.IsNullOrWhiteSpace(name) ? null : name, string.IsNullOrWhiteSpace(username) ? null : username);
    }

    private static async Task<IResult> ReceiveZaloBotWebhookAsync(
        HttpContext context,
        PumiZaloBotService zaloBot,
        CancellationToken ct)
    {
        var botClient = context.RequestServices.GetService<IZaloBotClient>();
        if (botClient?.IsConfigured != true)
        {
            return Results.Problem(
                detail: "Trợ lý Pumi trên Zalo chưa được cấu hình.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        var providedSecret = context.Request.Headers["X-Bot-Api-Secret-Token"].FirstOrDefault();
        if (!botClient.VerifyWebhookSecret(providedSecret))
        {
            return Results.Json(new { ok = false, message = "Unauthorized" }, statusCode: StatusCodes.Status403Forbidden);
        }

        JsonDocument document;
        try
        {
            document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: ct);
        }
        catch (JsonException)
        {
            return Results.Ok(new { ok = true });
        }

        using (document)
        {
            var incoming = ParseZaloBotWebhookPayload(document.RootElement);
            if (incoming is null)
            {
                return Results.Ok(new { ok = true });
            }

            try
            {
                await zaloBot.HandleWebhookMessageAsync(incoming, ct, status =>
                    context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("Pumo.Pumi.ZaloBot")
                        .LogWarning("Zalo rejected bot reply with HTTP {StatusCode}. No retry scheduled.", status));
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                var logger = context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("Pumo.Pumi.ZaloBot");
                logger?.LogWarning(ex, "Zalo Bot webhook handling failed.");
                return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
            }
        }

        return Results.Ok(new { ok = true });
    }

    private static ZaloBotIncomingMessage? ParseZaloBotWebhookPayload(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var payload = root.TryGetProperty("result", out var resultElement) && resultElement.ValueKind == JsonValueKind.Object
            ? resultElement
            : root;

        var eventName = ReadString(payload, "event_name");
        if (!string.IsNullOrWhiteSpace(eventName) &&
            !string.Equals(eventName, "message.text.received", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (!payload.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var text = ReadString(message, "text");
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        string? chatId = null;
        var chatType = "private";
        if (message.TryGetProperty("chat", out var chat) && chat.ValueKind == JsonValueKind.Object)
        {
            chatId = ReadString(chat, "id");
            chatType = ReadString(chat, "chat_type") ?? ReadString(chat, "type") ?? "private";
        }

        string? senderId = null;
        string? senderName = null;
        if (message.TryGetProperty("from", out var from) && from.ValueKind == JsonValueKind.Object)
        {
            senderId = ReadString(from, "id");
            senderName = ReadString(from, "display_name") ?? ReadString(from, "name");
        }

        chatId ??= senderId;
        if (string.IsNullOrWhiteSpace(chatId))
        {
            return null;
        }

        var messageId = ReadString(message, "message_id") ?? ReadString(message, "msg_id");
        return new ZaloBotIncomingMessage(
            messageId,
            chatId,
            chatType,
            senderId ?? chatId,
            senderName,
            text);
    }

    private static string? ReadString(JsonElement element, string propertyName)
    {
        if (!element.TryGetProperty(propertyName, out var value))
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.String => value.GetString(),
            JsonValueKind.Number => value.GetRawText(),
            _ => null
        };
    }
}

internal sealed record ReceiptRequest(Guid RequestId, string MimeType, byte[] Image);
internal sealed record RecognizeTextRequest(Guid RequestId, string Text);
internal sealed record AssistantQueryRequest(Guid RequestId, string Text, Guid? ConversationId = null);
internal sealed record CompareAssistantRequest(
    Guid RequestId,
    DateOnly FirstFrom,
    DateOnly FirstTo,
    DateOnly SecondFrom,
    DateOnly SecondTo,
    Guid? SourceWalletId = null,
    Guid? PurposeWalletId = null);
internal sealed record ConfirmDraftRequest(
    Guid SourceWalletId,
    Guid? PurposeWalletId,
    Guid? GoalId,
    bool IsExpense,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note);
