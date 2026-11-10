// Purpose: Configure and start the Pumo HTTP API. Input: server configuration. Output: HTTP responses.
using System.Net;
using Microsoft.EntityFrameworkCore;
using Pumo.Api.Data;

var builder = WebApplication.CreateBuilder(args);
var host = builder.Configuration["HOST"] ?? "127.0.0.1";
var port = builder.Configuration["PORT"] ?? "3001";

var validHost = IPAddress.TryParse(host, out var ip) ||
    string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase);
if (!validHost ||
    !int.TryParse(port, out var portNumber) ||
    portNumber is < 1 or > 65535)
{
    throw new InvalidOperationException("Invalid server configuration");
}

var address = ip?.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6
    ? $"[{ip}]"
    : ip?.ToString() ?? "localhost";
builder.WebHost.UseUrls($"http://{address}:{portNumber}");
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

var connectionString = builder.Configuration.GetConnectionString("Pumo");
if (!string.IsNullOrWhiteSpace(connectionString))
{
    builder.Services.AddDbContext<PumoDbContext>(options => options.UseNpgsql(connectionString));
}

var app = builder.Build();
app.UseExceptionHandler(errorApp => errorApp.Run(context =>
{
    context.Response.StatusCode = StatusCodes.Status500InternalServerError;
    return context.Response.WriteAsJsonAsync(new { error = "Internal server error" });
}));
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();

/// <summary>The API entry point used by integration tests.</summary>
public partial class Program { }
