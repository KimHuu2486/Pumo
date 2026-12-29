// Purpose: Let the model choose allowlisted tools within fixed limits and accept only answers built from their figures.
using System.Diagnostics;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using Pumo.Ledger;
using Pumo.Planning;
using Pumo.Recurring;

namespace Pumo.Pumi;

/// <summary>Runs one bounded agent turn. The backend owns tools, limits, figures and verification.</summary>
public sealed partial class PumiAgentLoop(IPumiAgentStep agent, IPumiTextRecognizer localRecognizer, IPumiToolAudit? audit = null)
{
    internal const int MaxRounds = 3;
    internal const int MaxCallsPerRound = 4;
    private const int MaxArgumentLength = 2000;
    private static readonly TimeSpan TurnLimit = TimeSpan.FromMilliseconds(8500);
    private static readonly JsonSerializerOptions ResultJson = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    /// <summary>Recognizer that never calls a model, used when the agent has already spent the time budget.</summary>
    internal IPumiTextRecognizer LocalRecognizer => localRecognizer;

    /// <summary>Outcome of one turn.</summary>
    /// <param name="Handover">The user wants to record a transaction.</param>
    /// <param name="Kind">Interaction kind of the main tool.</param>
    /// <param name="Response">Template response of the main tool, or a conversational reply.</param>
    /// <param name="Narration">Verified text replacing the template.</param>
    internal sealed record Turn(
        bool Handover, PumiInteractionKind Kind = PumiInteractionKind.Clarify,
        PumiAssistantResponse? Response = null, string? Narration = null)
    {
        internal static readonly Turn Failed = new(false);
        internal int? RetryAfterSeconds { get; init; }
    }

    /// <summary>Returns a verified answer, the last useful template, a hand-over or a failed turn.</summary>
    internal async Task<Turn> RunAsync(
        PumiToolScope scope,
        IReadOnlyList<PumiInteraction> earlierTurns,
        string question,
        ILedgerQueryFacade ledger,
        IPlanningQueryFacade planning,
        TimeProvider clock,
        PumiStyle? style,
        CancellationToken ct,
        IRecurringQueryFacade? recurring = null)
    {
        var started = Stopwatch.GetTimestamp();
        var names = scope.Sources.Select(w => w.Name)
            .Concat(scope.Purposes.Select(p => p.Name))
            .Concat(scope.Goals.Select(g => g.Name))
            .ToArray();
        var sheet = new PumiFactSheet(names);
        var toolbox = new PumiToolbox(scope, ledger, planning, clock, sheet, audit, question: question, recurring: recurring);
        var history = PumiConversationContext.History(earlierTurns, names);
        var messages = new List<PumiAgentMessage> { new("user", question) };
        PumiToolResult? fresh = null;
        PumiToolResult? main = null;
        var corrected = false;

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TurnLimit);
        try
        {
            PumiAgentMessage? snapshot = null;
            if (!IsSmallTalk(question))
            {
                var snapshotStarted = Stopwatch.GetTimestamp();
                var silent = new PumiToolbox(scope, ledger, planning, clock, sheet);
                var noArguments = JsonSerializer.SerializeToElement(new { });
                List<PumiToolResult> results = [await silent.RunAsync("get_budget_status", noArguments, limit.Token)];
                if (scope.Forecast)
                {
                    results.Add(await silent.RunAsync(PumiToolbox.ForecastTool, noArguments, limit.Token));
                }

                fresh = results.LastOrDefault(r => r is { Response: not null, Rows: > 0 });
                snapshot = fresh is null ? null : PumiConversationContext.Snapshot(results.Where(r => r.Response is not null));
                audit?.Record(new PumiToolAudit(
                    "snapshot", [], (long)Stopwatch.GetElapsedTime(snapshotStarted).TotalMilliseconds, fresh?.Rows ?? 0, results[^1].Outcome));
            }

            for (var round = 0; round <= MaxRounds; round++)
            {
                // After the last round the model gets no tools and must answer from the collected figures.
                if (PumiConversationContext.Fit(history, snapshot, messages) is not { } context)
                {
                    audit?.Record(new PumiToolAudit("context", [], 0, 0, "too_large"));
                    break;
                }

                var step = await agent.StepAsync(
                    new PumiAgentStepRequest(scope.Today, context, round < MaxRounds ? toolbox.Available : [], style),
                    TurnLimit - Stopwatch.GetElapsedTime(started), limit.Token);
                if (step.ToolCalls.Count == 0)
                {
                    var draft = PumiConversationContext.WithoutEcho(step.Text);
                    var answer = sheet.Render(draft, out var problem);
                    if (problem is not null)
                    {
                        audit?.Record(new PumiToolAudit("answer", [], 0, 0, $"rejected_{problem.Code}"));
                    }

                    if (answer is not null || corrected || round == MaxRounds)
                    {
                        return Finish(answer, main ?? (PumiFactSheet.HasCitation(draft) ? OnlyMentioned(fresh, draft) : null));
                    }

                    // One chance to fix a rejected answer within the same limits. The draft is never shown.
                    corrected = true;
                    messages.Add(new PumiAgentMessage("assistant", string.IsNullOrWhiteSpace(draft) ? "(trống)" : draft));
                    messages.Add(new PumiAgentMessage("user", $"Pumo từ chối câu trả lời trên. {problem?.Message} Hãy viết lại cho đúng, không xin lỗi và không nhắc đến việc viết lại."));
                    continue;
                }

                if (round == MaxRounds)
                {
                    break;
                }

                var completed = new List<PumiAgentCall>();
                foreach (var call in step.ToolCalls)
                {
                    // Facades share one DbContext, so calls of a round run one after another.
                    var result = completed.Count >= MaxCallsPerRound || call.Arguments.GetRawText().Length > MaxArgumentLength
                        ? new PumiToolResult("limit", [], ["Đã đạt giới hạn tra cứu của lượt này."], 0)
                        : await toolbox.RunAsync(call.Name, call.Arguments, limit.Token);
                    if (result.Outcome == PumiToolResult.Handover)
                    {
                        return new Turn(true);
                    }

                    // The model's original scope or metric was incomplete. Use the verified card directly.
                    if (result.UseVerifiedAnswer && result.Response is not null)
                    {
                        return Finish(null, result);
                    }

                    main = result.Response is null ? main : result;
                    completed.Add(call with
                    {
                        Result = JsonSerializer.SerializeToElement(
                            new { status = result.Outcome, facts = result.Facts, notes = result.Notes }, ResultJson)
                    });
                }

                messages.Add(new PumiAgentMessage("tool", Calls: completed));
            }
        }
        catch (PumiProviderBusyException busy) when (!ct.IsCancellationRequested)
        {
            return Finish(null, main) with { RetryAfterSeconds = busy.RetryAfterSeconds };
        }
        catch (Exception error) when (!ct.IsCancellationRequested && error is HttpRequestException or OperationCanceledException)
        {
            ct.ThrowIfCancellationRequested();
        }

