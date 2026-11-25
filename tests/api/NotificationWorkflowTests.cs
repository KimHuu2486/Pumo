// Purpose: Verify PostgreSQL transactional deduplication, email lease concurrency and HTTP API persistence for Notifications.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Identity;
using Pumo.Notifications;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>PostgreSQL integration tests for the Notifications bounded context.</summary>
public sealed class NotificationWorkflowTests : PostgresWorkflowTests
{
    /// <summary>Verifies concurrent notification publication deduplicates into one inbox item and one delivery.</summary>
    [PostgresFact]
    public async Task ConcurrentPublicationDeduplicatesAndReadStateIsOwned()
    {
        var owner = Guid.NewGuid();
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<NotificationService>().SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
        }

        await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => PublishAsync(Request(owner))));
        await using var read = services.CreateAsyncScope();
        var service = read.ServiceProvider.GetRequiredService<NotificationService>();
        var notice = Assert.Single(await service.ListAsync(owner, 20, 0, default));
        Assert.Single(await service.DeliveriesAsync(owner, default));
        Assert.Equal(0, await service.MarkReadAsync(Guid.NewGuid(), notice.Id, default));
        Assert.Equal(1, await service.MarkReadAsync(owner, notice.Id, default));
        Assert.Equal(0, await service.MarkReadAsync(owner, notice.Id, default));
    }

    /// <summary>Verifies two concurrent email delivery processors claim and send a due delivery only once.</summary>
    [PostgresFact]
    public async Task TwoWorkersClaimOneEmailOnlyOnce()
    {
        var owner = Guid.NewGuid();
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<NotificationService>().SetPreferenceAsync(owner, NotificationKinds.Due, true, default);
        }

        await PublishAsync(Request(owner));
        async Task Process()
        {
            await using var scope = services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<EmailDeliveryProcessor>().ProcessNextAsync(default);
        }
        await Task.WhenAll(Process(), Process());
        Assert.Single(sender.Sent);
    }

    /// <summary>Verifies authenticated Notifications HTTP endpoints persist preferences, read state and queued deliveries.</summary>
    [PostgresFact]
    public async Task AuthenticatedApiPersistsPreferencesAndReadState()
    {
        Guid owner;
        await using (var scope = services.CreateAsyncScope())
        {
            var verification = scope.ServiceProvider.GetRequiredService<VerificationService>();
            var code = await verification.RequestCodeAsync("api@example.com", "API user", "PumoTest!2026", false, default);
            owner = (await verification.ConfirmCodeAsync(code!.Email, code.Code, null, false, default)).Id;
        }
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("ConnectionStrings:Pumo", testConnection);
            builder.UseSetting("Identity:SigningKey", new string('z', 32));
            builder.UseSetting("HOST", "127.0.0.1");
            builder.UseSetting("PORT", "3001");
            builder.UseSetting("Logging:LogLevel:Default", "Warning");
        });
        using var client = factory.CreateClient();
        var login = await client.PostAsJsonAsync("/api/v1/identity/login", new
        {
            email = "api@example.com",
            password = "PumoTest!2026"
        });
        login.EnsureSuccessStatusCode();
        var session = await login.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("accessToken").GetString());
        var preference = await client.PutAsJsonAsync("/api/v1/notifications/preferences/due", new
        {
            emailEnabled = true
        });
        Assert.Equal(HttpStatusCode.NoContent, preference.StatusCode);
        var preferences = await client.GetFromJsonAsync<NotificationPreferenceSummary[]>("/api/v1/notifications/preferences");
        Assert.True(Assert.Single(preferences!, x => x.Kind == NotificationKinds.Due).EmailEnabled);
        await PublishAsync(Request(owner));
        var notifications = await client.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications");
        var notice = Assert.Single(notifications!);
        var read = await client.PutAsJsonAsync("/api/v1/notifications/read", new
        {
            notificationId = notice.Id
        });
        Assert.Equal(HttpStatusCode.NoContent, read.StatusCode);
        Assert.NotNull(Assert.Single((await client.GetFromJsonAsync<NotificationSummary[]>("/api/v1/notifications"))!).ReadAt);
        var deliveries = await client.GetFromJsonAsync<EmailDeliverySummary[]>("/api/v1/notifications/email-deliveries");
        Assert.Equal("pending", Assert.Single(deliveries!).Status);
    }
}
