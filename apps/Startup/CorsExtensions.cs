// Purpose: Configure Pumo CORS origin allowlists for web, mobile Capacitor and local development clients.
using Pumo.Shared;

namespace Pumo.Api.Startup;

/// <summary>CORS registration extensions for the Pumo API host.</summary>
public static class CorsExtensions
{
    /// <summary>Named CORS policy applied to all Pumo client endpoints.</summary>
    public const string PolicyName = "PumoClients";

    /// <summary>Configures CORS origin validation and returns the normalized static origin allowlist.</summary>
    public static HashSet<string> AddPumoCors(
        this IServiceCollection services,
        IConfiguration configuration,
        bool isDevelopment)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var configuredOrigins = (configuration["Cors:AllowedOrigins"] ?? "")
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(origin => origin.TrimEnd('/'));
        string[] devLocalOrigins = isDevelopment
            ? ["http://localhost", "ionic://localhost", "http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]
            : [];
        var allowedOrigins = new HashSet<string>(
            [
                "capacitor://localhost",
                "https://localhost",
                ..devLocalOrigins,
                ..configuredOrigins
            ],
            StringComparer.OrdinalIgnoreCase);

        services.AddCors(options =>
        {
            options.DefaultPolicyName = PolicyName;
            options.AddPolicy(PolicyName, policy =>
            {
                policy
                    .SetIsOriginAllowed(origin =>
                        allowedOrigins.Contains(origin) ||
                        (isDevelopment && Uri.TryCreate(origin, UriKind.Absolute, out var uri) && NetworkOriginRules.IsLoopbackOrPrivateLan(uri)))
                    .AllowAnyHeader()
                    .WithExposedHeaders("X-Pumo-Device")
                    .WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
                    .AllowCredentials();
            });
        });

        return allowedOrigins;
    }
}
