#:package Aspire.Hosting.AppHost@17.0.0
#:package Aspire.Hosting.Dotnet@17.0.0
#:package Aspire.Hosting.JavaScript@17.0.0
#:package Aspire.Hosting.PostgreSQL@17.0.0

// Purpose: Start the Pumo API, PostgreSQL, Vite and optional private Pumi Agent for development.
using System.Security.Cryptography;
using Microsoft.Extensions.Configuration;

var builder = DistributedApplication.CreateBuilder(new DistributedApplicationOptions
{
    Args = args,
    AllowUnsecuredTransport = true
});

// Use the API's development secrets to detect an external hosted PostgreSQL database (e.g. Supabase).
using var apiSecrets = new ConfigurationManager();
apiSecrets.AddUserSecrets("pumo-api-development");
var externalPumoDb = Environment.GetEnvironmentVariable("ConnectionStrings__Pumo") ?? apiSecrets["ConnectionStrings:Pumo"];

IResourceBuilder<PostgresDatabaseResource>? localPumoDb = null;
if (string.IsNullOrWhiteSpace(externalPumoDb))
{
    var postgres = builder.AddPostgres("postgres")
        .WithImageTag("18")
        .WithDataVolume("pumo-main-postgres18");
    localPumoDb = postgres.AddDatabase("pumo");
}

var signingKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

var bindLan = string.Equals(Environment.GetEnvironmentVariable("PUMO_LAN"), "true", StringComparison.OrdinalIgnoreCase);
var bindHost = bindLan ? "0.0.0.0" : "127.0.0.1";

var api = builder.AddDotnetProject("api", "./apps/Pumo.Api.csproj")
    .WithHttpEndpoint(port: 3001, targetPort: 3001, isProxied: false)
    .WithHttpHealthCheck("/health")
    .WithEnvironment("ASPNETCORE_ENVIRONMENT", "Development")
    .WithEnvironment("HOST", bindHost)
    .WithEnvironment("PORT", "3001")
    .WithEnvironment("Database__MigrateOnStartup", "true")
    .WithEnvironment("Identity__SigningKey", signingKey);

if (localPumoDb is not null)
{
    api.WithReference(localPumoDb).WaitFor(localPumoDb);
}
else if (Environment.GetEnvironmentVariable("ConnectionStrings__Pumo") is { Length: > 0 } envPumoDb)
{
    api.WithEnvironment("ConnectionStrings__Pumo", envPumoDb);
}

foreach (var setting in new[]
{
    "Identity__GoogleClientId",
    "Pumi__GeminiKey",
    "Pumi__GeminiModel",
    "Pumi__Forecast",
    "Pumi__ForecastNotices",
    "Pumi__Visuals",
    "Pumi__Planning",
    "Pumi__Streak",
    "SePay__ClientId",
    "SePay__ClientSecret",
    "SePay__PublicWebhookBaseUrl",
    "SePay__OAuthBaseUrl",
    "SePay__ApiBaseUrl",
    "SePay__TokenEncryptionKey",
    "Notifications__Email__ApiKey",
    "Notifications__Email__From",
    "Notifications__Email__FromName",
    "Notifications__Email__BaseUrl"
})
{
    if (Environment.GetEnvironmentVariable(setting) is { Length: > 0 } value)
    {
        api.WithEnvironment(setting, value);
    }
}

// Match the API's startup flags, including development user secrets.
string? AgentSetting(string name) =>
    Environment.GetEnvironmentVariable($"Pumi__Agent__{name}") ?? apiSecrets[$"Pumi:Agent:{name}"];

var useAgent = false;
foreach (var operation in new[] { "Interpret", "Text", "Receipt", "Narrate", "Loop" })
{
    var configured = AgentSetting(operation);
    if (string.IsNullOrWhiteSpace(configured))
        continue;
    if (!bool.TryParse(configured, out var enabled))
        throw new InvalidOperationException($"Pumi:Agent:{operation} must be true or false.");
    useAgent |= enabled;
    api.WithEnvironment($"Pumi__Agent__{operation}", enabled.ToString());
}

if (useAgent)
{
    if (AgentSetting("BudgetMs") is { Length: > 0 } budget)
        api.WithEnvironment("Pumi__Agent__BudgetMs", budget);

    if (AgentSetting("BaseUrl") is { Length: > 0 } origin)
    {
        // An independently managed Agent already owns its Gemini configuration.
        var token = AgentSetting("ServiceToken");
        if (string.IsNullOrWhiteSpace(token))
            throw new InvalidOperationException("Set Pumi:Agent:ServiceToken for the external Agent.");
        api.WithEnvironment("Pumi__Agent__BaseUrl", origin)
            .WithEnvironment("Pumi__Agent__ServiceToken", builder.AddParameter("pumi-token", token, secret: true));
    }
    else
    {
        // A fresh local credential is shared only by the API and this container.
        var token = builder.AddParameter("pumi-token", Convert.ToHexString(RandomNumberGenerator.GetBytes(32)), secret: true);
        var key = Environment.GetEnvironmentVariable("PUMI_GEMINI_KEY");
        var model = Environment.GetEnvironmentVariable("PUMI_GEMINI_MODEL");
        if (string.IsNullOrWhiteSpace(key) || string.IsNullOrWhiteSpace(model))
            throw new InvalidOperationException("Set PUMI_GEMINI_KEY and PUMI_GEMINI_MODEL for the local Agent.");

        var agent = builder.AddDockerfile("pumi-agent", "./apps/pumi-agent")
            .WithHttpEndpoint(targetPort: 8000, name: "http")
            .WithHttpHealthCheck("/health/ready")
            .WithEnvironment("PUMI_SERVICE_TOKEN", token)
            .WithEnvironment("PUMI_GEMINI_KEY", builder.AddParameter("pumi-gemini-key", key, secret: true))
            .WithEnvironment("PUMI_GEMINI_MODEL", model);
        // Keep the endpoint local even when PUMO_LAN is enabled. No readiness gate on unrelated API routes.
        api.WithEnvironment("Pumi__Agent__BaseUrl", agent.GetEndpoint("http"))
            .WithEnvironment("Pumi__Agent__ServiceToken", token);
    }
}

builder.AddViteApp("web", "./apps/web")
    .WithPnpm(install: false)
    .WithArgs(bindLan ? ["--host", "0.0.0.0"] : ["--host", "127.0.0.1"])
    .WithEndpoint("http", endpoint =>
    {
        endpoint.Port = 5173;
        endpoint.TargetPort = 5173;
        endpoint.IsProxied = false;
    })
    .WithEnvironment("VITE_PUMO_API_MODE", Environment.GetEnvironmentVariable("VITE_PUMO_API_MODE") ?? "false")
    .WithEnvironment("PUMO_API_TARGET", api.GetEndpoint("http"))
    .WaitFor(api);

builder.Build().Run();
