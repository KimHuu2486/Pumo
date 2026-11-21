// Purpose: Expose HTTP Minimal API endpoints for owned notifications, read-state and email preferences.
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Pumo.BuildingBlocks.Web;
using Pumo.Shared;

namespace Pumo.Notifications.Api;

/// <summary>HTTP presentation endpoints for the Notifications bounded context.</summary>
public static class NotificationsEndpoints
{
    public static void MapNotificationsEndpoints(this IEndpointRouteBuilder app)
    {
        MapLegacyOccurrenceNotifications(app);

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

    private static void MapLegacyOccurrenceNotifications(IEndpointRouteBuilder app)
    {
        var legacy = app.MapGroup("/api/v1/recurring/notifications")
            .WithTags("Thông báo")
            .RequireAuthorization(policy => policy.RequireRole(AccountRoleNames.User));
        legacy.ExcludeFromDescription();

        legacy.MapGet("", async (ClaimsPrincipal user, NotificationService service, CancellationToken ct) =>
            (await service.ListAsync(RequestOwner.GetId(user), 200, 0, ct))
                .Where(n => n.TargetType == "occurrence")
                .Select(n => new { n.Id, OccurrenceId = n.TargetId, n.Kind, n.CreatedAt, n.ReadAt }));

        legacy.MapPut("/read", async (ClaimsPrincipal user, ReadNotificationsRequest request, NotificationService service, CancellationToken ct) =>
        {
            await service.MarkReadAsync(RequestOwner.GetId(user), request.NotificationId, ct, "occurrence");
            return Results.NoContent();
        });
    }
}

internal sealed record ReadNotificationsRequest(Guid? NotificationId);
internal sealed record EmailPreferenceRequest(bool EmailEnabled);
