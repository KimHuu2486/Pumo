// Purpose: Configure and start the Pumo Modular Monolith HTTP API host (Composition Root).
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;
using FluentValidation;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.BuildingBlocks.Web;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Ledger;
using Pumo.Ledger.Api;
using Pumo.Notifications;
using Pumo.Notifications.Api;
using Pumo.Planning;
using Pumo.Planning.Api;
using Pumo.Pumi;
using Pumo.Pumi.Api;
using Pumo.Recurring;
using Pumo.Recurring.Api;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
ValidatorOptions.Global.LanguageManager.Culture = CultureInfo.GetCultureInfo("vi");
builder.Services.AddOpenApi(options => options.AddBearerDocumentation());

var host = builder.Configuration["HOST"] ?? "127.0.0.1";
var port = builder.Configuration["PORT"] ?? "3001";
var validHost = IPAddress.TryParse(host, out var ip) ||
                string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase);
if (!validHost || !int.TryParse(port, out var portNumber) || portNumber is < 1 or > 65535)
{
    throw new InvalidOperationException("Invalid server configuration");
}

var address = ip?.AddressFamily == AddressFamily.InterNetworkV6
    ? $"[{ip}]"
    : ip?.ToString() ?? "localhost";
builder.WebHost.UseUrls($"http://{address}:{portNumber}");
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

var connectionString = builder.Configuration.GetConnectionString("Pumo");
var identityKey = builder.Configuration["Identity:SigningKey"];
var xePayKey = builder.Configuration["XePay:WebhookKey"];
var xePayBaseUrl = builder.Configuration["XePay:BaseUrl"];
var sePayClientId = builder.Configuration["SePay:ClientId"];
var sePayClientSecret = builder.Configuration["SePay:ClientSecret"];
var sePayOAuthBaseUrl = builder.Configuration["SePay:OAuthBaseUrl"];
var sePayApiBaseUrl = builder.Configuration["SePay:ApiBaseUrl"];
var sePayPublicWebhookBaseUrl =
    !string.IsNullOrWhiteSpace(builder.Configuration["SePay:PublicWebhookBaseUrl"])
        ? builder.Configuration["SePay:PublicWebhookBaseUrl"]
        : builder.Configuration["RENDER_EXTERNAL_URL"];
var sePayAllowedRedirectUris = (builder.Configuration["SePay:AllowedRedirectUris"] ?? "")
    .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
var sePayTokenKey = builder.Configuration["SePay:TokenEncryptionKey"];
var sePayConfigured = !string.IsNullOrWhiteSpace(sePayClientId) && !string.IsNullOrWhiteSpace(sePayClientSecret);
var xePayEnabled = !string.IsNullOrWhiteSpace(xePayKey) && builder.Environment.IsDevelopment();
var isDevelopmentEnv = builder.Environment.IsDevelopment();
if (!isDevelopmentEnv &&
    (string.IsNullOrWhiteSpace(connectionString) || string.IsNullOrWhiteSpace(identityKey)))
{
    throw new InvalidOperationException(
        "ConnectionStrings:Pumo and Identity:SigningKey must be configured outside Development.");
}
var configuredOrigins = (builder.Configuration["Cors:AllowedOrigins"] ?? "")
    .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
string[] devLocalOrigins = isDevelopmentEnv
    ? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]
    : [];
var allowedOrigins = new HashSet<string>(
    [
        "capacitor://localhost",
        "ionic://localhost",
        "http://localhost",
        "https://localhost",
        ..devLocalOrigins,
        ..configuredOrigins
    ],
    StringComparer.OrdinalIgnoreCase);

