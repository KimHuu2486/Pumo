// Purpose: Define the tool boundary, agent step port and content-free audit record for the Pumi agent.
using System.Text.Json;

namespace Pumo.Pumi;

/// <summary>One read-only parameter accepted by a Pumi tool.</summary>
public sealed record PumiToolParameter(string Name, string Type, string Description, bool Required = false);

/// <summary>Public description of an allowlisted tool.</summary>
public sealed record PumiToolDefinition(string Name, string Description, IReadOnlyList<PumiToolParameter> Parameters);

/// <summary>One tool call requested by the model, echoed back with its result on the next step.</summary>
/// <param name="Id">Identifier unique within the turn.</param>
/// <param name="Name">Requested tool name.</param>
/// <param name="Arguments">Unverified arguments.</param>
/// <param name="Signature">Opaque provider value that must return unchanged with the call.</param>
/// <param name="Result">Tool output, set by the backend.</param>
public sealed record PumiAgentCall(string Id, string Name, JsonElement Arguments, string? Signature, JsonElement? Result = null);

/// <summary>One message of the current model context.</summary>
/// <param name="Role">user, assistant or tool.</param>
/// <param name="Text">Content of a user or assistant message.</param>
/// <param name="Calls">Completed calls of a tool message.</param>
public sealed record PumiAgentMessage(string Role, string? Text = null, IReadOnlyList<PumiAgentCall>? Calls = null);

/// <summary>Input of one stateless model step. An empty tool list forces a final answer.</summary>
public sealed record PumiAgentStepRequest(
    DateOnly Today, IReadOnlyList<PumiAgentMessage> Messages, IReadOnlyList<PumiToolDefinition> Tools,
    PumiStyle? Style = null);

/// <summary>Tool calls to run, or the unverified final text.</summary>
public sealed record PumiAgentStepResult(IReadOnlyList<PumiAgentCall> ToolCalls, string? Text);

/// <summary>Port for one stateless function-calling request.</summary>
public interface IPumiAgentStep
{
    /// <summary>Runs one model step without storing content.</summary>
    Task<PumiAgentStepResult> StepAsync(PumiAgentStepRequest request, TimeSpan limit, CancellationToken ct);
}

/// <summary>Facts about one tool call that contain no argument values, question text or figures.</summary>
public sealed record PumiToolAudit(string Tool, IReadOnlyList<string> Arguments, long DurationMs, int Rows, string Outcome);

/// <summary>Receives one record per attempted tool call.</summary>
public interface IPumiToolAudit
{
    /// <summary>Stores or logs the content-free record.</summary>
    void Record(PumiToolAudit audit);
}

/// <summary>A figure the model may cite only by its identifier.</summary>
internal sealed record PumiFact(string Id, string Label, string Value);

/// <summary>Bounded result of one tool call.</summary>
internal sealed record PumiToolResult(
    string Outcome,
    IReadOnlyList<PumiFact> Facts,
    IReadOnlyList<string> Notes,
    int Rows,
    PumiInteractionKind? Kind = null,
    PumiAssistantResponse? Response = null,
    string? Fallback = null)
{
    internal const string Ok = "ok";
    internal const string Handover = "handover";
    internal bool UseVerifiedAnswer { get; init; }
}
