#:package Aspire.Hosting.AppHost@17.0.0
#:package Aspire.Hosting.Dotnet@17.0.0
#:package Aspire.Hosting.JavaScript@17.0.0
#:package Aspire.Hosting.PostgreSQL@17.0.0

// Purpose: Start the Pumo API scaffold, PostgreSQL and Vite together for local development.
using System.Security.Cryptography;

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