builder.Services.AddCors(options =>
{
    options.AddPolicy("PumoClients", policy =>
    {
        policy
            .SetIsOriginAllowed(origin =>
            {
                if (allowedOrigins.Contains(origin))
                {
                    return true;
                }

                if (!isDevelopmentEnv || !Uri.TryCreate(origin, UriKind.Absolute, out var uri))
                {
                    return false;
                }

                if (uri.Host is "localhost" or "127.0.0.1")
                {
                    return true;
                }

                if (IPAddress.TryParse(uri.Host, out var hostIp) && hostIp.AddressFamily == AddressFamily.InterNetwork)
                {
                    var bytes = hostIp.GetAddressBytes();
                    return bytes[0] == 10 ||
                           (bytes[0] == 192 && bytes[1] == 168) ||
                           (bytes[0] == 172 && bytes[1] is >= 16 and <= 31);
                }

                return false;
            })
            .AllowAnyHeader()
            .WithExposedHeaders("X-Pumo-Device")
            .WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
            .AllowCredentials();
    });
});

var forwardLimit = builder.Configuration.GetValue<int?>("Security:ForwardLimit") ?? 2;
var replaceDefaultProxies = builder.Configuration.GetValue<bool>("Security:ReplaceDefaultProxyNetworks");
var extraProxyCidrs = (builder.Configuration["Security:KnownProxyNetworks"] ?? "")
    .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
string[] defaultTrustedProxyCidrs =
[
    // Loopback & private container/cloud ingress networks (Render, Azure Container Apps/App Service, Docker)
    "127.0.0.0/8",
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "::1/128",
    "fc00::/7",
    "fe80::/10",
    // Official Cloudflare edge IPv4 & IPv6 ranges for 2-hop Cloudflare -> Render/Azure deployments
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32"
];
string[] effectiveTrustedProxyCidrs = replaceDefaultProxies
    ? extraProxyCidrs
    : [..defaultTrustedProxyCidrs, ..extraProxyCidrs];

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.ForwardLimit = Math.Max(1, forwardLimit);
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
    foreach (var cidr in effectiveTrustedProxyCidrs)
    {
        if (System.Net.IPNetwork.TryParse(cidr, out var network))
        {
            options.KnownIPNetworks.Add(network);
        }
        else if (IPAddress.TryParse(cidr, out var proxyIp))
        {
            options.KnownProxies.Add(proxyIp);
        }
    }
});

var authRateLimit = builder.Configuration.GetValue<int?>("Security:AuthRateLimitPerMinute")
    ?? (isDevelopmentEnv ? 1000 : 10);
var pumiRateLimit = builder.Configuration.GetValue<int?>("Security:PumiRateLimitPerMinute")
    ?? (isDevelopmentEnv ? 200 : 12);
var trackedAuthBuckets = new System.Collections.Concurrent.ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
var trackedPumiBuckets = new System.Collections.Concurrent.ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
var authBucketWindow = Environment.TickCount64 / 60_000;
var pumiBucketWindow = authBucketWindow;
const int maxTrackedAuthBuckets = 10_000;

static string ResolveClientIpPartitionKey(HttpContext context)
{
    var remoteIp = context.Connection.RemoteIpAddress;
    if (remoteIp is { IsIPv4MappedToIPv6: true })
    {
        remoteIp = remoteIp.MapToIPv4();
    }

    if (remoteIp is null)
    {
        return "unknown";
    }

    if (remoteIp.AddressFamily == AddressFamily.InterNetworkV6)
    {
        var bytes = remoteIp.GetAddressBytes();
        return $"v6:{Convert.ToHexString(bytes.AsSpan(0, 8))}";
    }

    return remoteIp.ToString();
}

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, ct) =>
    {
        context.HttpContext.Response.ContentType = "application/problem+json; charset=utf-8";
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            title = "Quá nhiều yêu cầu",
            status = StatusCodes.Status429TooManyRequests,
            detail = "Bạn thao tác quá nhanh. Vui lòng thử lại sau 1 phút."
        }, ct);
    };
    options.AddPolicy("auth", context =>
    {
        var nowWindow = Environment.TickCount64 / 60_000;
        if (Interlocked.Exchange(ref authBucketWindow, nowWindow) != nowWindow)
        {
            trackedAuthBuckets.Clear();
        }

        var partitionKey = ResolveClientIpPartitionKey(context);

        if (!trackedAuthBuckets.ContainsKey(partitionKey) && trackedAuthBuckets.Count >= maxTrackedAuthBuckets)
        {
            partitionKey = "overflow";
        }
        else
        {
            trackedAuthBuckets.TryAdd(partitionKey, 0);
        }

        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, authRateLimit),
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
            AutoReplenishment = true
        });
    });
    options.AddPolicy("pumi-ai", context =>
    {
        var nowWindow = Environment.TickCount64 / 60_000;
        if (Interlocked.Exchange(ref pumiBucketWindow, nowWindow) != nowWindow)
        {
            trackedPumiBuckets.Clear();
        }

        var userSubject = context.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrWhiteSpace(userSubject)
            ? $"sub:{userSubject}"
            : $"ip:{ResolveClientIpPartitionKey(context)}";

        if (!trackedPumiBuckets.ContainsKey(partitionKey) && trackedPumiBuckets.Count >= maxTrackedAuthBuckets)
        {
            partitionKey = "pumi-overflow";
        }
        else
        {
            trackedPumiBuckets.TryAdd(partitionKey, 0);
        }

        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, pumiRateLimit),
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
            AutoReplenishment = true
        });
    });
});

