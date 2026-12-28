// Purpose: Expose Pumi insights, assistant queries, usage and transaction draft endpoints.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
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
