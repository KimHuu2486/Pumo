// Purpose: Share client address normalization across rate limiting and Identity verification.
using System.Net.Sockets;
using Microsoft.AspNetCore.Http;

namespace Pumo.BuildingBlocks.Web;

/// <summary>Groups remote addresses into client partitions after trusted proxy processing.</summary>
public static class ClientIpPartition
{
    /// <summary>Returns the IPv4 address, IPv6 /48 prefix, or the unknown-client partition.</summary>
    public static string ResolveClientIpPartitionKey(HttpContext context)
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
            return $"v6:{Convert.ToHexString(bytes.AsSpan(0, 6))}";
        }

        return remoteIp.ToString();
    }
}