        return Finish(null, main);
    }

    // The snapshot covers every purpose, so its card keeps only those named in the answer.
    private static PumiToolResult? OnlyMentioned(PumiToolResult? fresh, string? answer)
    {
        if (answer is null || fresh?.Response is not { Answer: { } payload } response)
        {
            return null;
        }

        var wallets = payload.Wallets.Where(w => answer.Contains(w.Name, StringComparison.OrdinalIgnoreCase)).ToArray();
        var forecasts = payload.Forecasts?.Where(f => wallets.Any(w => w.WalletId == f.PurposeId)).ToArray();
        return fresh with { Response = response with { Answer = payload with { Wallets = wallets, Forecasts = forecasts } } };
    }

    private static Turn Finish(string? answer, PumiToolResult? main) => (answer, main) switch
    {
        (_, { Kind: { } kind, Response: { } response }) => new Turn(false, kind, response, answer ?? main.Fallback),
        ({ } text, _) => new Turn(false, Response: PumiMessageFormatter.BuildClarifyResponse(text, [], [], [], [])),
        _ => Turn.Failed
    };

    private static bool IsSmallTalk(string question) =>
        SmallTalkPattern().IsMatch(question.Trim());

    [GeneratedRegex(
        @"^(?:(?:xin\s+)?chào(?:\s+(?:pumi|cậu|bạn|em|ad|bot))?|hello|hi|hey|cảm\s+ơn(?:\s+(?:pumi|nhiều|bạn|cậu))?|thanks?(?:\s+you)?|(?:bạn|pumi|cậu|em)\s+(?:làm|giúp)\s+được\s+gì(?:\s+(?:cho\s+tôi|cho\s+mình|vậy|ạ|nhỉ))?|hướng\s+dẫn(?:\s+sử\s+dụng)?|help)[!.?\s]*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
        250)]
    private static partial Regex SmallTalkPattern();
}
