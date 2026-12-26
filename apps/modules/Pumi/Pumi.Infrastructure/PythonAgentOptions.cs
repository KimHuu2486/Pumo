// Purpose: Configure opt-in recognition ports and isolate the internal service credential.
using Microsoft.Extensions.DependencyInjection;

namespace Pumo.Pumi;

/// <summary>Startup settings from Pumi:Agent. All operations default to the existing providers.</summary>
public sealed class PythonAgentOptions
{
    /// <summary>Delegate assistant interpretation.</summary>
    public bool Interpret { get; init; }
    /// <summary>Delegate text draft extraction.</summary>
    public bool Text { get; init; }
    /// <summary>Delegate receipt recognition.</summary>
    public bool Receipt { get; init; }
    /// <summary>Internal service origin. Plain HTTP is allowed on loopback only.</summary>
    public string? BaseUrl { get; init; }
    /// <summary>Service credential from the deployment secret store.</summary>
    public string? ServiceToken { get; init; }
    /// <summary>Time left for recognition from request start, reserving 500 ms by default.</summary>
    public int BudgetMs { get; init; } = 4500;

    internal void Register(IServiceCollection services)
    {
        if (!Uri.TryCreate(BaseUrl, UriKind.Absolute, out var origin) ||
            !(origin.Scheme == Uri.UriSchemeHttps || (origin.Scheme == Uri.UriSchemeHttp && origin.IsLoopback)) ||
            origin.UserInfo.Length != 0 || origin.PathAndQuery != "/" || origin.Fragment.Length != 0 ||
            string.IsNullOrEmpty(ServiceToken) || ServiceToken.Any(c => c is < '!' or > '~') ||
            BudgetMs is <= 0 or >= 5000)
        {
            throw new InvalidOperationException("Invalid Pumi:Agent BaseUrl, ServiceToken or BudgetMs.");
        }

        services.AddSingleton(this);
        services.AddHttpClient<PythonAgentClient>(client =>
        {
            client.BaseAddress = origin;
            client.Timeout = Timeout.InfiniteTimeSpan;
            client.MaxResponseContentBufferSize = 64 * 1024;
        }).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            UseProxy = false,
            ActivityHeadersPropagator = null
        }).RemoveAllLoggers();

        if (Interpret)
            services.AddScoped<IPumiAssistantAi>(sp => sp.GetRequiredService<PythonAgentClient>());
        if (Text)
            services.AddScoped<IPumiTextRecognizer>(sp => sp.GetRequiredService<PythonAgentClient>());
        if (Receipt)
            services.AddScoped<IReceiptRecognizer>(sp => sp.GetRequiredService<PythonAgentClient>());
    }
}
