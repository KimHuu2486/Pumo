// Purpose: Configure Pumo CORS origin allowlists for web, mobile Capacitor and local development clients.
using System.Net;
using System.Net.Sockets;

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
        var configuredOrigins = (configuration["Cors:AllowedOrigins"] ?? "")
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        string[] devLocalOrigins = isDevelopment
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

        services.AddCors(options =>
        {
            options.AddPolicy(PolicyName, policy =>
            {
                policy
                    .SetIsOriginAllowed(origin =>
                    {
                        if (allowedOrigins.Contains(origin))
                        {
                            return true;
                        }

                        if (!isDevelopment || !Uri.TryCreate(origin, UriKind.Absolute, out var uri))
                        {
                            return false;
                        }

                        if (uri.Host is "localhost" or "127.0.0.1")
                        {
                            return true;
                        }

                        if (IPAddress.TryParse(uri.Host, out var hostIp) &&
                            hostIp.AddressFamily == AddressFamily.InterNetwork)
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

        return allowedOrigins;
    }
}
