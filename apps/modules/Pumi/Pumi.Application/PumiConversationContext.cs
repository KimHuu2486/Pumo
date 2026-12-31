// Purpose: Build the bounded model context of one turn from fresh figures, recent turns and the question.
using System.Globalization;
using System.Text.Json.Nodes;

namespace Pumo.Pumi;

/// <summary>Turns saved interactions into short messages. Old figures are hidden so the model must use fresh ones.</summary>
internal static class PumiConversationContext
{
    /// <summary>Turns older than this are never read again.</summary>
    internal static readonly TimeSpan Lifetime = TimeSpan.FromDays(7);
    internal const int MaxTurns = 20;
    internal const int RecentTurns = 6;

    /// <summary>About 8000 tokens at two characters per token, less the fixed rules and tool descriptions.</summary>
    internal const int MaxCharacters = 12_000;
    internal const string StaleFigure = "[số cũ]";
    internal const string SnapshotTitle = "Số liệu Pumo vừa tính:";
    private const int MaxAnswerLength = 400;
    private const int MaxTopicLength = 80;

    /// <summary>Returns the recent turns verbatim, after one line listing the topics of older turns.</summary>
    internal static List<PumiAgentMessage> History(IReadOnlyList<PumiInteraction> oldestFirst, IReadOnlyCollection<string> ownNames)
    {
        var messages = new List<PumiAgentMessage>();
        var older = oldestFirst.SkipLast(RecentTurns).Select(turn => Cut(turn.PromptText, MaxTopicLength)).ToArray();
        if (older.Length > 0)
        {
            messages.Add(new("user", $"Trước đó người dùng đã hỏi: {string.Join("; ", older)}."));
        }

        foreach (var turn in oldestFirst.TakeLast(RecentTurns))
        {
            messages.Add(new("user", turn.PromptText));
            messages.Add(new("assistant", Cut(PumiNarration.ReplaceFigures(AnswerOf(turn), ownNames, _ => StaleFigure), MaxAnswerLength)));
        }

        return messages;
    }

    /// <summary>Lists fresh figures with their identifiers so simple questions need no tool call.</summary>
    internal static PumiAgentMessage Snapshot(IEnumerable<PumiToolResult> results)
    {
        var parts = results.ToArray();
        var lines = parts.SelectMany(r => r.Facts).DistinctBy(f => f.Id).Select(f => $"{f.Id} | {f.Label} | {f.Value}")
            .Concat(parts.SelectMany(r => r.Notes).Distinct());
        return new("user", $"{SnapshotTitle}\n{string.Join('\n', lines)}");
    }

    /// <summary>Removes a copy of the figure list that the model may put before its answer.</summary>
    internal static string? WithoutEcho(string? text) => text is null || !text.Contains(SnapshotTitle, StringComparison.Ordinal)
        ? text
        : string.Join('\n', text.Split('\n').Where(line =>
            line.Trim() != SnapshotTitle && line.Count(c => c == '|') < 2)).Replace(SnapshotTitle, "", StringComparison.Ordinal).Trim() is { Length: > 0 } rest
            ? char.ToUpper(rest[0], CultureInfo.InvariantCulture) + rest[1..]
            : "";

    /// <summary>Drops the oldest turns first and the snapshot next. Returns null when the current turn alone is too large.</summary>
    internal static List<PumiAgentMessage>? Fit(
        List<PumiAgentMessage> history, PumiAgentMessage? snapshot, IReadOnlyList<PumiAgentMessage> current)
    {
        var room = MaxCharacters - current.Sum(Size);
        if (room < 0)
        {
            return null;
        }

        var result = new List<PumiAgentMessage>();
        if (snapshot is not null && Size(snapshot) <= room)
        {
            room -= Size(snapshot);
            result.Add(snapshot);
        }

        var first = history.Count;
        while (first > 0)
        {
            // A question and its answer stay together.
            var from = history[first - 1].Role == "assistant" ? first - 2 : first - 1;
            var size = history[from..first].Sum(Size);
            if (size > room)
            {
                break;
            }

            room -= size;
            first = from;
        }

        result.AddRange(history[first..]);
        result.AddRange(current);
        return result;
    }

    private static int Size(PumiAgentMessage message) =>
        (message.Text?.Length ?? 0) +
        (message.Calls?.Sum(c => c.Name.Length + c.Arguments.GetRawText().Length + (c.Result?.GetRawText().Length ?? 0)) ?? 0);

    private static string AnswerOf(PumiInteraction turn)
    {
        var stored = JsonNode.Parse(turn.ResponseJson);
        var narration = (string?)stored?[PumiAssistantService.NarrationField];
        if (!string.IsNullOrWhiteSpace(narration))
        {
            return narration;
        }
        var message = (string?)stored?["message"];
        return !string.IsNullOrWhiteSpace(message) ? message : "Không có câu trả lời.";
    }

    private static string Cut(string text, int length) => text.Length <= length ? text : $"{text[..length].TrimEnd()}…";
}
