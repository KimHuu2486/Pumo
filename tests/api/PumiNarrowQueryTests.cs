// Purpose: Verify the closed query set for grouping, ordering, averaging, refusal and rank mixing.
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pumo.Ledger;
using Pumo.Pumi;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class PumiNarrowQueryTests
{
    private static readonly DateOnly Today = new(2026, 11, 20);
    private readonly Guid _user = Guid.NewGuid();
    private readonly PumiUseCasesTests.InMemoryLedgerFake _ledger = new();
    private readonly PumiFactSheet _sheet = new(["Ăn uống", "Đi lại", "Tiền mặt", "Ngân hàng"]);

    private async Task<PumiToolResult> RunAsync(object arguments)
    {
        var cash = _ledger.AddSourceWallet(_user, "Tiền mặt", 0, "cash");
        var bank = _ledger.AddSourceWallet(_user, "Ngân hàng", 0, "cash");
        var food = _ledger.AddPurposeWallet(_user, "Ăn uống", true);
        var travel = _ledger.AddPurposeWallet(_user, "Đi lại", true);
        void Add(Guid owner, Guid wallet, Guid? purpose, long amount, int day, int hour = 5, bool expense = true) =>
            _ledger.SeedEntry(owner, wallet, purpose, null, amount, expense, new(2026, 11, day, hour, 0, 0, TimeSpan.Zero), null);
        Add(_user, cash, food, 100, 2);
        Add(_user, cash, food, 50, 3);
        // 18:00 UTC is already the next day in Vietnam.
        Add(_user, bank, travel, 200, 3, 18);
        Add(_user, cash, food, 60, 10);
        Add(_user, bank, null, 900, 5, expense: false);
        Add(Guid.NewGuid(), cash, food, 9_999, 4);

        var scope = new PumiToolScope(_user, Today, [.. await _ledger.ListSourceWalletsAsync(_user)], [.. await _ledger.ListPurposeWalletsAsync(_user)], []);
        return await new PumiToolbox(
                scope, _ledger, new PumiUseCasesTests.InMemoryPlanningFake(), new FakeTimeProvider(new(2026, 11, 20, 5, 0, 0, TimeSpan.Zero)), _sheet)
            .RunAsync("query_transactions", JsonSerializer.SerializeToElement(arguments), default);
    }

    private static string Join(PumiToolResult result) => string.Join("; ", result.Facts.Skip(2).Select(f => $"{f.Label}={f.Value}"));

    [Theory]
    [InlineData("total", "day", null, "Hạng 1, ngày=04/11/2026; Hạng 1, tổng chi=200 ₫; Hạng 2, ngày=02/11/2026; Hạng 2, tổng chi=100 ₫; Hạng 3, ngày=10/11/2026; Hạng 3, tổng chi=60 ₫; Hạng 4, ngày=03/11/2026; Hạng 4, tổng chi=50 ₫")]
    [InlineData("total", "week", "lowest", "Hạng 1, tuần=09/11/2026–15/11/2026; Hạng 1, tổng chi=60 ₫; Hạng 2, tuần=02/11/2026–08/11/2026; Hạng 2, tổng chi=350 ₫")]
    [InlineData("count", "weekday", null, "Hạng 1, thứ=Thứ Ba; Hạng 1, số lần chi=2 lần; Hạng 2, thứ=Thứ Hai; Hạng 2, số lần chi=1 lần; Hạng 3, thứ=Thứ Tư; Hạng 3, số lần chi=1 lần")]
    [InlineData("total", "source_wallet", null, "Tiền mặt, tổng chi=210 ₫; Ngân hàng, tổng chi=200 ₫")]
    [InlineData("largest", "purpose", null, "Đi lại, khoản chi lớn nhất=200 ₫; Ăn uống, khoản chi lớn nhất=100 ₫")]
    [InlineData("average_per_day", "none", null, "chi trung bình mỗi ngày=20 ₫")]
    [InlineData("total", "month", null, "Hạng 1, tháng=11/2026; Hạng 1, tổng chi=410 ₫")]
    public async Task Query_GroupsOwnedEntriesByVietnamDay(string metric, string group, string? order, string expected)
    {
        var result = await RunAsync(new { metric, group_by = group, order, from = "2026-11-01", to = "2026-11-20" });
        Assert.Equal((PumiToolResult.Ok, expected), (result.Outcome, Join(result)));
        Assert.Equal(410, result.Response!.Answer!.TotalExpenseVnd);
    }

    [Fact]
    public async Task Query_FiltersByWalletAndDirection()
    {
        var income = await RunAsync(new { metric = "total", group_by = "none", direction = "income", source_wallet = "Ngân hàng", from = "2026-11-01", to = "2026-11-20" });
        Assert.Equal("tổng thu=900 ₫", Join(income));
        Assert.EndsWith("(01/11/2026–20/11/2026), tổng thu: 900 ₫.", income.Fallback);
    }

    [Theory]
    [InlineData("sum(amount)", "none")]
    [InlineData("total", "note")]
    public async Task Query_RefusesAnythingOutsideTheFixedCodes(string metric, string group) =>
        Assert.Equal("invalid_arguments", (await RunAsync(new { metric, group_by = group, from = "2026-11-01", to = "2026-11-20" })).Outcome);

    [Fact]
    public async Task Answer_CannotPairAnAmountWithTheDateOfAnotherRank()
    {
        await RunAsync(new { metric = "total", group_by = "day", from = "2026-11-01", to = "2026-11-20" });
        Assert.Null(_sheet.Render("Bạn chi nhiều nhất {{hang_2_tong_chi}} vào {{hang_1_ngay}}.", out var problem));
        Assert.Equal("meaning", problem!.Code);
        Assert.Equal("Bạn chi nhiều nhất 200 ₫ vào 04/11/2026.",
            _sheet.Render("Bạn chi nhiều nhất {{hang_1_tong_chi}} vào {{hang_1_ngay}}.", out _));
    }
}