if (!string.IsNullOrWhiteSpace(xePayKey))
{
    builder.Services.AddXePayGateway(xePayBaseUrl);
}

if (sePayConfigured)
{
    var trimmedSecret = sePayClientSecret!.Trim();
    var trimmedTokenKey = sePayTokenKey?.Trim();
    if (!builder.Environment.IsDevelopment() &&
        (string.IsNullOrWhiteSpace(trimmedTokenKey) || string.Equals(trimmedTokenKey, trimmedSecret, StringComparison.Ordinal)))
    {
        throw new InvalidOperationException(
            "SePay:TokenEncryptionKey must be configured separately from SePay:ClientSecret outside Development.");
    }

    var sePayOptions = new SePayOAuthOptions(
        ClientId: sePayClientId!.Trim(),
        ClientSecret: trimmedSecret,
        OAuthBaseUrl: string.IsNullOrWhiteSpace(sePayOAuthBaseUrl) ? "https://my.sepay.vn/" : sePayOAuthBaseUrl.Trim(),
        ApiBaseUrl: string.IsNullOrWhiteSpace(sePayApiBaseUrl) ? "https://my.sepay.vn/api/v1/" : sePayApiBaseUrl.Trim());
    builder.Services.AddSePayOAuth(
        sePayOptions,
        string.IsNullOrWhiteSpace(trimmedTokenKey) ? trimmedSecret : trimmedTokenKey);
}

if (!string.IsNullOrWhiteSpace(connectionString))
{
    builder.Services.AddModulePostgres(connectionString);
    builder.Services.AddSingleton(TimeProvider.System);
    builder.Services.AddNotificationsModule(builder.Configuration);
    builder.Services.AddLedgerModule();
    builder.Services.AddRecurringModule();
    builder.Services.AddPlanningModule();
    builder.Services.AddPumiModule(builder.Configuration["Pumi:GeminiKey"], builder.Configuration["Pumi:GeminiModel"]);
    builder.Services.AddIdentityModule();

    if (!string.IsNullOrWhiteSpace(identityKey))
    {
        builder.Services.AddPumoAuthentication(identityKey);
    }
}

var app = builder.Build();

if (!string.IsNullOrWhiteSpace(connectionString) && app.Configuration.GetValue<bool>("Database:MigrateOnStartup"))
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<IdentityDbContext>().Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<LedgerDbContext>().Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<PlanningDbContext>().Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<NotificationsDbContext>().Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<RecurringDbContext>().Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<PumiDbContext>().Database.MigrateAsync();
}

