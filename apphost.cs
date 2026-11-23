#:package Aspire.Hosting.AppHost@17.0.0
#:package Aspire.Hosting.Dotnet@17.0.0
#:package Aspire.Hosting.JavaScript@17.0.0
#:package Aspire.Hosting.PostgreSQL@17.0.0

// Purpose: Start the Pumo API, PostgreSQL, local SMTP and Vite for development.
using System.Security.Cryptography;
using Microsoft.Extensions.Configuration;

var builder = DistributedApplication.CreateBuilder(new DistributedApplicationOptions
{
    Args = args,
    AllowUnsecuredTransport = true
});

var postgres = builder.AddPostgres("postgres")
    .WithImageTag("18")
    .WithDataVolume("pumo-main-postgres18");
var pumo = postgres.AddDatabase("pumo");

var signingKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

var bindLan = string.Equals(Environment.GetEnvironmentVariable("PUMO_LAN"), "true", StringComparison.OrdinalIgnoreCase);
var bindHost = bindLan ? "0.0.0.0" : "127.0.0.1";

var api = builder.AddDotnetProject("api", "./apps/Pumo.Api.csproj")
    .WithHttpEndpoint(port: 3001, targetPort: 3001, isProxied: false)
    .WithHttpHealthCheck("/health")
    .WithReference(pumo)
    .WaitFor(pumo)
    .WithEnvironment("ASPNETCORE_ENVIRONMENT", "Development")
    .WithEnvironment("HOST", bindHost)
    .WithEnvironment("PORT", "3001")
    .WithEnvironment("Database__MigrateOnStartup", "true")
    .WithEnvironment("Identity__SigningKey", signingKey);

foreach (var setting in new[] { "Identity__GoogleClientId", "Pumi__GeminiKey", "Pumi__GeminiModel" })
{
    if (Environment.GetEnvironmentVariable(setting) is { Length: > 0 } value)
    {
        api.WithEnvironment(setting, value);
    }
}

// Use the API's development secrets to select the transport. The API reads its own credentials.
using var apiSecrets = new ConfigurationManager();
apiSecrets.AddUserSecrets("pumo-api-development");
var smtpHost = Environment.GetEnvironmentVariable("Notifications__Email__Host") ?? apiSecrets["Notifications:Email:Host"];
if (string.IsNullOrWhiteSpace(smtpHost))
{
    var mailpit = builder.AddContainer("mailpit", "axllent/mailpit")
        .WithHttpEndpoint(port: 8025, targetPort: 8025, isProxied: false)
        .WithEndpoint(port: 1025, targetPort: 1025, scheme: "tcp", name: "smtp", isProxied: false)
        .WithHttpHealthCheck("/readyz");

    api.WaitFor(mailpit)
        .WithEnvironment("Notifications__Email__Host", "127.0.0.1")
        .WithEnvironment("Notifications__Email__Port", "1025")
        .WithEnvironment("Notifications__Email__EnableSsl", "false")
        .WithEnvironment("Notifications__Email__From", "no-reply@pumo.local")
        .WithEnvironment("Notifications__Email__Username", "")
        .WithEnvironment("Notifications__Email__Password", "");
}
else
{
    foreach (var setting in new[] { "Host", "Port", "EnableSsl", "From", "Username", "Password" })
    {
        var key = $"Notifications__Email__{setting}";
        if (Environment.GetEnvironmentVariable(key) is string value)
        {
            api.WithEnvironment(key, value);
        }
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
