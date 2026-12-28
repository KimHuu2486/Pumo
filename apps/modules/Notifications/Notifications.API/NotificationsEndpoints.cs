// Purpose: Expose HTTP Minimal API endpoints for owned notifications, read-state and email preferences.
using System.Security.Claims;
using FluentValidation;
using FluentValidation.Results;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Notifications.Api;

/// <summary>HTTP presentation endpoints for the Notifications bounded context.</summary>
public static class NotificationsEndpoints
{
    /// <summary>Maps authenticated notification inbox, read-state, email preference and delivery endpoints.</summary>
    public static void MapNotificationsEndpoints(this IEndpointRouteBuilder app, bool forecastNotices = false)
    {
        var routes = app.MapGroup("/api/v1/notifications")
            .WithTags("Thông báo")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User))
            .RequireRateLimiting("authenticated-api");

        routes.MapGet("", (ClaimsPrincipal user, int? limit, int? offset, NotificationService service, CancellationToken ct) =>
            service.ListAsync(RequestOwner.GetId(user), limit ?? 100, offset ?? 0, ct));

        routes.MapPut("/read", async (ClaimsPrincipal user, ReadNotificationsRequest request, NotificationService service, CancellationToken ct) =>
        {
            await service.MarkReadAsync(RequestOwner.GetId(user), request.NotificationId, ct);
            return Results.NoContent();
        });

        // The notice worker is independent of the forecast cards in chat.
        // Hide dormant preferences without deleting the user's saved choices.
        bool Active(string kind) => forecastNotices ||
            kind is not (NotificationKinds.ForecastOverspend or NotificationKinds.RunwayLow);

        routes.MapGet("/preferences", async (ClaimsPrincipal user, NotificationService service, CancellationToken ct) =>
        {
            var preferences = await service.PreferencesAsync(RequestOwner.GetId(user), ct);
            return preferences.Where(item => Active(item.Kind)).ToArray();
        });

        routes.MapPut("/preferences/{kind}", async (ClaimsPrincipal user, string kind, EmailPreferenceRequest request, NotificationService service, CancellationToken ct) =>
        {
            if (!Active(kind))
                return Results.NotFound();
            var enabled = request.EmailEnabled ?? throw new ValidationException(
                [new ValidationFailure("EmailEnabled", "Vui lòng chọn trạng thái nhận email (emailEnabled).")]);
            await service.SetPreferenceAsync(RequestOwner.GetId(user), kind, enabled, ct);
            return Results.NoContent();
        });

        routes.MapGet("/email-deliveries", (ClaimsPrincipal user, NotificationService service, CancellationToken ct) =>
            service.DeliveriesAsync(RequestOwner.GetId(user), ct));
    }
}

internal sealed record ReadNotificationsRequest(Guid? NotificationId);
internal sealed record EmailPreferenceRequest(bool? EmailEnabled);
