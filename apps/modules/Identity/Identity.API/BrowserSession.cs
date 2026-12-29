// Purpose: Transport signed sessions in host-only cookies for the first-party browser clients.
using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;

namespace Pumo.Identity.Api;

/// <summary>Only a matching first-party origin and session header can use an ambient cookie.</summary>
internal static class BrowserSession
{
    internal const string Header = "X-Pumo-Session";

    // Separate the moderator and user portals. Never grant sibling subdomains ambient access.
    private static string? CookieName(HttpRequest request) =>
        (request.Host.Host.ToLowerInvariant(), request.Headers.Origin.ToString()) switch
        {
            ("api.pumo.uk", "https://pumo.uk") => "__Host-pumo-user",
            ("api.pumo.uk", "https://mod.pumo.uk") => "__Host-pumo-mod",
            ("api-staging.pumo.uk", "https://staging.pumo.uk") => "__Host-pumo-staging",
            ("api-staging.pumo.uk", "https://mod.staging.pumo.uk") => "__Host-pumo-staging-mod",
            _ => null
        };

    private static CookieOptions Options() => new()
    {
        HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = "/"
    };

    private static string Marker(Guid id, DateTimeOffset expiry) =>
        FormattableString.Invariant($"cookie:{id:N}:{expiry.ToUnixTimeSeconds()}");

    internal static string? Read(HttpRequest request) =>
        !request.Headers.ContainsKey("Authorization") &&
        request.Headers[Header].ToString().StartsWith("cookie:", StringComparison.Ordinal) &&
        CookieName(request) is { } name ? request.Cookies[name] : null;

    internal static bool Matches(HttpRequest request, ClaimsPrincipal user)
    {
        if (Read(request) is null)
            return true;

        // A tab still holding another account's marker must never act on the latest login.
        return Guid.TryParse(user.FindFirstValue("sid"), out var id) &&
            long.TryParse(user.FindFirstValue("exp"), CultureInfo.InvariantCulture, out var expiry) &&
            request.Headers[Header].ToString() == Marker(id, DateTimeOffset.FromUnixTimeSeconds(expiry));
    }

    internal static IResult Issue(HttpContext context, string jwt, Guid id, DateTimeOffset expiresAt)
    {
        if (CookieName(context.Request) is not { } name)
            return Results.StatusCode(StatusCodes.Status403Forbidden);

        var options = Options();
        options.Expires = expiresAt;
        context.Response.Cookies.Append(name, jwt, options);
        return Results.Ok(new TokenResponse(Marker(id, expiresAt), expiresAt));
    }

    // Exchange a previously issued bearer without extending its original lifetime.
    internal static IResult Migrate(HttpContext context)
    {
        var auth = context.Request.Headers.Authorization.ToString();
        if (context.Request.Headers[Header].ToString() != "migrate" ||
            !auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParse(context.User.FindFirstValue("sid"), out var id) ||
            !long.TryParse(context.User.FindFirstValue("exp"), CultureInfo.InvariantCulture, out var exp))
            return Results.BadRequest();

        return Issue(context, auth[7..].Trim(), id, DateTimeOffset.FromUnixTimeSeconds(exp));
    }

    internal static void Clear(HttpContext context)
    {
        if (Read(context.Request) is not null && CookieName(context.Request) is { } name)
            context.Response.Cookies.Delete(name, Options());
    }
}
