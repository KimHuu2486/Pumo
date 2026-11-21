// Purpose: Expose HTTP Minimal API endpoints for wallets, transactions, internal transfers and XePay banking sync.
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Ledger.Api;

/// <summary>HTTP presentation endpoints for the Ledger bounded context.</summary>
public static class LedgerEndpoints
{
    public static void MapLedgerEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/ledger")
            .WithTags("Ví và giao dịch")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

        MapWallets(routes);
        MapTransactions(routes);
        MapTransfers(routes);
    }

    private static void MapWallets(RouteGroupBuilder routes)
    {
        routes.MapGet("/source-wallets", (ClaimsPrincipal principal, WalletService wallets, CancellationToken ct) =>
            wallets.ListWalletsAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/source-wallets", async (ClaimsPrincipal principal, CreateSourceWalletRequest request, WalletService wallets, CancellationToken ct) =>
            TypedResults.Created((string?)null, await wallets.CreateWalletAsync(
                RequestOwner.GetId(principal), request.Name, request.OpeningBalanceVnd, ct,
                request.SourceType, request.Color, request.Icon)));

        routes.MapPut("/source-wallets/{id:guid}", (ClaimsPrincipal principal, Guid id, UpdateWalletRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UpdateSourceAsync(RequestOwner.GetId(principal), id, request.Name, request.SourceType, request.Color, request.Icon, ct));

        routes.MapPost("/source-wallets/{id:guid}/archive", (ClaimsPrincipal principal, Guid id, WalletService wallets, CancellationToken ct) =>
            wallets.ArchiveAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapPost("/source-wallets/{id:guid}/restore", async (ClaimsPrincipal principal, Guid id, RestoreRequest request,
            WalletService wallets, BankSynchronization bank, IServiceProvider services, CancellationToken ct) =>
        {
            var owner = RequestOwner.GetId(principal);
            var wallet = await wallets.RestoreAsync(owner, id, request.Name, ct);
            if (wallet.ProviderAccountId is not null && wallet.Provider is not null)
            {
                var gateway = services.GetService(typeof(IBankGateway)) as IBankGateway;
                try
                {
                    if (gateway is null) throw new HttpRequestException("XePay chưa được cấu hình.");
                    wallet = await bank.SynchronizeAsync(owner, id, wallet.Provider, gateway, ct);
                }
                catch (Exception error) when (error is HttpRequestException or LedgerRuleException ||
                    error is OperationCanceledException && !ct.IsCancellationRequested)
                {
                    await bank.NotifySyncFailureAsync(owner, id, ct);
                }
            }
            return wallet;
        });

        routes.MapPost("/source-wallets/{id:guid}/unlink", (ClaimsPrincipal principal, Guid id, UnlinkRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UnlinkAsync(RequestOwner.GetId(principal), id, request.AccountId, request.BalanceVnd, ct));

        routes.MapGet("/purpose-wallets", (ClaimsPrincipal principal, WalletService wallets, CancellationToken ct) =>
            wallets.ListPurposesAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/purpose-wallets", async (ClaimsPrincipal principal, CreatePurposeWalletRequest request, WalletService wallets, CancellationToken ct) =>
            TypedResults.Created((string?)null, await wallets.CreatePurposeAsync(
                RequestOwner.GetId(principal), request.Name, ct, request.Color, request.Icon)));

        routes.MapPut("/purpose-wallets/{id:guid}", (ClaimsPrincipal principal, Guid id, UpdateWalletRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.UpdatePurposeAsync(RequestOwner.GetId(principal), id, request.Name, request.IsActive, request.Color, request.Icon, ct));

        routes.MapPut("/purpose-wallets/{id:guid}/status", (ClaimsPrincipal principal, Guid id, SetPurposeStatusRequest request, WalletService wallets, CancellationToken ct) =>
            wallets.SetPurposeStatusAsync(RequestOwner.GetId(principal), id, request.IsActive, ct));
    }

    private static void MapTransactions(RouteGroupBuilder routes)
    {
        routes.MapGet("/transactions", (ClaimsPrincipal principal, int? limit, int? offset, LedgerService ledger, CancellationToken ct) =>
            ledger.ListEntriesAsync(RequestOwner.GetId(principal), limit ?? 50, ct, offset ?? 0));

        routes.MapGet("/report", (ClaimsPrincipal principal, DateOnly startOn, DateOnly endOnExclusive, LedgerReports reports, CancellationToken ct) =>
            reports.ReportAsync(RequestOwner.GetId(principal), startOn, endOnExclusive, ct));

        routes.MapPost("/transactions", async (ClaimsPrincipal principal, CreateTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            TypedResults.Ok(await ledger.RecordAsync(
                RequestOwner.GetId(principal), request.RequestId, request.SourceWalletId,
                request.PurposeWalletId, request.IsExpense, request.AmountVnd, request.OccurredAt, request.Note, ct)));

        routes.MapPut("/transactions/{id:guid}/classification", (ClaimsPrincipal principal, Guid id, ClassifyTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            ledger.ClassifyAsync(RequestOwner.GetId(principal), id, request.PurposeWalletId, ct));

        routes.MapPut("/transactions/{id:guid}", async (ClaimsPrincipal principal, Guid id, EditManualEntryRequest request, LedgerService ledger, CancellationToken ct) =>
            TypedResults.Ok(await ledger.ChangeManualAsync(
                RequestOwner.GetId(principal), id, request.AmountVnd, request.OccurredAt,
                request.PurposeWalletId, request.Note, false, ct, request.SourceWalletId)));

        routes.MapDelete("/transactions/{id:guid}", async (ClaimsPrincipal principal, Guid id, LedgerService ledger, CancellationToken ct) =>
        {
            await ledger.ChangeManualAsync(RequestOwner.GetId(principal), id, null, null, null, null, true, ct);
            return TypedResults.NoContent();
        });
    }

    private static void MapTransfers(RouteGroupBuilder routes)
    {
        routes.MapPost("/internal-transfers/manual", async (ClaimsPrincipal principal, CreateManualTransferRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.TransferManualAsync(
                RequestOwner.GetId(principal), request.RequestId, request.FromWalletId, request.ToWalletId,
                request.AmountVnd, request.OccurredAt, request.Note, ct))));

        routes.MapPost("/internal-transfers/pair", async (ClaimsPrincipal principal, PairTransferRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.PairTransferAsync(
                RequestOwner.GetId(principal), request.OutgoingId, request.IncomingId, ct))));

        routes.MapPost("/internal-transfers/manual-counterpart", async (ClaimsPrincipal principal, CreateCounterpartRequest request, LedgerTransfers transfers, CancellationToken ct) =>
            TypedResults.Ok(new TransferResult(await transfers.CreateManualCounterpartAsync(
                RequestOwner.GetId(principal), request.LinkedEntryId, request.ManualWalletId, ct))));
    }
}

/// <summary>HTTP endpoints bridging XePay bank accounts, reconciliation and HMAC-signed webhooks.</summary>
public static class XePayEndpoints
{
    private const string Provider = "xepay";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static void MapXePayEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/xepay")
            .WithTags("XePay")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));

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

        routes.MapGet("/accounts", async (ClaimsPrincipal principal, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            var linked = await bank.LinkedAccountIdsAsync(Provider, ct);
            var accounts = await gateway.ListAccountsAsync(ct);
            return accounts.Where(account => IsVisible(account.Id, ownerId) && !linked.Contains(account.Id)).ToArray();
        });

        routes.MapPost("/accounts", async (ClaimsPrincipal principal, CreateXePayAccountRequest request, IBankSimulatorGateway simulator, CancellationToken ct) =>
            TypedResults.Ok(await simulator.OpenAccountAsync(
                RequestOwner.GetId(principal), request.Institution, request.Name, request.OpeningBalanceVnd, ct)));

        routes.MapPost("/links", async (ClaimsPrincipal principal, LinkXePayRequest request, IBankGateway gateway, BankSynchronization bank, CancellationToken ct) =>
        {
            var ownerId = RequestOwner.GetId(principal);
            if (!IsVisible(request.AccountId, ownerId))
            {
                throw new LedgerRuleException("Không tìm thấy tài khoản XePay có thể liên kết.");
            }

            var account = await gateway.ReadAccountAsync(request.AccountId, ct);
            if (request.ExpectedProviderBalanceVnd is long expected && account.BalanceVnd != expected)
            {
                throw new LedgerRuleException("Số dư XePay đã thay đổi. Mở lại liên kết để xác nhận số dư mới.");
            }

            return TypedResults.Ok(await bank.LinkAsync(
                ownerId, Provider, account, ct,
                request.ExistingWalletId, request.Name, request.ExpectedManualBalanceVnd));
        });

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

        BankMovement? movement;
        try
        {
            movement = JsonSerializer.Deserialize<BankMovement>(json, JsonOptions);
        }
        catch (JsonException)
        {
            return Results.BadRequest();
        }

        if (movement is null)
        {
            return Results.BadRequest();
        }

        await bank.ApplyMovementAsync(Provider, movement, ct);
        return Results.NoContent();
    }

    private static bool IsVisible(string? id, Guid ownerId)
    {
        var parts = id?.Split('-');
        return parts is { Length: 1 or 2 } ||
               (parts is { Length: 3 } && parts[1] == ownerId.ToString("N"));
    }
}

