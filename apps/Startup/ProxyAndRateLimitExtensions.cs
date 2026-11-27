// Purpose: Configure trusted reverse-proxy forwarded headers and per-client/per-user rate limiting policies.
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;

namespace Pumo.Api.Startup;

/// <summary>Forwarded header and rate limiting configuration extensions for the Pumo API host.</summary>
public static class ProxyAndRateLimitExtensions
{
    private const int MaxTrackedBuckets = 10_000;

    private static readonly string[] DefaultTrustedProxyCidrs =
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

    /// <summary>Configures X-Forwarded-For / X-Forwarded-Proto trust boundaries for cloud ingress and Cloudflare proxies.</summary>
    public static IServiceCollection AddPumoForwardedHeaders(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        var forwardLimit = configuration.GetValue<int?>("Security:ForwardLimit") ?? 2;
        var replaceDefaultProxies = configuration.GetValue<bool>("Security:ReplaceDefaultProxyNetworks");
        var extraProxyCidrs = (configuration["Security:KnownProxyNetworks"] ?? "")
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        string[] effectiveTrustedProxyCidrs = replaceDefaultProxies
            ? extraProxyCidrs
            : [..DefaultTrustedProxyCidrs, ..extraProxyCidrs];

        services.Configure<ForwardedHeadersOptions>(options =>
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

        return services;
    }

    /// <summary>Configures bounded fixed-window rate limiting policies for authentication and Pumi AI endpoints.</summary>
    public static IServiceCollection AddPumoRateLimiting(
        this IServiceCollection services,
        IConfiguration configuration,
        bool isDevelopment)
    {
        var authRateLimit = configuration.GetValue<int?>("Security:AuthRateLimitPerMinute")
            ?? (isDevelopment ? 1000 : 10);
        var pumiRateLimit = configuration.GetValue<int?>("Security:PumiRateLimitPerMinute")
            ?? (isDevelopment ? 200 : 12);
        var trackedAuthBuckets = new ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
        var trackedPumiBuckets = new ConcurrentDictionary<string, byte>(StringComparer.Ordinal);
        var authBucketWindow = Environment.TickCount64 / 60_000;
        var pumiBucketWindow = authBucketWindow;

        services.AddRateLimiter(options =>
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

                if (!trackedAuthBuckets.ContainsKey(partitionKey) && trackedAuthBuckets.Count >= MaxTrackedBuckets)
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

                if (!trackedPumiBuckets.ContainsKey(partitionKey) && trackedPumiBuckets.Count >= MaxTrackedBuckets)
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

        return services;
    }

    private static string ResolveClientIpPartitionKey(HttpContext context)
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
}
