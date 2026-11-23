// Purpose: Configure and start the Pumo Modular Monolith HTTP API host (Composition Root).
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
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
var sePayPublicWebhookBaseUrl = builder.Configuration["SePay:PublicWebhookBaseUrl"];
var sePayTokenKey = builder.Configuration["SePay:TokenEncryptionKey"];
var sePayConfigured = !string.IsNullOrWhiteSpace(sePayClientId) && !string.IsNullOrWhiteSpace(sePayClientSecret);
var xePayEnabled = !string.IsNullOrWhiteSpace(xePayKey) && builder.Environment.IsDevelopment();
var configuredOrigins = (builder.Configuration["Cors:AllowedOrigins"] ?? "")
    .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
var allowedOrigins = new HashSet<string>(
    [
        "capacitor://localhost",
        "ionic://localhost",
        "http://localhost",
        "https://localhost",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        ..configuredOrigins
    ],
    StringComparer.OrdinalIgnoreCase);
var isDevelopmentEnv = builder.Environment.IsDevelopment();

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

                return uri.Host is "localhost" or "127.0.0.1" ||
                       uri.Host.StartsWith("192.168.", StringComparison.Ordinal) ||
                       uri.Host.StartsWith("10.", StringComparison.Ordinal);
            })
            .AllowAnyHeader()
            .WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
            .AllowCredentials();
    });
});

if (!string.IsNullOrWhiteSpace(xePayKey))
{
    builder.Services.AddXePayGateway(xePayBaseUrl);
}

if (sePayConfigured)
{
    var sePayOptions = new SePayOAuthOptions(
        ClientId: sePayClientId!.Trim(),
        ClientSecret: sePayClientSecret!.Trim(),
        OAuthBaseUrl: string.IsNullOrWhiteSpace(sePayOAuthBaseUrl) ? "https://my.sepay.vn/" : sePayOAuthBaseUrl.Trim(),
        ApiBaseUrl: string.IsNullOrWhiteSpace(sePayApiBaseUrl) ? "https://my.sepay.vn/api/v1/" : sePayApiBaseUrl.Trim());
    builder.Services.AddSePayOAuth(
        sePayOptions,
        string.IsNullOrWhiteSpace(sePayTokenKey) ? sePayClientSecret!.Trim() : sePayTokenKey.Trim());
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

app.UsePumoExceptionHandling();
app.UseCors("PumoClients");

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
                await emailSender.SendAsync(
                    Guid.NewGuid(),
                    issued.Email,
                    $"Pumo – Mã {purpose}",
                    $"Mã xác minh để {purpose} Pumo là {issued.Code}. Mã có hiệu lực trong 5 phút.",
                    timeout.Token);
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
    app.MapSePayEndpoints(xePayEnabled, identityKey, sePayPublicWebhookBaseUrl);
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
app.Run();

/// <summary>The Pumo API entry point used by integration tests.</summary>
public partial class Program;
