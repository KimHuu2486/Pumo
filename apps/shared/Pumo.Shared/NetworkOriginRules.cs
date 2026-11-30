// Purpose: Share local loopback and RFC-1918 private LAN origin checks across host CORS and OAuth callback validation.
using System.Net;
using System.Net.Sockets;

namespace Pumo.Shared;

/// <summary>Network origin classification helpers for local development allowlists.</summary>
public static class NetworkOriginRules
{
    /// <summary>Returns true when the URI host is loopback (<c>localhost</c> / <c>127.0.0.1</c>) or an IPv4 RFC-1918 private LAN address.</summary>
    public static bool IsLoopbackOrPrivateLan(Uri uri)
    {
        ArgumentNullException.ThrowIfNull(uri);
        if (uri.Host is "localhost" or "127.0.0.1")
        {
            return true;
        }

        if (IPAddress.TryParse(uri.Host, out var hostIp) && hostIp.AddressFamily == AddressFamily.InterNetwork)
        {
            var bytes = hostIp.GetAddressBytes();
            return bytes[0] == 10 ||
                   (bytes[0] == 192 && bytes[1] == 168) ||
                   (bytes[0] == 172 && bytes[1] is >= 16 and <= 31);
        }

        return false;
    }
}
