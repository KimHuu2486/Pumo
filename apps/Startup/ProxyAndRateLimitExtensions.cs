// Purpose: Configure trusted reverse-proxy forwarded headers and per-client/per-user rate limiting policies.
using System.Collections.Concurrent;
using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using static Pumo.BuildingBlocks.Web.ClientIpPartition;

namespace Pumo.Api.Startup;

/// <summary>Forwarded header and rate limiting configuration extensions for the Pumo API host.</summary>
public static class ProxyAndRateLimitExtensions
{
    private const int MaxTrackedBuckets = 10_000;
    private const int MaxAnonymousFallbackBuckets = 2_048;
    private const int MaxWebhookUsersPerIpPerMinute = 512;
    private const int MaxLoggedRejectionsPerMinute = 5;

    private static readonly string[] DefaultInternalProxyCidrs =
    [
        // Loopback, RFC-1918 private container networks, and RFC-6598 CGNAT (Azure Container Apps Envoy, Render, Docker)
        "127.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "::1/128",
        "fc00::/7",
        "fe80::/10"
    ];

    private static readonly string[] CloudflareEdgeProxyCidrs =
    [
        // Official Cloudflare edge IPv4 & IPv6 ranges (opt-in via Security:TrustCloudflareProxies for 2-hop setups)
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

    /// <summary>Configures X-Forwarded-For / X-Forwarded-Proto trust boundaries for cloud ingress and optional Cloudflare proxies.</summary>
    public static IServiceCollection AddPumoForwardedHeaders(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var forwardLimit = configuration.GetValue<int?>("Security:ForwardLimit") ?? 1;
        var replaceDefaultProxies = configuration.GetValue<bool>("Security:ReplaceDefaultProxyNetworks");
        var trustCloudflareProxies = configuration.GetValue<bool>("Security:TrustCloudflareProxies");
        var extraProxyCidrs = (configuration["Security:KnownProxyNetworks"] ?? "")
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        string[] baseTrustedProxyCidrs = replaceDefaultProxies
            ? []
            : trustCloudflareProxies
                ? [..DefaultInternalProxyCidrs, ..CloudflareEdgeProxyCidrs]
                : DefaultInternalProxyCidrs;
        string[] effectiveTrustedProxyCidrs = [..baseTrustedProxyCidrs, ..extraProxyCidrs];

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

    /// <summary>Configures bounded fixed-window rate limiting policies for authentication, business API, avatar and Pumi AI endpoints.</summary>
    public static IServiceCollection AddPumoRateLimiting(
        this IServiceCollection services,
        IConfiguration configuration,
        bool isDevelopment)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var authRateLimit = configuration.GetValue<int?>("Security:AuthRateLimitPerMinute")
            ?? (isDevelopment ? 1000 : 10);
        var authenticatedApiRateLimit = configuration.GetValue<int?>("Security:AuthenticatedApiRateLimitPerMinute")
            ?? (isDevelopment ? 2000 : 600);
        var pumiRateLimit = configuration.GetValue<int?>("Security:PumiRateLimitPerMinute")
            ?? (isDevelopment ? 200 : 12);
        var avatarReadRateLimit = configuration.GetValue<int?>("Security:AvatarReadRateLimitPerMinute")
            ?? (isDevelopment ? 1000 : 60);
        var avatarWriteRateLimit = configuration.GetValue<int?>("Security:AvatarWriteRateLimitPerMinute")
            ?? (isDevelopment ? 200 : 10);
        // shortcut: >10k distinct rate-limited principals/min share one 5-log overflow bucket; upgrade to Count-Min Sketch if needed.
        var rejectionLogTracker = new BoundedWindowPartitionTracker(MaxTrackedBuckets, "rejection-log-overflow");

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, ct) =>
            {
                context.HttpContext.Response.Headers.RetryAfter = "60";
                var principal = context.HttpContext.User;
                var userSubject = principal.FindFirst("sub")?.Value;
                if (Guid.TryParse(userSubject, out var accountId) &&
                    Guid.TryParse(principal.FindFirst("sid")?.Value, out var sessionId) &&
                    string.Equals(principal.FindFirst("role")?.Value, global::Pumo.Shared.AccountRoleNames.User, StringComparison.Ordinal) &&
                    context.HttpContext.RequestServices.GetService<global::Pumo.Identity.ModerationService>() is not null &&
                    rejectionLogTracker.TryConsumeQuota(userSubject, MaxLoggedRejectionsPerMinute))
                {
                    try
                    {
                        var sessions = context.HttpContext.RequestServices.GetService<global::Pumo.Identity.SessionService>();
                        if (sessions is null || await sessions.IsActiveAsync(accountId, sessionId, global::Pumo.Shared.AccountRoleNames.User, ct))
                        {
                            await global::Pumo.Identity.Api.ActivityLog.RecordRateLimitedAsync(context.HttpContext);
                        }
                    }
                    catch
                    {
                        // Never convert an HTTP 429 rejection into 500 when the identity store is unavailable.
                    }
                }

                await context.HttpContext.Response.WriteAsJsonAsync(
                    new
                    {
                        title = "Quá nhiều yêu cầu",
                        status = StatusCodes.Status429TooManyRequests,
                        detail = "Bạn thao tác quá nhanh. Vui lòng thử lại sau 1 phút."
                    },
                    options: null,
                    contentType: "application/problem+json; charset=utf-8",
                    cancellationToken: ct);
            };
            AddFixedWindowPolicy(options, "auth", authRateLimit, ResolveClientIpPartitionKey);
            AddPerAccountPolicy(options, "authenticated-api", authenticatedApiRateLimit);
            AddPerAccountPolicy(options, "pumi-ai", pumiRateLimit);
            AddPerAccountPolicy(options, "avatar-read", avatarReadRateLimit);
            AddPerAccountPolicy(options, "avatar-write", avatarWriteRateLimit);
            AddSePayWebhookPolicy(
                options,
                configuration.GetValue<int?>("Security:SePayWebhookRateLimitPerMinute") ?? 120);
            AddFixedWindowPolicy(
                options,
                "zalo-bot-webhook",
                configuration.GetValue<int?>("Security:ZaloBotWebhookRateLimitPerMinute")
                    ?? (isDevelopment ? 1000 : 120),
                ResolveClientIpPartitionKey);
            AddFixedWindowPolicy(
                options,
                "telegram-bot-webhook",
                configuration.GetValue<int?>("Security:TelegramBotWebhookRateLimitPerMinute")
                    ?? (isDevelopment ? 1000 : 120),
                ResolveClientIpPartitionKey);
        });

        return services;
    }

    // Authenticated routes are limited per JWT subject so accounts behind one NAT do not share a budget,
    // while unauthenticated/malformed-JWT IP fallbacks live in a separate tracker so they cannot exhaust authenticated user buckets.
    private static void AddPerAccountPolicy(RateLimiterOptions options, string policyName, int permitLimit)
    {
        var accountTracker = new BoundedWindowPartitionTracker(MaxTrackedBuckets, $"{policyName}-overflow");
        var anonymousIpTracker = new BoundedWindowPartitionTracker(MaxAnonymousFallbackBuckets, $"{policyName}-anon-overflow");
        options.AddPolicy(policyName, context =>
        {
            var userSubject = context.User.FindFirst("sub")?.Value;
            var partitionKey = !string.IsNullOrWhiteSpace(userSubject)
                ? accountTracker.Resolve($"sub:{userSubject}")
                : anonymousIpTracker.Resolve($"ip:{ResolveClientIpPartitionKey(context)}");
            return CreateFixedWindowPartition(partitionKey, permitLimit);
        });
    }

    private static void AddSePayWebhookPolicy(RateLimiterOptions options, int permitLimit)
    {
        var userTracker = new BoundedWindowPartitionTracker(MaxTrackedBuckets, "sepay-webhook-overflow");
        var missingKeyIpTracker = new BoundedWindowPartitionTracker(MaxAnonymousFallbackBuckets, "sepay-webhook-nokey-overflow");
        // shortcut: >512 distinct userIds/min from one IP share ip-cap:<ip>; real SePay egress handles <=512 distinct users/min/IP cleanly.
        var perIpUserQuota = new BoundedWindowPartitionTracker(MaxAnonymousFallbackBuckets, "sepay-webhook-ipcap-overflow");
        options.AddPolicy("sepay-webhook", context =>
        {
            var clientIp = ResolveClientIpPartitionKey(context);
            if (!HasSyntacticApiKeyHeader(context.Request))
            {
                return CreateFixedWindowPartition(missingKeyIpTracker.Resolve($"nokey:{clientIp}"), permitLimit);
            }

            var candidateKey = $"ip:{clientIp}:u:{context.Request.RouteValues["userId"]}";
            var partitionKey = userTracker.Contains(candidateKey) || perIpUserQuota.TryConsumeQuota(clientIp, MaxWebhookUsersPerIpPerMinute)
                ? userTracker.Resolve(candidateKey)
                : missingKeyIpTracker.Resolve($"ip-cap:{clientIp}");
            return CreateFixedWindowPartition(partitionKey, permitLimit);
        });
    }

    private static bool HasSyntacticApiKeyHeader(HttpRequest request)
    {
        if (!request.Headers.TryGetValue("Authorization", out var headers) || headers.Count != 1)
        {
            return false;
        }

        var raw = headers[0].AsSpan().Trim();
        return raw.StartsWith("Apikey ", StringComparison.OrdinalIgnoreCase) &&
               !raw["Apikey ".Length..].Trim().IsEmpty;
    }

    private static void AddFixedWindowPolicy(
        RateLimiterOptions options,
        string policyName,
        int permitLimit,
        Func<HttpContext, string> keySelector)
    {
        var tracker = new BoundedWindowPartitionTracker(MaxTrackedBuckets, $"{policyName}-overflow");
        options.AddPolicy(policyName, context =>
        {
            var partitionKey = tracker.Resolve(keySelector(context));
            return CreateFixedWindowPartition(partitionKey, permitLimit);
        });
    }

    private static RateLimitPartition<string> CreateFixedWindowPartition(string partitionKey, int permitLimit) =>
        RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = Math.Max(1, permitLimit),
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
            AutoReplenishment = true
        });

    private sealed class BoundedWindowPartitionTracker(int maxBuckets, string overflowKey)
    {
        private readonly Lock _windowLock = new();
        private readonly ConcurrentDictionary<string, int> _buckets = new(StringComparer.Ordinal);
        private long _currentWindow = Environment.TickCount64 / 60_000;
        private int _bucketCount;

        public bool Contains(string candidateKey)
        {
            RotateWindowIfNeeded();
            return _buckets.ContainsKey(candidateKey);
        }

        public string Resolve(string candidateKey)
        {
            RotateWindowIfNeeded();

            if (_buckets.ContainsKey(candidateKey))
            {
                return candidateKey;
            }

            if (Volatile.Read(ref _bucketCount) >= maxBuckets)
            {
                return overflowKey;
            }

            if (_buckets.TryAdd(candidateKey, 0))
            {
                Interlocked.Increment(ref _bucketCount);
            }

            return candidateKey;
        }

        public bool TryConsumeQuota(string key, int limit)
        {
            RotateWindowIfNeeded();

            var bucketKey = _buckets.ContainsKey(key) || Volatile.Read(ref _bucketCount) < maxBuckets
                ? key
                : overflowKey;

            if (_buckets.TryAdd(bucketKey, 1))
            {
                Interlocked.Increment(ref _bucketCount);
                return 1 <= limit;
            }

            var count = _buckets.AddOrUpdate(
                bucketKey,
                1,
                (_, current) => current > limit ? current : current + 1);
            return count <= limit;
        }

        private void RotateWindowIfNeeded()
        {
            var nowWindow = Environment.TickCount64 / 60_000;
            if (nowWindow <= Volatile.Read(ref _currentWindow))
            {
                return;
            }

            lock (_windowLock)
            {
                if (nowWindow > _currentWindow)
                {
                    _buckets.Clear();
                    Volatile.Write(ref _bucketCount, 0);
                    Volatile.Write(ref _currentWindow, nowWindow);
                }
            }
        }
    }
}
