// Purpose: Configure and start the Pumo Modular Monolith HTTP API host (Composition Root).
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using FluentValidation;
using Npgsql;
using Pumo.Api.Startup;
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
builder.AddPumoOpenTelemetry();
builder.Services.AddOpenApi(options => options.AddBearerDocumentation());
builder.Services.AddPumoExceptionHandling();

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
var directConnectionString = builder.Configuration.GetConnectionString("PumoDirect");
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
var zaloAppId = builder.Configuration["Identity:Zalo:AppId"];
var zaloAppSecret = builder.Configuration["Identity:Zalo:AppSecret"];
var zaloOAuthBaseUrl = builder.Configuration["Identity:Zalo:OAuthBaseUrl"];
var zaloGraphBaseUrl = builder.Configuration["Identity:Zalo:GraphBaseUrl"];
var zaloGraphProxySecret = builder.Configuration["Identity:Zalo:GraphProxySecret"];
var zaloAllowedRedirectUris = (builder.Configuration["Identity:Zalo:AllowedRedirectUris"] ?? "")
    .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
var zaloConfigured = !string.IsNullOrWhiteSpace(zaloAppId) && !string.IsNullOrWhiteSpace(zaloAppSecret);
var sePayTokenKey = builder.Configuration["SePay:TokenEncryptionKey"];
var sePayConfigured = !string.IsNullOrWhiteSpace(sePayClientId) && !string.IsNullOrWhiteSpace(sePayClientSecret);
var isDevelopmentEnv = builder.Environment.IsDevelopment();
var xePayEnabled = !string.IsNullOrWhiteSpace(xePayKey) && isDevelopmentEnv;

if (!isDevelopmentEnv &&
    (string.IsNullOrWhiteSpace(connectionString) || string.IsNullOrWhiteSpace(identityKey)))
{
    throw new InvalidOperationException(
        "ConnectionStrings:Pumo and Identity:SigningKey must be configured outside Development.");
}

var corsAllowedOrigins = builder.Services.AddPumoCors(builder.Configuration, isDevelopmentEnv);
builder.Services.AddPumoForwardedHeaders(builder.Configuration);
builder.Services.AddPumoRateLimiting(builder.Configuration, isDevelopmentEnv);

if (xePayEnabled)
{
    builder.Services.AddXePayGateway(xePayBaseUrl);
}

