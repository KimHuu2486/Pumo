// Purpose: Expose HTTP Minimal API endpoints for owned notifications, read-state and email preferences.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;

namespace Pumo.Notifications.Api;

/// <summary>HTTP presentation endpoints for the Notifications bounded context.</summary>
public static class NotificationsEndpoints
{
    /// <summary>Maps authenticated notification inbox, read-state, email preference and delivery endpoints.</summary>
    public static void MapNotificationsEndpoints(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/v1/notifications")
            .WithTags("Thông báo")
            .RequireAuthorization();

        routes.MapGet("", (ClaimsPrincipal user, int? limit, int? offset, NotificationService service, CancellationToken ct) =>
            service.ListAsync(RequestOwner.GetId(user), limit ?? 100, offset ?? 0, ct));

        routes.MapPut("/read", async (ClaimsPrincipal user, ReadNotificationsRequest request, NotificationService service, CancellationToken ct) =>
        {
            await service.MarkReadAsync(RequestOwner.GetId(user), request.NotificationId, ct);
            return Results.NoContent();
        });

        routes.MapGet("/preferences", (ClaimsPrincipal user, NotificationService service, CancellationToken ct) =>
            service.PreferencesAsync(RequestOwner.GetId(user), ct));

        routes.MapPut("/preferences/{kind}", async (ClaimsPrincipal user, string kind, EmailPreferenceRequest request, NotificationService service, CancellationToken ct) =>
        {
            await service.SetPreferenceAsync(RequestOwner.GetId(user), kind, request.EmailEnabled, ct);
            return Results.NoContent();
        });

        routes.MapGet("/email-deliveries", (ClaimsPrincipal user, NotificationService service, CancellationToken ct) =>
            service.DeliveriesAsync(RequestOwner.GetId(user), ct));
    }
}

internal sealed record ReadNotificationsRequest(Guid? NotificationId);
internal sealed record EmailPreferenceRequest(bool EmailEnabled);
