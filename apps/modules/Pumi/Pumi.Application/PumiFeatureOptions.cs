// Purpose: Configure opt-in Pumi assistant features.
namespace Pumo.Pumi;

/// <summary>Optional assistant features, disabled by default.</summary>
public sealed class PumiFeatureOptions
{
    /// <summary>Include purpose spending forecasts in balance and budget answers.</summary>
    public bool Forecast { get; init; }

    /// <summary>Publish daily forecast warnings to the notification center.</summary>
    public bool ForecastNotices { get; init; }

    /// <summary>Send a chart or diagram with answers that have figures to show.</summary>
    public bool Visuals { get; init; }

    /// <summary>Let the agent propose an editable budget. Nothing is saved until the user confirms.</summary>
    public bool Planning { get; init; }

    /// <summary>Count consecutive days with a recorded transaction.</summary>
    public bool Streak { get; init; }
}