internal sealed record RestoreRequest(string? Name);
internal sealed record UnlinkRequest(string AccountId, long BalanceVnd);
internal sealed record CreateSourceWalletRequest(string Name, long OpeningBalanceVnd, string? SourceType, string? Color, string? Icon);
internal sealed record CreatePurposeWalletRequest(string Name, string? Color, string? Icon);
internal sealed record UpdateWalletRequest(string? Name, string? SourceType, bool? IsActive, string? Color, string? Icon);
internal sealed record SetPurposeStatusRequest(bool IsActive);
internal sealed record CreateTransactionRequest(Guid RequestId, Guid SourceWalletId, Guid? PurposeWalletId, bool IsExpense, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record ClassifyTransactionRequest(Guid? PurposeWalletId);
internal sealed record EditManualEntryRequest(long AmountVnd, DateTimeOffset OccurredAt, Guid? PurposeWalletId, string? Note, Guid? SourceWalletId = null);
internal sealed record PairTransferRequest(Guid OutgoingId, Guid IncomingId);
internal sealed record CreateCounterpartRequest(Guid LinkedEntryId, Guid ManualWalletId);
internal sealed record CreateManualTransferRequest(Guid RequestId, Guid FromWalletId, Guid ToWalletId, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record TransferResult(Guid TransferId);
internal sealed record CreateXePayAccountRequest(string Institution, string Name, long OpeningBalanceVnd);
internal sealed record LinkXePayRequest(string AccountId, Guid? ExistingWalletId, string? Name, long? ExpectedManualBalanceVnd, long? ExpectedProviderBalanceVnd);
