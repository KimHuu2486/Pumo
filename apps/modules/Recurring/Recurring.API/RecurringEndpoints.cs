// Purpose: Expose HTTP Minimal API endpoints for recurring schedules and occurrence confirmations.
using System.Security.Claims;
using FluentValidation;
using FluentValidation.Results;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Recurring.Api;

/// <summary>HTTP presentation endpoints for the Recurring bounded context.</summary>
public static class RecurringEndpoints
{
    public static void MapRecurringEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/recurring")
            .WithTags("Lịch định kỳ")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

        MapSchedules(routes);
        MapOccurrences(routes);
    }

    private static void MapSchedules(RouteGroupBuilder routes)
    {
        routes.MapGet("/schedules", (ClaimsPrincipal principal, RecurringService recurring, CancellationToken ct) =>
            recurring.ListSchedulesAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/schedules", async (
            ClaimsPrincipal principal,
            CreateScheduleRequest request,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
        {
            var isExpense = RequireIsExpense(request.IsExpense);
            var id = await workflow.CreateScheduleAsync(
                RequestOwner.GetId(principal), request.Name, request.ExpectedAmountVnd, isExpense,
                request.Frequency, request.FirstDueOn, request.SuggestedPurposeId, request.RequiredGoalId,
                ct, request.Interval, request.ExpectedSourceId);

            return TypedResults.Created((string?)null, new ScheduleResult(id));
        });

        routes.MapPut("/schedules/{id:guid}/status", async (
            ClaimsPrincipal principal,
            Guid id,
            SetScheduleStatusRequest request,
            RecurringService recurring,
            CancellationToken ct) =>
        {
            await recurring.SetStatusAsync(RequestOwner.GetId(principal), id, request.Status, ct);
            return TypedResults.NoContent();
        });

        routes.MapPut("/schedules/{id:guid}", async (
            ClaimsPrincipal principal,
            Guid id,
            CreateScheduleRequest request,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
        {
            var isExpense = RequireIsExpense(request.IsExpense);
            await workflow.UpdateScheduleAsync(
                RequestOwner.GetId(principal), id, request.Name, request.ExpectedAmountVnd, isExpense,
                request.Frequency, request.FirstDueOn, request.SuggestedPurposeId, request.RequiredGoalId,
                ct, request.Interval, request.ExpectedSourceId);

            return TypedResults.NoContent();
        });
    }

    private static void MapOccurrences(RouteGroupBuilder routes)
    {
        routes.MapPost("/occurrences/generate", async (ClaimsPrincipal principal, RecurringService recurring, CancellationToken ct) =>
        {
            await recurring.GenerateAsync(RequestOwner.GetId(principal), ct);
            return TypedResults.NoContent();
        });

        routes.MapGet("/occurrences", (ClaimsPrincipal principal, RecurringService recurring, CancellationToken ct) =>
            recurring.ListAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/occurrences/{id:guid}/skip", async (ClaimsPrincipal principal, Guid id, RecurringService recurring, CancellationToken ct) =>
        {
            await recurring.SkipAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

        routes.MapPut("/occurrences/{id:guid}/confirmation", async (
            ClaimsPrincipal principal,
            Guid id,
            ConfirmOccurrenceRequest request,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.ConfirmExistingAsync(
                RequestOwner.GetId(principal), id, request.TransactionId, request.AssignGoalId, ct)));

        routes.MapDelete("/occurrences/{id:guid}/confirmation", async (ClaimsPrincipal principal, Guid id, RecurringService recurring, CancellationToken ct) =>
        {
            await recurring.UndoAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

        routes.MapPost("/occurrences/{id:guid}/classify-and-confirm", async (
            ClaimsPrincipal principal,
            Guid id,
            ClassifyAndConfirmRequest request,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.ClassifyAndConfirmAsync(
                RequestOwner.GetId(principal), id, request.TransactionId, request.PurposeWalletId, ct)));

        routes.MapDelete("/occurrences/{id:guid}/required-goal", async (
            ClaimsPrincipal principal,
            Guid id,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.DropRequiredGoalAsync(RequestOwner.GetId(principal), id, ct)));

        routes.MapPost("/occurrences/{id:guid}/record-and-confirm", async (
            ClaimsPrincipal principal,
            Guid id,
            RecordForOccurrenceRequest request,
            OccurrenceWorkflow workflow,
            CancellationToken ct) =>
        {
            var isExpense = RequireIsExpense(request.IsExpense);
            return TypedResults.Ok(await workflow.RecordAndConfirmAsync(
                RequestOwner.GetId(principal), id, request.RequestId, request.SourceWalletId,
                request.PurposeWalletId, request.GoalId, isExpense, request.AmountVnd,
                request.OccurredAt, request.Note, ct));
        });
    }

    private static bool RequireIsExpense(bool? isExpense) =>
        isExpense ?? throw new ValidationException(
            [new ValidationFailure("IsExpense", "Vui lòng chọn loại thu hoặc chi (isExpense).")]);
}

internal sealed record CreateScheduleRequest(
    string Name,
    long ExpectedAmountVnd,
    bool? IsExpense,
    string Frequency,
    DateOnly FirstDueOn,
    Guid? SuggestedPurposeId,
    Guid? RequiredGoalId,
    int Interval = 1,
    Guid? ExpectedSourceId = null);

internal sealed record SetScheduleStatusRequest(string Status);
internal sealed record ScheduleResult(Guid Id);
internal sealed record ConfirmOccurrenceRequest(Guid TransactionId, Guid? AssignGoalId);
internal sealed record ClassifyAndConfirmRequest(Guid TransactionId, Guid? PurposeWalletId);
internal sealed record RecordForOccurrenceRequest(
    Guid RequestId,
    Guid SourceWalletId,
    Guid? PurposeWalletId,
    Guid? GoalId,
    bool? IsExpense,
    long AmountVnd,
    DateTimeOffset OccurredAt,
    string? Note);
