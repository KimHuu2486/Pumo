// Purpose: Read bounded error body excerpts from failed upstream HTTP responses without throwing on stream failures.
namespace Pumo.BuildingBlocks.Infrastructure;

/// <summary>Safe bounded error excerpt reader for external HTTP client adapters.</summary>
public static class HttpResponseErrorReader
{
    /// <summary>Returns <c>": &lt;body&gt;"</c> truncated to <paramref name="maxLength"/> characters, or <c>"."</c> when empty or unreadable.</summary>
    public static async Task<string> ReadExcerptAsync(
        HttpResponseMessage response,
        CancellationToken ct = default,
        int maxLength = 300)
    {
        ArgumentNullException.ThrowIfNull(response);
        try
        {
            var body = (await response.Content.ReadAsStringAsync(ct)).Trim();
            return string.IsNullOrEmpty(body)
                ? "."
                : $": {(body.Length <= maxLength ? body : body[..maxLength])}";
        }
        catch
        {
            return ".";
        }
    }
}
