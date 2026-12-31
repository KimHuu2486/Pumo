// Purpose: Unit regression tests covering audit bug fixes across Identity, Ledger, Recurring, Pumi and Bots.
using System.Net;
using System.Text;
using System.Text.Json;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Pumi;
using Pumo.Recurring;
using Xunit;

namespace Pumo.Api.Tests;

public sealed class AuditBugfixTests
{
    [Fact]
    public void SyntheticEmails_ForAccount_AreUniquePerAccount()
    {
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        Assert.NotEqual(ZaloSyntheticEmail.ForAccount(a), ZaloSyntheticEmail.ForAccount(b));
        Assert.True(ZaloSyntheticEmail.IsSynthetic(ZaloSyntheticEmail.ForAccount(a)));
        Assert.NotEqual(TelegramSyntheticEmail.ForAccount(a), TelegramSyntheticEmail.ForAccount(b));
        Assert.True(TelegramSyntheticEmail.IsSynthetic(TelegramSyntheticEmail.ForAccount(a)));
    }

    [Fact]
    public async Task ZaloAuthClient_MalformedHtmlResponse_ThrowsExternalAuthUnavailable()
    {
        using var http = new HttpClient(new StubHandler(_ =>
            new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("<html>maintenance</html>", Encoding.UTF8, "text/html")
            }));
        var client = new ZaloHttpAuthClient(http, new ZaloOAuthOptions
        {
            AppId = "123",
            AppSecret = "secret",
            OAuthBaseUrl = "https://oauth.example.test",
            GraphBaseUrl = "https://graph.example.test"
        });
        await Assert.ThrowsAsync<ExternalAuthUnavailableException>(() =>
            client.ExchangeCodeAsync("code", "verifier"));
    }

    [Fact]
    public void SourceWallet_ConfirmDeltaBalance_RejectsOlderTimestamp()
    {
        var now = new DateTimeOffset(2026, 12, 31, 10, 0, 0, TimeSpan.Zero);
        var wallet = new SourceWallet { Id = Guid.NewGuid(), UserId = Guid.NewGuid(), Name = "MB", NormalizedName = "mb" };
        wallet.Link("sepay", new LinkedAccount("acc-1", "MB", 0, now, HasAuthoritativeBalance: false), "bank", now.AddHours(-2), 500_000);
        wallet.ConfirmDeltaBalance(600_000, now);

        Assert.Throws<LedgerRuleException>(() => wallet.ConfirmDeltaBalance(1_000_000, now.AddSeconds(-5)));
        Assert.Equal(600_000, wallet.BalanceVnd);
    }

    [Fact]
    public void SePayJsonParsing_ReadString_StripsNulBytes()
    {
        using var doc = JsonDocument.Parse("{\"content\":\"ck\\u0000an\\u0000lau\"}");
        Assert.Equal("ckanlau", SePayJsonParsing.ReadString(doc.RootElement, "content"));
    }

    [Fact]
    public void Schedule_MatchesDueDate_RejectsOffGridDates()
    {
        var weekly = new Schedule(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new ScheduleDetails("Gym", 200_000, true, "weekly", new DateOnly(2026, 5, 8), null, null, 1, null));
        Assert.True(weekly.MatchesDueDate(new DateOnly(2026, 5, 8)));
        Assert.True(weekly.MatchesDueDate(new DateOnly(2026, 5, 22)));
        Assert.False(weekly.MatchesDueDate(new DateOnly(2026, 5, 4)));
        Assert.False(weekly.MatchesDueDate(new DateOnly(2026, 5, 11)));

        var bimonthly = new Schedule(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new ScheduleDetails("Net", 300_000, true, "monthly", new DateOnly(2026, 6, 10), null, null, 2, null));
        Assert.True(bimonthly.MatchesDueDate(new DateOnly(2026, 8, 10)));
        Assert.False(bimonthly.MatchesDueDate(new DateOnly(2026, 7, 10)));
    }

    [Theory]
    [InlineData("/chia 2 trà sữa 100k @An @Bình", 100_000, 3)]
    [InlineData("/chia 2 món 150k 3 người", 150_000, 3)]
    [InlineData("/chia ăn lẩu 1.200k 4 người", 1_200_000, 4)]
    [InlineData("/chia ăn lẩu 30/12 680k 4 người", 680_000, 4)]
    [InlineData("/chia 30/12/2026 ăn lẩu 680000 4 người", 680_000, 4)]
    public void TelegramGroupExpenseParser_HandlesVietnamesePhrasesAndDates(string text, long expectedAmount, int expectedCount)
    {
        Assert.True(TelegramGroupExpenseParser.TryParseSplit(text, "PumiBot", "Thuc", out var parsed, out var err, "thuc_dev"), err);
        Assert.NotNull(parsed);
        Assert.Equal(expectedAmount, parsed.TotalAmountVnd);
        Assert.Equal(expectedCount, parsed.ParticipantCount);
    }

    [Fact]
    public void TelegramGroupExpenseParser_ExcludesPayerUsernameInMentionsAndCommaList()
    {
        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia lẩu 300k @thuc_dev @an_tran", "PumiBot", "Thuc", out var mentionSplit, out var err1, "thuc_dev"), err1);
        Assert.Equal(2, mentionSplit!.ParticipantCount);
        Assert.Equal(150_000, mentionSplit.PerPersonVnd);

        Assert.True(TelegramGroupExpenseParser.TryParseSplit(
            "/chia lẩu 300k Thuc, An", "PumiBot", "Thuc", out var commaSplit, out var err2, "thuc_dev"), err2);
        Assert.Equal(2, commaSplit!.ParticipantCount);
        Assert.Equal(150_000, commaSplit.PerPersonVnd);
    }

    [Fact]
    public void TransactionTextParser_HandlesCrossMonthYearAndNegativeAmounts()
    {
        var range = TransactionTextParser.ParseDateScope("tổng chi 01/11 - 15/11", new DateOnly(2026, 12, 31));
        Assert.Equal(DateScopeKind.Valid, range.Kind);
        Assert.Equal(new DateOnly(2026, 11, 1), range.From);
        Assert.Equal(new DateOnly(2026, 11, 15), range.To);

        var month = TransactionTextParser.ParseDateScope("tổng chi tháng 3 năm 2025", new DateOnly(2026, 6, 15));
        Assert.Equal(DateScopeKind.Valid, month.Kind);
        Assert.Equal(new DateOnly(2025, 3, 1), month.From);
        Assert.Equal(new DateOnly(2025, 3, 31), month.To);

        Assert.Null(TransactionTextParser.Parse("-50k").Amount);
    }

    [Fact]
    public void PumiNarrowQuery_AveragePerDay_DividesByBucketDays()
    {
        var query = new PumiNarrowQuery("average_per_day", "month", Expense: true, Lowest: false);
        var rows = query.Run(
            [new DailySpending(new DateOnly(2026, 1, 10), Guid.NewGuid(), null, null, true, 3_100_000, 3_100_000, 1)],
            new DateOnly(2026, 1, 1),
            new DateOnly(2026, 3, 31),
            _ => "",
            _ => "");
        Assert.Single(rows);
        Assert.Equal(100_000, rows[0].Value);
    }

    [Fact]
    public async Task ZaloBotHttpClient_OkFalseBody_ThrowsWithMappedStatus()
    {
        using var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var serverTask = Task.Run(async () =>
        {
            using var tcp = await listener.AcceptTcpClientAsync();
            using var stream = tcp.GetStream();
            var buffer = new byte[4096];
            _ = await stream.ReadAsync(buffer);
            const string body = "{\"ok\":false,\"error_code\":429,\"description\":\"rate limit\"}";
            var response = $"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n{body}";
            await stream.WriteAsync(Encoding.UTF8.GetBytes(response));
        });

        using var client = new ZaloBotHttpClient(new ZaloBotOptions
        {
            Token = "123:abc",
            WebhookSecret = "secret-token-1234",
            ApiBaseUrl = $"http://127.0.0.1:{port}"
        });
        var ex = await Assert.ThrowsAsync<HttpRequestException>(() => client.SendMessageAsync("chat-1", "hi"));
        await serverTask;
        Assert.Equal(HttpStatusCode.TooManyRequests, ex.StatusCode);
    }

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }
}
