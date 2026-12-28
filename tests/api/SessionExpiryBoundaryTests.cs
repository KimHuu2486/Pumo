// Purpose: Verify session and OTP expiry boundaries over HTTP using a fake clock (NFR-01, TC-001, TC-014, TC-028).
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Pumo.Identity;
using Xunit;

namespace Pumo.Api.Tests;

/// <summary>Boundary tests for session lifetime (Mod 24h, User 30d) and OTP lifetime/window over HTTP.</summary>
public sealed class SessionExpiryBoundaryTests : LedgerPlanningApiWorkflowTests
{
    private const string Password = "PumoTest!2026";
    private static readonly DateTimeOffset Start = DateTimeOffset.Parse("2027-01-04T00:00:00Z");

    private sealed class CapturingOtpEmailSender : IOtpEmailSender
    {
        public bool IsConfigured => true;
        public string LastCode { get; private set; } = "";

        /// <inheritdoc />
        public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
            Task.CompletedTask;

        public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default)
        {
            LastCode = issued.Code;
            return Task.CompletedTask;
        }
    }

    private WebApplicationFactory<Program> CreateClockFactory(FakeTimeProvider clock, IOtpEmailSender? otpSender = null) =>
        CreateApiFactory(builder => builder.ConfigureTestServices(s =>
        {
            s.Replace(ServiceDescriptor.Singleton<TimeProvider>(clock));
            if (otpSender is not null)
            {
                s.Replace(ServiceDescriptor.Singleton<IOtpEmailSender>(otpSender));
            }

            s.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, o =>
            {
                Assert.Equal(TimeSpan.Zero, o.TokenValidationParameters.ClockSkew);
                o.TokenValidationParameters.LifetimeValidator = (_, expires, _, p) =>
                    expires > clock.GetUtcNow().UtcDateTime - p.ClockSkew;
            });
        }));

    /// <summary>Verifies a User session works at +29d23h59m and is rejected at +30d.</summary>
    [PostgresFact]
    public async Task UserSession_ExpiresExactlyAfterThirtyDays()
    {
        await RegisterVerifiedUserAsync("expiry-user@example.com", "Exp", Password);
        var clock = new FakeTimeProvider(Start);
        await using var factory = CreateClockFactory(clock);
        using var http = factory.CreateClient();
        await LoginApiClientAsync(http, "expiry-user@example.com", Password);

        clock.Advance(TimeSpan.FromDays(30) - TimeSpan.FromMinutes(1));
        using var before = await http.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        clock.Advance(TimeSpan.FromMinutes(1));
        using var after = await http.GetAsync("/api/v1/identity/sessions");
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    /// <summary>Verifies a Mod session works at +23h59m59s and is rejected at +24h.</summary>
    [PostgresFact]
    public async Task ModSession_ExpiresExactlyAfterTwentyFourHours()
    {
        const string modEmail = "expiry-mod@pumo.vn";
        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<ModerationService>()
                .EnsureBootstrapModeratorAsync(modEmail, Password, "Moderator", default);
        }

        var clock = new FakeTimeProvider(Start);
        await using var factory = CreateClockFactory(clock);
        using var http = factory.CreateClient();
        var login = await SendJsonAsync(http, HttpMethod.Post, "/api/v1/identity/login",
            new { email = modEmail, password = Password, moderator = true });
        http.DefaultRequestHeaders.Authorization = new("Bearer", login.GetProperty("accessToken").GetString());

        clock.Advance(TimeSpan.FromHours(24) - TimeSpan.FromSeconds(1));
        using var before = await http.GetAsync("/api/v1/mod/alerts");
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        clock.Advance(TimeSpan.FromSeconds(1));
        using var after = await http.GetAsync("/api/v1/mod/alerts");
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    /// <summary>Verifies an OTP requested over HTTP is accepted at +4m59s and rejected at +5m00s.</summary>
    [PostgresFact]
    public async Task Otp_ExpiresExactlyAfterFiveMinutes()
    {
        var clock = new FakeTimeProvider(Start);
        var otp = new CapturingOtpEmailSender();
        await using var factory = CreateClockFactory(clock, otp);
        using var http = factory.CreateClient();
        foreach (var (email, offset, expected) in new[]
                 {
                     ("otp-ok@example.com", TimeSpan.FromSeconds(299), HttpStatusCode.OK),
                     ("otp-late@example.com", TimeSpan.FromSeconds(300), HttpStatusCode.UnprocessableEntity)
                 })
        {
            using var request = await http.PostAsJsonAsync("/api/v1/identity/registration/request",
                new { email, name = "Otp", password = Password });
            Assert.Equal(HttpStatusCode.NoContent, request.StatusCode);

            clock.Advance(offset);
            using var confirm = await http.PostAsJsonAsync("/api/v1/identity/registration/confirm",
                new { email, code = otp.LastCode });
            Assert.Equal(expected, confirm.StatusCode);
            if (expected == HttpStatusCode.UnprocessableEntity)
            {
                var problem = await confirm.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("Mã xác thực sai hoặc hết hạn.", problem.GetProperty("detail").GetString());
            }
        }
    }

    /// <summary>Verifies the 15-minute sliding window over HTTP allows one registration, blocks repeats, and frees a slot when the oldest leaves the window.</summary>
    [PostgresFact]
    public async Task OtpRequests_SlidingFifteenMinuteWindow_AllowsOneThenFreesSlot()
    {
        const string email = "otp-window@example.com";
        var clock = new FakeTimeProvider(Start);
        var otp = new CapturingOtpEmailSender();
        await using var factory = CreateClockFactory(clock, otp);
        using var http = factory.CreateClient();

        // Sends one registration OTP HTTP request and validates either 204 NoContent or 422 rate-limit ProblemDetails.
        async Task AssertOtpRequestAsync(HttpStatusCode expected)
        {
            using var response = await http.PostAsJsonAsync("/api/v1/identity/registration/request",
                new { email, name = "Window", password = Password });
            Assert.Equal(expected, response.StatusCode);
            if (expected == HttpStatusCode.UnprocessableEntity)
            {
                var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.", problem.GetProperty("detail").GetString());
            }
        }

        await AssertOtpRequestAsync(HttpStatusCode.NoContent);
        clock.Advance(TimeSpan.FromMinutes(1));
        await AssertOtpRequestAsync(HttpStatusCode.UnprocessableEntity);
        clock.Advance(TimeSpan.FromMinutes(1));
        await AssertOtpRequestAsync(HttpStatusCode.UnprocessableEntity);
        clock.Advance(TimeSpan.FromMinutes(1));
        await AssertOtpRequestAsync(HttpStatusCode.UnprocessableEntity);

        // Oldest challenge was created at T+0; at T+14m59s it is still inside the window, at T+15m01s it has left.
        clock.Advance(TimeSpan.FromMinutes(11) + TimeSpan.FromSeconds(59));
        await AssertOtpRequestAsync(HttpStatusCode.UnprocessableEntity);
        clock.Advance(TimeSpan.FromSeconds(2));
        await AssertOtpRequestAsync(HttpStatusCode.NoContent);
    }
}
