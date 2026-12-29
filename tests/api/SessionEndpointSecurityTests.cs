// Purpose: Verify session HTTP endpoints block cross-user revocation and revoke JWTs after keepCurrent, logout-all and password change.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>HTTP regression tests for session revocation and IDOR protection on the real API host.</summary>
public sealed class SessionEndpointSecurityTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";

    /// <summary>Verifies a User cannot revoke another User's session, keepCurrent spares only the caller and logout-all revokes every token.</summary>
    [PostgresFact]
    public async Task SessionRevocation_BlocksIdor_KeepCurrentSparesCaller_AndLogoutAllRevokesEverything()
    {
        var ownerId = await RegisterVerifiedUserAsync("sess-a@example.com", "A", Password);
        await RegisterVerifiedUserAsync("sess-b@example.com", "B", Password);
        await using var factory = CreateApiFactory();
        using var a1 = factory.CreateClient();
        using var a2 = factory.CreateClient();
        using var b = factory.CreateClient();
        await LoginApiClientAsync(a1, "sess-a@example.com", Password);
        await LoginApiClientAsync(a2, "sess-a@example.com", Password);
        await LoginApiClientAsync(b, "sess-b@example.com", Password);

        var bSessions = await b.GetFromJsonAsync<JsonElement>("/api/v1/identity/sessions");
        var bSessionId = bSessions.EnumerateArray().Single(s => s.GetProperty("isCurrent").GetBoolean()).GetProperty("id").GetGuid();

        // IDOR: A cannot revoke B's session
        using var idor = await a1.DeleteAsync($"/api/v1/identity/sessions/{bSessionId}");
        Assert.Equal(HttpStatusCode.NotFound, idor.StatusCode);
        using var bStillActive = await b.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.OK, bStillActive.StatusCode);

        // keepCurrent=true revokes the other device only
        using var keep = await a1.DeleteAsync("/api/v1/identity/sessions?keepCurrent=true");
        Assert.Equal(HttpStatusCode.NoContent, keep.StatusCode);
        using var a1After = await a1.GetAsync("/api/v1/identity/sessions");
        using var a2After = await a2.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.OK, a1After.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, a2After.StatusCode);

        // logout allDevices revokes the caller too
        using var a3 = factory.CreateClient();
        await LoginApiClientAsync(a3, "sess-a@example.com", Password);
        using var logout = await a1.PostAsJsonAsync("/api/v1/identity/logout", new { allDevices = true });
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        using var a1Dead = await a1.GetAsync("/api/v1/identity/sessions");
        using var a3Dead = await a3.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.Unauthorized, a1Dead.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, a3Dead.StatusCode);

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        Assert.Equal(2, await db.UserActivities.CountAsync(x => x.AccountId == ownerId && x.Event == UserActivityEvents.Logout));
    }

    /// <summary>Malformed credentials must not count towards moderator alerts.</summary>
    [PostgresFact]
    public async Task InvalidPasswordLengthDoesNotRecordLoginFailure()
    {
        const string email = "invalid-length@example.com";
        var ownerId = await RegisterVerifiedUserAsync(email, "Test", Password);
        await using var factory = CreateApiFactory();
        using var client = factory.CreateClient();
        foreach (var password in new[] { "", new string('x', 257) })
        {
            using var result = await client.PostAsJsonAsync("/api/v1/identity/login", new { email, password });
            Assert.Equal(HttpStatusCode.Unauthorized, result.StatusCode);
        }

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        Assert.False(await db.UserActivities.AnyAsync(x => x.AccountId == ownerId && x.Event == UserActivityEvents.LoginFailure));
    }

    /// <summary>Verifies changing the password revokes the User's other sessions.</summary>
    [PostgresFact]
    public async Task PasswordChange_RevokesOtherSessions()
    {
        await RegisterVerifiedUserAsync("sess-pw@example.com", "Pw", Password);
        await using var factory = CreateApiFactory();
        using var first = factory.CreateClient();
        using var other = factory.CreateClient();
        await LoginApiClientAsync(first, "sess-pw@example.com", Password);
        await LoginApiClientAsync(other, "sess-pw@example.com", Password);

        using var change = await first.PutAsJsonAsync("/api/v1/identity/password",
            new { currentPassword = Password, newPassword = "PumoTest!2027" });
        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);
        using var otherAfter = await other.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.Unauthorized, otherAfter.StatusCode);
    }
}