var bootstrapModEmail = app.Configuration["Mod:BootstrapEmail"];
var bootstrapModPassword = app.Configuration["Mod:BootstrapPassword"];
if (!string.IsNullOrWhiteSpace(connectionString) &&
    !string.IsNullOrWhiteSpace(bootstrapModEmail) &&
    !string.IsNullOrWhiteSpace(bootstrapModPassword))
{
    await using var seedScope = app.Services.CreateAsyncScope();
    var bootstrapModName = app.Configuration["Mod:BootstrapName"] ?? "Quản trị viên Pumo";
    await seedScope.ServiceProvider
        .GetRequiredService<ModerationService>()
        .EnsureBootstrapModeratorAsync(bootstrapModEmail, bootstrapModPassword, bootstrapModName);
}

app.Use((context, next) =>
{
    // In-memory TestServer pipes omit RemoteIpAddress; treat them as local loopback proxy.
    context.Connection.RemoteIpAddress ??= IPAddress.Loopback;
    return next();
});
app.UseForwardedHeaders();
app.Use(async (context, next) =>
{
    context.Response.OnStarting(() =>
    {
        var headers = context.Response.Headers;
        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
        if (!app.Environment.IsDevelopment() && context.Request.IsHttps)
        {
            headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
        }

        return Task.CompletedTask;
    });
    await next();
});
app.UsePumoExceptionHandling();
app.UseCors("PumoClients");
app.UseRateLimiter();

if (!string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(identityKey))
{
    app.UseAuthentication();
    app.UseAuthorization();
    var emailSender = app.Services.GetRequiredService<IEmailSender>();
    app.MapLocalIdentityEndpoints(
        () => emailSender.IsConfigured,
        async (issued, reset, ct) =>
        {
            var purpose = reset ? "đặt lại mật khẩu" : "đăng ký tài khoản";
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            try
            {
                await emailSender.SendAsync(Guid.NewGuid(), issued.Email, $"Pumo – Mã {purpose}",
                    $"Mã xác minh để {purpose} Pumo là {issued.Code}. Mã có hiệu lực trong 5 phút.", timeout.Token);
            }
            catch (Exception error) when (error is HttpRequestException or InvalidOperationException or SocketException or IOException ||
                                          (error is OperationCanceledException && !ct.IsCancellationRequested))
            {
                app.Logger.LogWarning(error, "Unable to send OTP email.");
                throw new OtpDeliveryException(error);
            }
        },
        app.Configuration["Identity:GoogleClientId"]);
    app.MapNotificationsEndpoints();
    app.MapLedgerEndpoints();
    app.MapSePayEndpoints(
        xePayEnabled,
        identityKey,
        sePayPublicWebhookBaseUrl,
        allowedOrigins,
        sePayAllowedRedirectUris,
        isDevelopmentEnv);
    app.MapRecurringEndpoints();
    app.MapPlanningEndpoints();
    app.MapPumiEndpoints();
    app.MapModerationEndpoints();
}

if (!string.IsNullOrWhiteSpace(connectionString))
{
    app.MapSePayWebhook();
}

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference(options => options.WithTitle("Pumo API").DisableAgent());
    if (!string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(xePayKey))
    {
        app.MapXePayWebhook(xePayKey);
        if (!string.IsNullOrWhiteSpace(identityKey))
        {
            app.MapXePayEndpoints();
        }
    }
}

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapGet("/health/live", () => Results.Ok(new { status = "ok" }));
app.MapGet("/health/ready", async (IServiceProvider services, CancellationToken ct) =>
{
    var dataSource = services.GetService<NpgsqlDataSource>();
    if (dataSource is null || string.IsNullOrWhiteSpace(identityKey))
    {
        return Results.Json(
            new { status = "unhealthy", database = "unconfigured" },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    try
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        await using var conn = await dataSource.OpenConnectionAsync(timeout.Token);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT 1";
        await cmd.ExecuteScalarAsync(timeout.Token);
        return Results.Ok(new { status = "ok", database = "ok" });
    }
    catch
    {
        return Results.Json(
            new { status = "unhealthy", database = "unavailable" },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }
});
app.Run();

/// <summary>The Pumo API entry point used by integration tests.</summary>
public partial class Program;
