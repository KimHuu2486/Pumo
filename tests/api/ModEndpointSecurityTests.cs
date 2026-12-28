// Purpose: Verify Mod activity and alert HTTP endpoints enforce RBAC, expose no financial fields and require resolution reasons.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>HTTP tests for the Mod activity and alert endpoints on the real API host.</summary>
public sealed class ModEndpointSecurityTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";
    private static readonly string[] ForbiddenFragments =
        ["amount", "balance", "wallet", "note", "goal", "message", "content", "conversation"];

    /// <summary>Verifies a normal User receives 403 on every Mod activity and alert route.</summary>
    [PostgresFact]
    public async Task NormalUserIsForbiddenOnActivityAndAlertRoutes()
    {
        await RegisterVerifiedUserAsync("rbac-user@example.com", "Rbac", Password);
        await using var factory = CreateApiFactory();
        using var client = factory.CreateClient();
        await LoginApiClientAsync(client, "rbac-user@example.com", Password);

        using var activity = await client.GetAsync("/api/v1/mod/activity");
        using var alerts = await client.GetAsync("/api/v1/mod/alerts");
        using var resolve = await client.PutAsJsonAsync(
            $"/api/v1/mod/alerts/{Guid.NewGuid()}/resolution", new { decision = "dismiss", reason = "x" });
        Assert.Equal(HttpStatusCode.Forbidden, activity.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, alerts.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, resolve.StatusCode);
    }

    /// <summary>Verifies a Mod receives 403 on every user notification route.</summary>
    [PostgresFact]
    public async Task ModeratorIsForbiddenOnNotificationRoutes()
    {
        const string modEmail = "mod-notifications@pumo.vn";
        await using (var scope = services.CreateAsyncScope())
        {
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            await moderation.EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
        }

        await using var factory = CreateApiFactory();
        using var mod = factory.CreateClient();
        var login = await SendJsonAsync(mod, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        mod.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        using var list = await mod.GetAsync("/api/v1/notifications");
        using var read = await mod.PutAsJsonAsync("/api/v1/notifications/read", new { notificationId = (Guid?)null });
        using var preferences = await mod.GetAsync("/api/v1/notifications/preferences");
        using var update = await mod.PutAsJsonAsync("/api/v1/notifications/preferences/due", new { emailEnabled = true });
        using var deliveries = await mod.GetAsync("/api/v1/notifications/email-deliveries");
        Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, read.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, preferences.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, update.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, deliveries.StatusCode);
    }

    /// <summary>Verifies payloads carry no financial fields and dismiss requires a reason.</summary>
    [PostgresFact]
    public async Task PayloadsAreFinanceFreeAndDismissRequiresReason()
    {
        const string modEmail = "mod-http@pumo.vn";
        var userId = await RegisterVerifiedUserAsync("alert-http@example.com", "Alert", Password);
        await using (var scope = services.CreateAsyncScope())
        {
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            await moderation.EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
        }

        await using var factory = CreateApiFactory();
        using var user = factory.CreateClient();
        for (var i = 0; i < 5; i++)
        {
            using var _ = await user.PostAsJsonAsync("/api/v1/identity/login",
                new { email = "alert-http@example.com", password = "sai-mat-khau" });
        }

        using var mod = factory.CreateClient();
        var login = await SendJsonAsync(mod, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        mod.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        // Moderator profile update must never appear in user_activities
        using var modProfile = await mod.PutAsJsonAsync("/api/v1/identity/profile", new { name = "Moderator Updated" });
        Assert.Equal(HttpStatusCode.OK, modProfile.StatusCode);

        var activity = await mod.GetFromJsonAsync<JsonElement>("/api/v1/mod/activity");
        var alerts = await mod.GetFromJsonAsync<JsonElement>("/api/v1/mod/alerts");
        Assert.NotEmpty(activity.EnumerateArray());
        Assert.NotEmpty(alerts.EnumerateArray());
        Assert.All(activity.EnumerateArray(), row =>
        {
            Assert.Equal(userId, row.GetProperty("accountId").GetGuid());
            Assert.False(string.IsNullOrWhiteSpace(row.GetProperty("ipAddress").GetString()));
        });
        foreach (var row in activity.EnumerateArray().Concat(alerts.EnumerateArray()))
        {
            foreach (var property in row.EnumerateObject())
            {
                Assert.DoesNotContain(ForbiddenFragments,
                    f => property.Name.Contains(f, StringComparison.OrdinalIgnoreCase));
            }
        }

        var filtered = await mod.GetFromJsonAsync<JsonElement>($"/api/v1/mod/activity?userId={userId}&eventKind=login-failure");
        Assert.Equal(5, filtered.GetArrayLength());

        var alert = alerts.EnumerateArray().First(a => a.GetProperty("accountId").GetGuid() == userId);
        var path = $"/api/v1/mod/alerts/{alert.GetProperty("id").GetGuid()}/resolution";
        using var noReason = await mod.PutAsJsonAsync(path, new { decision = "dismiss", reason = "" });
        Assert.False(noReason.IsSuccessStatusCode);

        using var ok = await mod.PutAsJsonAsync(path, new { decision = "dismiss", reason = "Kiem thu" });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var resolved = await ok.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("dismissed", resolved.GetProperty("status").GetString());
    }

    /// <summary>Verifies a lock request without the locked field is rejected and never unlocks the account.</summary>
    [PostgresFact]
    public async Task LockRequestWithoutLockedFieldIsRejectedAndKeepsAccountLocked()
    {
        const string modEmail = "mod-lock-field@pumo.vn";
        const string userEmail = "lock-field@example.com";
        var userId = await RegisterVerifiedUserAsync(userEmail, "Lock Field", Password);
        await using (var scope = services.CreateAsyncScope())
        {
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            var seeded = await moderation.EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
            await moderation.SetLockAsync(seeded!.Id, userId, true, "Khóa kiểm thử", default);
        }

        await using var factory = CreateApiFactory();
        using var mod = factory.CreateClient();
        var login = await SendJsonAsync(mod, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        mod.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        using var response = await mod.PutAsJsonAsync($"/api/v1/mod/accounts/{userId}/lock", new { reason = "Khóa vì spam" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        await using var check = services.CreateAsyncScope();
        Assert.Null(await check.ServiceProvider.GetRequiredService<SessionService>()
            .LoginAsync(userEmail, Password, false, default));
    }
}
