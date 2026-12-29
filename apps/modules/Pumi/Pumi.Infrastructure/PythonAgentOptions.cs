// Purpose: Configure opt-in recognition ports and isolate the internal service credential.
using System.Security.Cryptography.X509Certificates;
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
    /// <summary>Rephrase computed answers after their figures are replaced by placeholders.</summary>
    public bool Narrate { get; init; }
    /// <summary>Let the model choose backend tools to answer open questions.</summary>
    public bool Loop { get; init; }
    /// <summary>Internal service origin. Plain HTTP is allowed on loopback only.</summary>
    public string? BaseUrl { get; init; }
    /// <summary>Service credential from the deployment secret store.</summary>
    public string? ServiceToken { get; init; }
    /// <summary>Optional PEM root bundle for the private Agent only. Hostname validation remains enabled.</summary>
    public string? TrustedCaFile { get; init; }
    /// <summary>Time left for recognition from request start, reserving 500 ms by default.</summary>
    public int BudgetMs { get; init; } = 4500;

    /// <summary>Optional receipt-only deadline from request start, capped at ten seconds.</summary>
    public int? ReceiptBudgetMs { get; init; }

    /// <summary>Optional agent-step deadline from request start, capped at ten seconds.</summary>
    public int? StepBudgetMs { get; init; }

    internal void Register(IServiceCollection services)
    {
        if (!Uri.TryCreate(BaseUrl, UriKind.Absolute, out var origin) ||
            !(origin.Scheme == Uri.UriSchemeHttps || (origin.Scheme == Uri.UriSchemeHttp && origin.IsLoopback)) ||
            origin.UserInfo.Length != 0 || origin.PathAndQuery != "/" || origin.Fragment.Length != 0 ||
            string.IsNullOrEmpty(ServiceToken) || ServiceToken.Any(c => c is < '!' or > '~') ||
            BudgetMs is <= 0 or >= 5000 || ReceiptBudgetMs is <= 0 or > 10_000 || StepBudgetMs is <= 0 or > 10_000)
        {
            throw new InvalidOperationException("Invalid Pumi:Agent BaseUrl, ServiceToken, BudgetMs or ReceiptBudgetMs.");
        }

        X509ChainPolicy? policy = null;
        if (!string.IsNullOrWhiteSpace(TrustedCaFile))
        {
            if (origin.Scheme != Uri.UriSchemeHttps)
                throw new InvalidOperationException("Pumi private CA requires HTTPS.");
            // Private CA has no public CRL. Use short-lived leaves and rotate the bundle on revocation.
            policy = new X509ChainPolicy
            {
                TrustMode = X509ChainTrustMode.CustomRootTrust,
                RevocationMode = X509RevocationMode.NoCheck,
                DisableCertificateDownloads = true
            };
            policy.ApplicationPolicy.Add(new System.Security.Cryptography.Oid("1.3.6.1.5.5.7.3.1"));
            var roots = policy.CustomTrustStore;
            roots.ImportFromPemFile(TrustedCaFile);
            if (roots.Count == 0)
                throw new InvalidOperationException("Empty Pumi private CA bundle.");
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
            ActivityHeadersPropagator = null,
            SslOptions = { CertificateChainPolicy = policy?.Clone() }
        }).RemoveAllLoggers();

        if (Interpret)
            services.AddScoped<IPumiAssistantAi>(sp => sp.GetRequiredService<PythonAgentClient>());
        if (Text)
            services.AddScoped<IPumiTextRecognizer>(sp => sp.GetRequiredService<PythonAgentClient>());
        if (Narrate)
            services.AddScoped<IPumiNarrator>(sp => sp.GetRequiredService<PythonAgentClient>());
        if (Loop)
        {
            services.AddSingleton<IPumiToolAudit, PumiToolAuditLog>();
            services.AddScoped<IPumiAgentStep>(sp => sp.GetRequiredService<PythonAgentClient>());
            services.AddScoped(sp => new PumiAgentLoop(
                sp.GetRequiredService<IPumiAgentStep>(), new LocalHeuristicTextRecognizer(), sp.GetService<IPumiToolAudit>()));
        }
        if (Receipt)
            services.AddScoped<IReceiptRecognizer>(sp => sp.GetRequiredService<PythonAgentClient>());
    }
}
