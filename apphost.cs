#:package Aspire.Hosting.AppHost@17.0.0
#:package Aspire.Hosting.Dotnet@17.0.0
#:package Aspire.Hosting.JavaScript@17.0.0
#:package Aspire.Hosting.PostgreSQL@17.0.0

// Purpose: Start the Pumo API, PostgreSQL (local or external) and Vite for development.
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