if (sePayConfigured)
{
    var trimmedSecret = sePayClientSecret!.Trim();
    var trimmedTokenKey = sePayTokenKey?.Trim();
    if (!isDevelopmentEnv &&
        (string.IsNullOrWhiteSpace(trimmedTokenKey) || string.Equals(trimmedTokenKey, trimmedSecret, StringComparison.Ordinal)))
    {
        throw new InvalidOperationException(
            "SePay:TokenEncryptionKey must be configured separately from SePay:ClientSecret outside Development.");
    }

    if (!isDevelopmentEnv)
    {
        static void RequireHttpsBaseUrlWhenSet(string? rawUrl, string settingName)
        {
            if (string.IsNullOrWhiteSpace(rawUrl))
            {
                return;
            }

            if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed) ||
                !string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                !string.IsNullOrEmpty(parsed.UserInfo) ||
                !string.IsNullOrEmpty(parsed.Query) ||
                !string.IsNullOrEmpty(parsed.Fragment))
            {
                throw new InvalidOperationException(
                    $"{settingName} must be an absolute https:// URL without credentials, query string or fragment outside Development.");
            }
        }

        RequireHttpsBaseUrlWhenSet(sePayOAuthBaseUrl, "SePay:OAuthBaseUrl");
        RequireHttpsBaseUrlWhenSet(sePayApiBaseUrl, "SePay:ApiBaseUrl");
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
    builder.Services.AddModulePostgres(connectionString, directConnectionString);
    builder.Services.AddSingleton(TimeProvider.System);
    builder.Services.AddNotificationsModule(builder.Configuration);
    builder.Services.AddLedgerModule();
    builder.Services.AddRecurringModule();
    builder.Services.AddPlanningModule();
    builder.Services.AddPumiModule(
        builder.Configuration["Pumi:GeminiKey"],
        builder.Configuration["Pumi:GeminiModel"],
        builder.Configuration.GetSection("Pumi:Agent").Get<PythonAgentOptions>(),
        new PumiFeatureOptions
        {
            Forecast = builder.Configuration.GetValue<bool>("Pumi:Forecast"),
            ForecastNotices = builder.Configuration.GetValue<bool>("Pumi:ForecastNotices"),
            Visuals = builder.Configuration.GetValue<bool>("Pumi:Visuals"),
            Planning = builder.Configuration.GetValue<bool>("Pumi:Planning"),
            Streak = builder.Configuration.GetValue<bool>("Pumi:Streak")
        });
    builder.Services.AddSingleton<IOtpEmailSender, BrevoOtpEmailSender>();
    builder.Services.AddIdentityModule();
    if (zaloConfigured)
    {
        if (!isDevelopmentEnv)
        {
            static void RequireZaloHttpsBaseUrl(string? rawUrl, string settingName)
            {
                if (string.IsNullOrWhiteSpace(rawUrl)) return;
                if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed) ||
                    !string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                    !string.IsNullOrEmpty(parsed.UserInfo) ||
                    !string.IsNullOrEmpty(parsed.Query) ||
                    !string.IsNullOrEmpty(parsed.Fragment))
                {
                    throw new InvalidOperationException(
                        $"{settingName} must be an absolute https:// URL without credentials, query string or fragment outside Development.");
                }
            }

            RequireZaloHttpsBaseUrl(zaloOAuthBaseUrl, "Identity:Zalo:OAuthBaseUrl");
            RequireZaloHttpsBaseUrl(zaloGraphBaseUrl, "Identity:Zalo:GraphBaseUrl");
        }

        builder.Services.AddZaloOAuth(new ZaloOAuthOptions
        {
            AppId = zaloAppId!.Trim(),
            AppSecret = zaloAppSecret!.Trim(),
            OAuthBaseUrl = string.IsNullOrWhiteSpace(zaloOAuthBaseUrl) ? "https://oauth.zaloapp.com" : zaloOAuthBaseUrl.Trim(),
            GraphBaseUrl = string.IsNullOrWhiteSpace(zaloGraphBaseUrl) ? "https://graph.zalo.me" : zaloGraphBaseUrl.Trim(),
            GraphProxySecret = string.IsNullOrWhiteSpace(zaloGraphProxySecret) ? null : zaloGraphProxySecret.Trim()
        });
    }

    var zaloBotToken = builder.Configuration["Pumi:ZaloBot:Token"];
    var zaloBotWebhookSecret = builder.Configuration["Pumi:ZaloBot:WebhookSecret"];
    var zaloBotUsername = builder.Configuration["Pumi:ZaloBot:BotUsername"];
    var zaloBotApiBaseUrl = builder.Configuration["Pumi:ZaloBot:ApiBaseUrl"];
    if (!string.IsNullOrWhiteSpace(zaloBotToken) && !string.IsNullOrWhiteSpace(zaloBotWebhookSecret))
    {
        if (!isDevelopmentEnv && !string.IsNullOrWhiteSpace(zaloBotApiBaseUrl))
        {
            if (!Uri.TryCreate(zaloBotApiBaseUrl.Trim(), UriKind.Absolute, out var parsed) ||
                !string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                !string.IsNullOrEmpty(parsed.UserInfo) ||
                !string.IsNullOrEmpty(parsed.Query) ||
                !string.IsNullOrEmpty(parsed.Fragment))
            {
                throw new InvalidOperationException(
                    "Pumi:ZaloBot:ApiBaseUrl must be an absolute https:// URL without credentials, query string or fragment outside Development.");
            }
        }

        builder.Services.AddPumiZaloBot(new ZaloBotOptions
        {
            Token = zaloBotToken.Trim(),
            WebhookSecret = zaloBotWebhookSecret.Trim(),
            BotUsername = zaloBotUsername,
            ApiBaseUrl = string.IsNullOrWhiteSpace(zaloBotApiBaseUrl) ? "https://bot-api.zapps.me" : zaloBotApiBaseUrl.Trim()
        });
    }

    var telegramBotToken = builder.Configuration["Pumi:TelegramBot:Token"];
    var telegramBotWebhookSecret = builder.Configuration["Pumi:TelegramBot:WebhookSecret"];
    var telegramBotUsername = builder.Configuration["Pumi:TelegramBot:BotUsername"];
    var telegramBotApiBaseUrl = builder.Configuration["Pumi:TelegramBot:ApiBaseUrl"];
    if (!string.IsNullOrWhiteSpace(telegramBotToken) && !string.IsNullOrWhiteSpace(telegramBotWebhookSecret))
    {
        if (!isDevelopmentEnv && !string.IsNullOrWhiteSpace(telegramBotApiBaseUrl))
        {
            if (!Uri.TryCreate(telegramBotApiBaseUrl.Trim(), UriKind.Absolute, out var parsed) ||
                !string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                !string.IsNullOrEmpty(parsed.UserInfo) ||
                !string.IsNullOrEmpty(parsed.Query) ||
                !string.IsNullOrEmpty(parsed.Fragment))
            {
                throw new InvalidOperationException(
                    "Pumi:TelegramBot:ApiBaseUrl must be an absolute https:// URL without credentials, query string or fragment outside Development.");
            }
        }

        builder.Services.AddPumiTelegramBot(new TelegramBotOptions
        {
            Token = telegramBotToken.Trim(),
            WebhookSecret = telegramBotWebhookSecret.Trim(),
            BotUsername = telegramBotUsername,
            ApiBaseUrl = string.IsNullOrWhiteSpace(telegramBotApiBaseUrl) ? "https://api.telegram.org" : telegramBotApiBaseUrl.Trim()
        });
    }

    var telegramAuthBotToken = builder.Configuration["Identity:Telegram:BotToken"];
    var telegramAuthBotUsername = builder.Configuration["Identity:Telegram:BotUsername"];
    if (!string.IsNullOrWhiteSpace(telegramAuthBotToken))
    {
        builder.Services.AddTelegramAuth(new TelegramAuthOptions
        {
            BotToken = telegramAuthBotToken.Trim(),
            BotUsername = telegramAuthBotUsername
        });
    }

    if (!string.IsNullOrWhiteSpace(identityKey))
    {
        builder.Services.AddPumoAuthentication(identityKey);
    }
}

