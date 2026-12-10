// Purpose: Expose HTTP endpoints bridging XePay bank accounts, reconciliation and HMAC-signed webhooks.
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Ledger.Api;

/// <summary>HTTP endpoints bridging XePay bank accounts, reconciliation and HMAC-signed webhooks.</summary>
public static class XePayEndpoints
{
    private const string Provider = "xepay";

    /// <summary>Maps authenticated development XePay account, linking and synchronization endpoints.</summary>
    public static void MapXePayEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/xepay")
            .WithTags("XePay")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

        routes.AddEndpointFilter(async (context, next) =>
        {
            try
            {
                return await next(context);
            }
            catch (HttpRequestException)
            {
                return Results.Problem("XePay chưa phản hồi.", statusCode: StatusCodes.Status502BadGateway);
            }
        });

        routes.MapGet("/accounts", (ClaimsPrincipal principal, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
            bank.ListAvailableXePayAccountsAsync(RequestOwner.GetId(principal), gateway, ct));

        routes.MapPost("/accounts", async (ClaimsPrincipal principal, CreateXePayAccountRequest request, IBankSimulatorGateway simulator, CancellationToken ct) =>
            TypedResults.Ok(await BankSynchronization.OpenXePayAccountAsync(
                RequestOwner.GetId(principal), simulator, request.Institution, request.Name, request.OpeningBalanceVnd, ct)));

        routes.MapPost("/links", async (ClaimsPrincipal principal, LinkBankAccountRequest request, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
            TypedResults.Ok(await bank.LinkXePayAccountAsync(
                RequestOwner.GetId(principal),
                gateway,
                request.AccountId,
                request.ExistingWalletId,
                request.Name,
                request.ExpectedManualBalanceVnd,
                request.ExpectedProviderBalanceVnd,
                ct)));

        routes.MapPost("/links/{walletId:guid}/sync", async (ClaimsPrincipal principal, Guid walletId, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            try
            {
                return TypedResults.Ok(await bank.SynchronizeAsync(ownerId, walletId, Provider, gateway, ct));
            }
            catch (Exception error) when (error is HttpRequestException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                await bank.NotifySyncFailureAsync(ownerId, walletId, ct);
                return Results.Problem("Chưa đồng bộ được. Vui lòng thử lại.", statusCode: StatusCodes.Status502BadGateway);
            }
        });
    }

    /// <summary>Maps the HMAC-SHA256 verified XePay webhook receiver endpoint.</summary>
    public static void MapXePayWebhook(this IEndpointRouteBuilder app, string webhookKey)
    {
        var signingKey = Encoding.UTF8.GetBytes(webhookKey);
        app.MapPost("/api/v1/xepay/webhook", (HttpRequest request, BankSynchronization bank, CancellationToken ct) =>
                ReceiveWebhookAsync(request, bank, signingKey, ct))
            .WithTags("XePay")
            .WithMetadata(new RequestSizeLimitAttribute(16_384));
    }

    private static async Task<IResult> ReceiveWebhookAsync(
        HttpRequest request,
        BankSynchronization bank,
        byte[] signingKey,
        CancellationToken ct)
    {
        if (!request.Headers.TryGetValue("X-XePay-Signature", out var signature) ||
            signature.Count != 1 ||
            signature[0] is not { Length: 64 } suppliedSignature)
        {
            return Results.Unauthorized();
        }

        using var reader = new StreamReader(request.Body);
        var json = await reader.ReadToEndAsync(ct);
        var hash = HMACSHA256.HashData(signingKey, Encoding.UTF8.GetBytes(json));
        var expectedSignature = Encoding.ASCII.GetBytes(Convert.ToHexString(hash));
        if (!CryptographicOperations.FixedTimeEquals(expectedSignature, Encoding.ASCII.GetBytes(suppliedSignature)))
        {
            return Results.Unauthorized();
        }

        return await bank.ApplyXePayWebhookJsonAsync(json, ct)
            ? Results.NoContent()
            : Results.BadRequest();
    }
}
