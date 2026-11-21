// Purpose: Expose HTTP Minimal API endpoints for Pumi transaction draft recognition, cancellation and confirmation.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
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

        routes.MapGet("/drafts/{id:guid}", (ClaimsPrincipal principal, Guid id, DraftService drafts, CancellationToken ct) =>
            drafts.ReadAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapGet("/usage/today", (ClaimsPrincipal principal, DraftService drafts, CancellationToken ct) =>
            drafts.CountTodayAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/drafts/text", async (
            ClaimsPrincipal principal,
            RecognizeTextRequest request,
            DraftWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.RecognizeAsync(RequestOwner.GetId(principal), request.RequestId, request.Text, ct)));

        routes.MapPost("/drafts/{id:guid}/cancel", async (
            ClaimsPrincipal principal,
            Guid id,
            DraftWorkflow workflow,
            CancellationToken ct) =>
        {
            await workflow.CancelAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

        routes.MapPut("/drafts/{id:guid}/confirmation", async (
            ClaimsPrincipal principal,
            Guid id,
            ConfirmDraftRequest request,
            DraftWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.ConfirmAsync(
                RequestOwner.GetId(principal), id, request.SourceWalletId, request.PurposeWalletId,
                request.GoalId, request.IsExpense, request.AmountVnd, request.OccurredAt, request.Note, ct)));
    }
}

internal sealed record RecognizeTextRequest(Guid RequestId, string Text);
internal sealed record ConfirmDraftRequest(
    Guid SourceWalletId,
    Guid? PurposeWalletId,
    Guid? GoalId,
    bool IsExpense,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note);
