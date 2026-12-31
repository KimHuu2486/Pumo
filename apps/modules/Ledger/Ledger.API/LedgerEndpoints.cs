// Purpose: Expose HTTP Minimal API endpoints for source/purpose wallets, transactions, reports and internal transfers.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Ledger.Api;

/// <summary>HTTP presentation endpoints for the Ledger bounded context.</summary>
public static class LedgerEndpoints
{
    /// <summary>Maps authenticated wallet, transaction, report and internal transfer endpoints.</summary>
    public static void MapLedgerEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/ledger")
            .WithTags("Ví và giao dịch")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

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
            wallets.UpdateSourceAsync(RequestOwner.GetId(principal), id, request.Name, request.SourceType, request.Color, request.Icon, ct, request.ConfirmedBalanceVnd));

        routes.MapPost("/source-wallets/{id:guid}/archive", (ClaimsPrincipal principal, Guid id, WalletService wallets, CancellationToken ct) =>
            wallets.ArchiveAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapDelete("/source-wallets/{id:guid}", async (ClaimsPrincipal principal, Guid id, WalletService wallets, CancellationToken ct) =>
        {
            await wallets.DeleteArchivedAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

        routes.MapPost("/source-wallets/{id:guid}/restore", (
            ClaimsPrincipal principal,
            Guid id,
            RestoreRequest request,
            BankSynchronization bank,
            SePayConnectionService sePayConnections,
            IServiceProvider services,
            CancellationToken ct) =>
            bank.RestoreAndSyncAsync(
                RequestOwner.GetId(principal),
                id,
                request.Name,
                sePayConnections,
                services.GetService(typeof(IBankGateway)) as IBankGateway,
                ct));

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
            wallets.UpdatePurposeAsync(
                RequestOwner.GetId(principal),
                id,
                null,
                request.IsActive ?? throw new LedgerRuleException("Thiếu trạng thái hoạt động (isActive) của ví mục đích."),
                null,
                null,
                ct));

        routes.MapDelete("/purpose-wallets/{id:guid}", async (ClaimsPrincipal principal, Guid id, WalletService wallets, CancellationToken ct) =>
        {
            await wallets.DeleteUnusedPurposeAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });
    }

    private static void MapTransactions(RouteGroupBuilder routes)
    {
        routes.MapGet("/transactions", (ClaimsPrincipal principal, int? limit, int? offset, bool? isClassified, LedgerService ledger, CancellationToken ct) =>
            ledger.ListEntriesAsync(RequestOwner.GetId(principal), limit ?? 50, ct, offset ?? 0, isClassified));

        routes.MapGet("/report", (ClaimsPrincipal principal, DateOnly startOn, DateOnly endOnExclusive, Guid? sourceWalletId, Guid? purposeWalletId, LedgerService ledger, CancellationToken ct) =>
            ledger.GetScopedReportAsync(RequestOwner.GetId(principal), startOn, endOnExclusive, sourceWalletId, purposeWalletId, ct));

        routes.MapPost("/transactions", async (ClaimsPrincipal principal, CreateTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            TypedResults.Ok(await ledger.RecordAsync(
                RequestOwner.GetId(principal), request.RequestId, request.SourceWalletId,
                request.PurposeWalletId, request.IsExpense, request.AmountVnd, request.OccurredAt, request.Note, ct)));

        routes.MapPut("/transactions/{id:guid}/classification", (ClaimsPrincipal principal, Guid id, ClassifyTransactionRequest request, LedgerService ledger, CancellationToken ct) =>
            ledger.ClassifyAsync(RequestOwner.GetId(principal), id, request.PurposeWalletId, ct, request.Note, request.Skip, request.RememberPattern));

        routes.MapPost("/transactions/classify-batch", (ClaimsPrincipal principal, BatchClassifyRequest request, LedgerService ledger, CancellationToken ct) =>
            ledger.BatchClassifyAsync(RequestOwner.GetId(principal), request.Items, ct));

        routes.MapGet("/classification-rules", (ClaimsPrincipal principal, LedgerService ledger, CancellationToken ct) =>
            ledger.ListClassificationRulesAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/classification-rules", (ClaimsPrincipal principal, UpsertClassificationRuleRequest request, LedgerService ledger, CancellationToken ct) =>
            ledger.UpsertClassificationRuleAsync(RequestOwner.GetId(principal), request.Pattern, request.IsExpense, request.PurposeWalletId, ct));

        routes.MapDelete("/classification-rules/{id:guid}", async (ClaimsPrincipal principal, Guid id, LedgerService ledger, CancellationToken ct) =>
        {
            await ledger.DeleteClassificationRuleAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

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
        routes.MapDelete("/internal-transfers/{transferId:guid}", async (ClaimsPrincipal principal, Guid transferId, LedgerTransfers transfers, CancellationToken ct) =>
        {
            await transfers.DeleteManualTransferAsync(RequestOwner.GetId(principal), transferId, ct);
            return TypedResults.NoContent();
        });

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
