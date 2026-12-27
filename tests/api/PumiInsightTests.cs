// Purpose: Verify read-only, owner-scoped Pumi warnings through the authenticated HTTP endpoints.
using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Pumo.BuildingBlocks;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiInsightTests
{
    private const string Path = "/api/v1/pumi/insights";
    private const string Usage = "/api/v1/pumi/usage/today";
    private readonly Guid _owner = Guid.NewGuid();
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 19, 17, 30, 0, TimeSpan.Zero));
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiUseCasesTests.InMemoryPlanningFake _planning = new();

    /// <summary>Fail immediately if either query facade is used with the feature disabled.</summary>
    public class RejectQueries : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) =>
            throw new InvalidOperationException($"Unexpected query: {targetMethod?.Name}");
    }

    /// <summary>Run the production routes and registration with in-memory stores and test claims.</summary>
    private async Task<WebApplication> StartAsync(bool enabled = true)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddPumiModule(features: new PumiFeatureOptions { Forecast = enabled });
        builder.Services.AddSingleton<TimeProvider>(_clock);
        builder.Services.AddSingleton<IUnitOfWork>(_ => new InMemoryUnitOfWork());
        builder.Services.AddSingleton<IDraftStore>(new PumiUseCasesTests.InMemoryDraftStore());
        builder.Services.AddSingleton<ILedgerQueryFacade>(enabled ? _ledger : DispatchProxy.Create<ILedgerQueryFacade, RejectQueries>());
        builder.Services.AddSingleton<IPlanningQueryFacade>(enabled ? _planning : DispatchProxy.Create<IPlanningQueryFacade, RejectQueries>());
        builder.Services.AddSingleton<ILedgerCommandFacade>(_ledger);
        builder.Services.AddSingleton<IPlanningCommandFacade>(_planning);
        builder.Services.AddAuthentication("Test")
            .AddScheme<TestUserAuthHandlerOptions, TestUserAuthHandler>("Test", o => o.RequireHeader = true);
        builder.Services.AddAuthorization();
        var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapPumiEndpoints();
        await app.StartAsync();
        return app;
    }

    /// <summary>Seed enough recent expenses to forecast even when the wallet has money left.</summary>
    private BudgetLine Wallet(Guid user, string name, long spent, bool active = true)
    {
        var id = _ledger.AddPurposeWallet(user, name, active);
        var cash = _ledger.AddSourceWallet(user, "Tiền mặt", 5_000_000, "cash");
        for (var i = 0; i < 3; i++)
        {
            _ledger.SeedEntry(user, cash, id, null, spent / 3 + (i == 0 ? spent % 3 : 0),
                true, _clock.GetUtcNow().AddDays(-i), null);
        }
        return new(id, 1_000_000, spent, 1_000_000 - spent);
    }

    /// <summary>Open the November budget for a single owner.</summary>
    private void Open(Guid user, params BudgetLine[] lines) =>
        _planning.SetOpenPeriod(user, new PeriodSummary(Guid.NewGuid(), new(2026, 11, 1), new(2026, 12, 1)),
            5_000_000, 0, 0, lines);

    /// <summary>Require a successful response with the expected envelope.</summary>
    private static async Task<IReadOnlyList<PumiInsight>> ReadAsync(HttpClient client, string path = Path)
    {
        using var response = await client.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<PumiInsightsResponse>())!.Items;
    }

    [Fact]
    public async Task Disabled_RequiresAuthenticationAndReturnsEmptyWithoutQueries()
    {
        await using var app = await StartAsync(enabled: false);
        using var client = app.GetTestClient();
        using var anonymous = await client.GetAsync(Path);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        client.DefaultRequestHeaders.Add("X-Test-User", _owner.ToString());
        Assert.Empty(await ReadAsync(client));
    }

    [Fact]
    public async Task NoActiveWalletOrOpenPeriod_SkipsReports()
    {
        await using var app = await StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", _owner.ToString());
        Open(_owner, Wallet(_owner, "Cũ", 1_200_000, active: false));
        Assert.Empty(await ReadAsync(client));
        var other = Guid.NewGuid();
        Wallet(other, "Sách", 1_200_000);
        using var second = app.GetTestClient();
        second.DefaultRequestHeaders.Add("X-Test-User", other.ToString());
        Assert.Empty(await ReadAsync(second));
        Assert.Empty(_ledger.ReportWindows);
    }

    [Fact]
    public async Task Warnings_AreCappedBySeverityThenNameWithoutUsingQuota()
    {
        Open(_owner, Wallet(_owner, "Ăn uống", 800_000), Wallet(_owner, "Cafe", 1_000_000),
            Wallet(_owner, "Du lịch", 1_200_000), Wallet(_owner, "Bếp", 1_100_000));
        await using var app = await StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", _owner.ToString());
        Assert.Equal(0, await client.GetFromJsonAsync<int>(Usage));
        var items = await ReadAsync(client);
        Assert.Equal(["Bếp đã vượt ngân sách 100.000 ₫.", "Du lịch đã vượt ngân sách 200.000 ₫.",
            "Cafe đã dùng hết ngân sách kỳ này."], items.Select(i => i.Message));
        Assert.All(items, i =>
        {
            Assert.Equal(i.Forecast.PurposeId, i.PurposeId);
            Assert.Equal(i.Forecast.Status, i.Status);
        });
        Assert.Equal(2, _ledger.ReportWindows.Count);
        Assert.Equal(0, await client.GetFromJsonAsync<int>(Usage));
    }

    [Fact]
    public async Task OnlyTokenOwnerActiveWarnings_AppearEvenWithAnotherUserInQuery()
    {
        var other = Guid.NewGuid();
        Open(other, Wallet(other, "Riêng tư", 1_400_000));
        var food = Wallet(_owner, "Ăn uống", 800_000);
        Open(_owner, food, Wallet(_owner, "Sách", 100_000), Wallet(_owner, "Cũ", 1_200_000, active: false));
        await using var app = await StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Test-User", _owner.ToString());
        var item = Assert.Single(await ReadAsync(client, $"{Path}?userId={other}"));
        Assert.Equal(food.PurposeId, item.PurposeId);
        Assert.Equal("overspend", item.Status);
        Assert.Equal(new DateOnly(2026, 11, 26), item.Forecast.ExceedOn);
        Assert.EndsWith("Để đủ đến cuối kỳ, nên chi tối đa khoảng 20.000 ₫ mỗi ngày.", item.Message);
    }
}