var app = builder.Build();

if (!string.IsNullOrWhiteSpace(connectionString))
{
    var migrateOnStartup = app.Configuration.GetValue<bool>("Database:MigrateOnStartup");
    app.EnsurePumoAdvisoryLockSafety(migrateOnStartup);
    if (migrateOnStartup)
    {
        await app.ApplyPumoMigrationsAsync();
    }

    await app.EnsureBootstrapModeratorAsync();
}

app.UsePumoSecurityHeaders();
app.UsePumoExceptionHandling();
app.UseCors(CorsExtensions.PolicyName);

var hasAuthAndDatabase = !string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(identityKey);
if (hasAuthAndDatabase)
{
    app.UseAuthentication();
}

// Run rate limiting after CPU-only JWT verification (so per-user policies partition by "sub")
// and before DB session checks / authorization (so 429 floods never hit PostgreSQL and unauthenticated IP fallbacks work).
app.UseRateLimiter();

if (hasAuthAndDatabase)
{
    app.UsePumoSessionValidation();
    app.UseAuthorization();
    app.Use(async (context, next) =>
    {
        await next();
        await ActivityLog.TryRecordBusinessMutationAsync(context);
    });
}

if (!string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(identityKey))
{
    app.MapLocalIdentityEndpoints(
        googleClientId: app.Configuration["Identity:GoogleClientId"],
        zaloStateSigningKey: identityKey,
        allowedZaloRedirectOrigins: corsAllowedOrigins,
        allowedZaloRedirectUris: zaloAllowedRedirectUris,
        isDevelopment: isDevelopmentEnv);
    app.MapNotificationsEndpoints(app.Configuration.GetValue<bool>("Pumi:ForecastNotices"));
    app.MapLedgerEndpoints();
    app.MapSePayEndpoints(
        xePayEnabled: xePayEnabled,
        stateSigningKey: identityKey,
        publicWebhookBaseUrl: sePayPublicWebhookBaseUrl,
        allowedRedirectOrigins: corsAllowedOrigins,
        allowedRedirectUris: sePayAllowedRedirectUris,
        isDevelopment: isDevelopmentEnv);
    app.MapRecurringEndpoints();
    app.MapPlanningEndpoints();
    if (app.Configuration.GetValue<bool>("Pumi:WarmReceiptQueries"))
    {
        await using var scope = app.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<DraftWorkflow>()
            .WarmReceiptQueriesAsync(app.Lifetime.ApplicationStopping);
    }
    app.MapPumiEndpoints();
    app.MapModerationEndpoints();
}

if (!string.IsNullOrWhiteSpace(connectionString))
{
    app.MapSePayWebhook();
    app.MapPumiZaloBotWebhook();
    app.MapPumiTelegramBotWebhook();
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

DatabaseReadinessProbe? readinessProbe = null;
if (!string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(identityKey))
{
    var dataSource = app.Services.GetService<NpgsqlDataSource>();
    if (dataSource is not null)
    {
        readinessProbe = DatabaseReadinessProbe.ForDataSource(
            dataSource,
            app.Services.GetService<TimeProvider>() ?? TimeProvider.System);
    }
}

var buildCommit = app.Configuration["PUMO_BUILD_COMMIT"]?.Trim();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapGet("/health/live", () => Results.Ok(new { status = "ok" }));
app.MapGet("/health/ready", async (CancellationToken ct) =>
{
    if (readinessProbe is null)
    {
        return Results.Json(
            new { status = "unhealthy", database = "unconfigured" },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    if (!await readinessProbe.CheckAsync(ct))
    {
        return Results.Json(
            new { status = "unhealthy", database = "unavailable" },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    return string.IsNullOrEmpty(buildCommit)
        ? Results.Ok(new { status = "ok", database = "ok" })
        : Results.Ok(new { status = "ok", database = "ok", commit = buildCommit });
});
app.Run();

/// <summary>The Pumo API entry point used by integration tests.</summary>
public partial class Program;
