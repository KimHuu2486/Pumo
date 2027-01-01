// Purpose: Expose HTTP Minimal API endpoints for budget plans, periods, allocations and savings goals.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Planning.Api;

/// <summary>HTTP presentation endpoints for the Planning bounded context.</summary>
public static class PlanningEndpoints
{
    public static void MapPlanningEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/planning")
            .WithTags("Ngân sách")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

        MapBudgets(routes);
        MapGoals(routes);
    }

    private static void MapBudgets(RouteGroupBuilder routes)
    {
        routes.MapGet("/plan", async (ClaimsPrincipal principal, PlanningService planning, BudgetPlanProcessor processor, CancellationToken ct) =>
        {
            var owner = RequestOwner.GetId(principal);
            var today = processor.Today;
            var plan = await planning.GetPlanAsync(owner, null, ct);
            var currentPlan = plan is not null && plan.EffectiveFrom > today
                ? await planning.GetPlanAsync(owner, today, ct)
                : plan;
            return TypedResults.Ok(new { plan, currentPlan });
        });

        routes.MapPut("/plan", async (ClaimsPrincipal principal, BudgetPlan plan, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.SavePlanAsync(RequestOwner.GetId(principal), plan, ct)));

        routes.MapPost("/periods/process", async (ClaimsPrincipal principal, BudgetPlanProcessor processor, CancellationToken ct) =>
            TypedResults.Ok(new { period = await processor.ProcessAsync(RequestOwner.GetId(principal), ct) }));

        routes.MapGet("/periods", (ClaimsPrincipal principal, PlanningService planning, CancellationToken ct) =>
            planning.ListPeriodsAsync(RequestOwner.GetId(principal), ct));

        routes.MapGet("/period-bundles", (ClaimsPrincipal principal, PlanningService planning, CancellationToken ct) =>
            planning.ListPeriodBundlesAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/periods", async (ClaimsPrincipal principal, CreateBudgetPeriodRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Created((string?)null, await workflow.CreatePeriodAsync(RequestOwner.GetId(principal), request.StartOn, request.Cycle, ct)));

        routes.MapGet("/periods/{id:guid}", (ClaimsPrincipal principal, Guid id, PlanningWorkflow workflow, CancellationToken ct) =>
            workflow.ReadBudgetAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapGet("/periods/{id:guid}/allocations", (ClaimsPrincipal principal, Guid id, PlanningService planning, CancellationToken ct) =>
            planning.HistoryAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapGet("/periods/{id:guid}/automatic-grants", (ClaimsPrincipal principal, Guid id, PlanningService planning, CancellationToken ct) =>
            planning.AutomaticHistoryAsync(RequestOwner.GetId(principal), id, ct));

        routes.MapPost("/periods/{id:guid}/allocations", async (
            ClaimsPrincipal principal,
            Guid id,
            ChangeAllocationRequest request,
            PlanningWorkflow workflow,
            CancellationToken ct) =>
            TypedResults.Ok(await workflow.ChangeAllocationAsync(
                RequestOwner.GetId(principal), id, request.RequestId, request.FromPurposeId, request.ToPurposeId, request.AmountVnd, ct)));
    }

    private static void MapGoals(RouteGroupBuilder routes)
    {
        routes.MapGet("/goals", (ClaimsPrincipal principal, GoalService goals, CancellationToken ct) =>
            goals.ListAsync(RequestOwner.GetId(principal), ct));

        routes.MapPost("/goals", async (ClaimsPrincipal principal, CreateGoalRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Created((string?)null, await workflow.CreateGoalAsync(
                RequestOwner.GetId(principal), request.Name, request.TargetVnd, ct, request.Color, request.Icon)));

        routes.MapPut("/goals/{id:guid}", async (ClaimsPrincipal principal, Guid id, UpdateGoalRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.UpdateGoalAsync(
                RequestOwner.GetId(principal), id, request.Name, request.TargetVnd, ct, request.Color, request.Icon)));

        routes.MapDelete("/goals/{id:guid}", async (ClaimsPrincipal principal, Guid id, PlanningWorkflow workflow, CancellationToken ct) =>
        {
            await workflow.DeleteGoalAsync(RequestOwner.GetId(principal), id, ct);
            return TypedResults.NoContent();
        });

        routes.MapPost("/goals/{id:guid}/savings", async (ClaimsPrincipal principal, Guid id, ChangeGoalSavingsRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.ChangeGoalSavingsAsync(RequestOwner.GetId(principal), id, request.RequestId, request.AmountVnd, ct)));

        routes.MapPost("/goals/{id:guid}/expenses", async (ClaimsPrincipal principal, Guid id, RecordGoalExpenseRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.RecordGoalExpenseAsync(
                RequestOwner.GetId(principal), id, request.RequestId, request.SourceWalletId, request.AmountVnd, request.OccurredAt, request.Note, ct)));

        routes.MapPost("/goals/{id:guid}/close", async (ClaimsPrincipal principal, Guid id, CloseGoalRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.CloseGoalAsync(RequestOwner.GetId(principal), id, request.Completed, ct)));

        routes.MapPut("/goals/{id:guid}/linked-expenses/{entryId:guid}", async (ClaimsPrincipal principal, Guid id, Guid entryId, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.AssignLinkedExpenseAsync(RequestOwner.GetId(principal), id, entryId, ct)));

        routes.MapPut("/goals/{id:guid}/expenses/{entryId:guid}", async (ClaimsPrincipal principal, Guid id, Guid entryId, UpdateGoalExpenseRequest request, PlanningWorkflow workflow, CancellationToken ct) =>
            TypedResults.Ok(await workflow.UpdateGoalExpenseAsync(
                RequestOwner.GetId(principal), id, entryId, request.AmountVnd, ct, request.SourceWalletId, request.OccurredAt, request.Note)));

        routes.MapDelete("/goals/{id:guid}/expenses/{entryId:guid}", async (ClaimsPrincipal principal, Guid id, Guid entryId, PlanningWorkflow workflow, CancellationToken ct) =>
        {
            await workflow.RemoveGoalExpenseAsync(RequestOwner.GetId(principal), id, entryId, ct);
            return TypedResults.NoContent();
        });
    }
}

internal sealed record CreateBudgetPeriodRequest(DateOnly StartOn, string Cycle);
internal sealed record ChangeAllocationRequest(Guid RequestId, Guid? FromPurposeId, Guid? ToPurposeId, long AmountVnd);
internal sealed record CreateGoalRequest(string Name, long TargetVnd, string? Color = null, string? Icon = null);
internal sealed record UpdateGoalRequest(string? Name, long? TargetVnd, string? Color = null, string? Icon = null);
internal sealed record ChangeGoalSavingsRequest(Guid RequestId, long AmountVnd);
internal sealed record RecordGoalExpenseRequest(Guid RequestId, Guid SourceWalletId, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record CloseGoalRequest(bool Completed);
internal sealed record UpdateGoalExpenseRequest(long AmountVnd, Guid? SourceWalletId = null, DateTimeOffset? OccurredAt = null, string? Note = null);
