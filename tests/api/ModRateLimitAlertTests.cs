// Purpose: Verify repeated HTTP 429 rejections of an authenticated User aggregate into one pending Mod alert (FR-1-13).
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>HTTP test for the rate-limit-exceeded anomaly alert.</summary>
public sealed class ModRateLimitAlertTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";

    /// <summary>Verifies at least three 429 rejections create a single pending rate-limit-exceeded alert.</summary>
    [PostgresFact]
    public async Task RepeatedRateLimitRejectionsCreateSinglePendingAlert()
    {
        const string modEmail = "mod-429@pumo.vn";
        var userId = await RegisterVerifiedUserAsync("limit-user@example.com", "Limit", Password);
        await using (var scope = services.CreateAsyncScope())
        {
            var moderation = scope.ServiceProvider.GetRequiredService<ModerationService>();
            await moderation.EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
        }

        await using var factory = CreateApiFactory(b =>
            b.UseSetting("Security:AuthenticatedApiRateLimitPerMinute", "1"));
        using var user = factory.CreateClient();
        await LoginApiClientAsync(user, "limit-user@example.com", Password);

        var rejected = 0;
        for (var i = 0; i < 6; i++)
        {
            using var response = await user.GetAsync("/api/v1/ledger/source-wallets");
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                rejected++;
            }
        }

        Assert.True(rejected >= 3, $"Expected at least 3 rejections, got {rejected}.");

        using var mod = factory.CreateClient();
        var login = await SendJsonAsync(mod, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        mod.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        var alerts = await mod.GetFromJsonAsync<JsonElement>("/api/v1/mod/alerts");
        var mine = alerts.EnumerateArray()
            .Where(a => a.GetProperty("accountId").GetGuid() == userId
                && a.GetProperty("kind").GetString() == "rate-limit-exceeded")
            .ToList();
        var alert = Assert.Single(mine);
        Assert.Equal("pending", alert.GetProperty("status").GetString());
        Assert.True(alert.GetProperty("count").GetInt32() >= 3);
    }
}
