// Purpose: Log Pumi tool calls without argument values, question text or figures.
using Microsoft.Extensions.Logging;

namespace Pumo.Pumi;

/// <summary>Writes one content-free line per tool call.</summary>
internal sealed class PumiToolAuditLog(ILogger<PumiToolAuditLog>? logger = null) : IPumiToolAudit
{
    /// <inheritdoc />
    public void Record(PumiToolAudit audit)
    {
        if (logger?.IsEnabled(LogLevel.Information) == true)
        {
            logger.LogInformation(
                "Pumi tool {Tool} ({Arguments}) finished as {Outcome} in {DurationMs} ms with {Rows} rows",
                audit.Tool, string.Join(',', audit.Arguments), audit.Outcome, audit.DurationMs, audit.Rows);
        }
    }
}
