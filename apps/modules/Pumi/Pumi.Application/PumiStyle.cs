// Purpose: Let each user pick how Pumi talks from fixed options, so no free text reaches the prompt.
namespace Pumo.Pumi;

/// <summary>Fixed wording choices of one user.</summary>
/// <param name="Address">minh-ban or to-cau.</param>
/// <param name="Length">short, medium or detailed.</param>
/// <param name="Emoji">Allow one emoji per answer.</param>
/// <param name="Nudge">gentle or direct warnings.</param>
public sealed record PumiStyle(string Address = "minh-ban", string Length = "medium", bool Emoji = false, string Nudge = "gentle")
{
    internal bool IsValid =>
        Address is "minh-ban" or "to-cau" && Length is "short" or "medium" or "detailed" && Nudge is "gentle" or "direct";
}

/// <summary>Current choices, and whether answers can follow them.</summary>
public sealed record PumiStyleSettings(bool Enabled, PumiStyle Style);

/// <summary>Reads and saves the owner's wording choices.</summary>
public sealed class PumiStyleService(IDraftStore store, PumiAgentLoop? agentLoop = null)
{
    /// <summary>Returns the owner's choices or the defaults.</summary>
    public async Task<PumiStyleSettings> ReadAsync(Guid userId, CancellationToken ct = default) =>
        new(agentLoop is not null, agentLoop is null ? new() : await store.FindStyleAsync(userId, ct) ?? new());

    /// <summary>Replaces the owner's choices.</summary>
    public async Task<PumiStyleSettings> SaveAsync(Guid userId, PumiStyle style, CancellationToken ct = default)
    {
        if (!style.IsValid)
        {
            throw new DraftRuleException("Lựa chọn giọng văn không hợp lệ.");
        }

        await store.SaveStyleAsync(userId, style, ct);
        return new(agentLoop is not null, style);
    }
}
