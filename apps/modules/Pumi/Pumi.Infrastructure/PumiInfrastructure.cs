// Purpose: Implement EF Core persistence, heuristic NLP recognizer adapter and DI registration for Pumi.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using Pumo.BuildingBlocks.Infrastructure;

namespace Pumo.Pumi;

/// <summary>EF Core DbContext owning the 'pumi' PostgreSQL schema.</summary>
public sealed class PumiDbContext(
    DbContextOptions<PumiDbContext> options,
    ScopedDatabaseSession? session = null) : ModuleDbContext(options, session)
{
    /// <summary>Transaction drafts table.</summary>
    public DbSet<Draft> Drafts => Set<Draft>();

    /// <summary>Assistant interactions table.</summary>
    public DbSet<PumiInteraction> Interactions => Set<PumiInteraction>();

    /// <summary>Wording choices, one row per user.</summary>
    public DbSet<PumiPreference> Preferences => Set<PumiPreference>();

    /// <inheritdoc />
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("pumi");
        var draft = modelBuilder.Entity<Draft>().ToTable("drafts");
        draft.HasIndex(x => new { x.UserId, x.RequestId }).IsUnique();
        draft.HasIndex(x => x.TransactionId).IsUnique();
        draft.HasIndex(x => new { x.UserId, x.BusinessDate });

        var interaction = modelBuilder.Entity<PumiInteraction>().ToTable("interactions");
        interaction.Property(x => x.Kind)
            .HasConversion(kind => PumiInteractionKindCodes.Format(kind), code => PumiInteractionKindCodes.Parse(code));
        interaction.HasIndex(x => new { x.UserId, x.RequestId }).IsUnique();
        interaction.HasIndex(x => new { x.UserId, x.BusinessDate });
        interaction.HasIndex(x => new { x.UserId, x.ConversationId, x.CreatedAt });

        var preference = modelBuilder.Entity<PumiPreference>().ToTable("preferences");
        preference.HasKey(x => x.UserId);
        preference.Property(x => x.UserId).ValueGeneratedNever();
        preference.Property(x => x.Address).HasMaxLength(20);
        preference.Property(x => x.Length).HasMaxLength(20);
        preference.Property(x => x.Nudge).HasMaxLength(20);
    }
}

/// <summary>EF Core implementation of <see cref="IDraftStore"/> covering drafts and assistant interactions.</summary>
internal sealed class EfDraftStore(PumiDbContext db) : IDraftStore
{
    public Task<Draft?> FindDraftAsync(Guid userId, Guid draftId, CancellationToken ct) =>
        db.Drafts.SingleOrDefaultAsync(x => x.Id == draftId && x.UserId == userId, ct);

    public Task<Draft?> FindDraftByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
        db.Drafts.SingleOrDefaultAsync(x => x.UserId == userId && x.RequestId == requestId, ct);

    public Task<int> CountDraftsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
        db.Drafts.CountAsync(x => x.UserId == userId && x.BusinessDate == businessDate, ct);

    public Task AddDraftAsync(Draft draft, CancellationToken ct)
    {
        db.Drafts.Add(draft);
        return Task.CompletedTask;
    }

    public Task<PumiInteraction?> FindInteractionByRequestAsync(Guid userId, Guid requestId, CancellationToken ct) =>
        db.Interactions.SingleOrDefaultAsync(x => x.UserId == userId && x.RequestId == requestId, ct);

    public Task<int> CountInteractionsOnDateAsync(Guid userId, DateOnly businessDate, CancellationToken ct) =>
        db.Interactions.CountAsync(x => x.UserId == userId && x.BusinessDate == businessDate, ct);

    public Task AddInteractionAsync(PumiInteraction interaction, CancellationToken ct)
    {
        db.Interactions.Add(interaction);
        return Task.CompletedTask;
    }

    public async Task<IReadOnlyList<PumiInteraction>> ListConversationAsync(
        Guid userId, Guid conversationId, DateTimeOffset since, int take, CancellationToken ct)
    {
        var turns = await db.Interactions.AsNoTracking()
            .Where(x => x.UserId == userId && x.ConversationId == conversationId && x.CreatedAt >= since)
            .OrderByDescending(x => x.CreatedAt)
            .Take(take)
            .ToListAsync(ct);
        turns.Reverse();
        return turns;
    }

    public Task ForgetConversationAsync(Guid userId, Guid conversationId, CancellationToken ct) =>
        db.Interactions.Where(x => x.UserId == userId && x.ConversationId == conversationId)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.ConversationId, (Guid?)null), ct);

    public Task<PumiStyle?> FindStyleAsync(Guid userId, CancellationToken ct) =>
        db.Preferences.AsNoTracking().Where(x => x.UserId == userId)
            .Select(x => new PumiStyle(x.Address, x.Length, x.Emoji, x.Nudge))
            .SingleOrDefaultAsync(ct);

    public Task SaveStyleAsync(Guid userId, PumiStyle style, CancellationToken ct) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.preferences ("UserId", "Address", "Length", "Emoji", "Nudge")
            VALUES ({userId}, {style.Address}, {style.Length}, {style.Emoji}, {style.Nudge})
            ON CONFLICT ("UserId") DO UPDATE
            SET "Address" = EXCLUDED."Address", "Length" = EXCLUDED."Length",
                "Emoji" = EXCLUDED."Emoji", "Nudge" = EXCLUDED."Nudge"
            """, ct);

    public Task SaveChangesAsync(CancellationToken ct) => db.SaveChangesAsync(ct);
}

/// <summary>Default local deterministic Vietnamese text recognizer adapter.</summary>
public sealed class LocalHeuristicTextRecognizer : IPumiTextRecognizer
{
    /// <inheritdoc />
    public Task<(long? AmountVnd, bool? IsExpense)> RecognizeAsync(string text, CancellationToken ct = default) =>
        Task.FromResult(TransactionTextParser.Parse(text));
}

/// <summary>DI registration entry point for the Pumi bounded context.</summary>
public static class PumiModule
{
    /// <summary>Choose the recognition adapter independently for each port at startup.</summary>
    public static IServiceCollection AddPumiModule(this IServiceCollection services, string? geminiKey = null,
        string? model = null, PythonAgentOptions? agent = null, PumiFeatureOptions? features = null)
    {
        services.AddModuleDbContext<PumiDbContext>("pumi");
        services.AddScoped<IDraftStore, EfDraftStore>();
        services.AddSingleton(features ?? new PumiFeatureOptions());
        services.AddScoped<PumiInsightService>();
        services.AddScoped<PumiStreakService>();
        services.AddScoped<PumiStyleService>();
        if (features?.ForecastNotices == true)
        {
            services.AddScoped<PumiForecastNotifier>();
            services.AddHostedService<PumiForecastWorker>();
        }
        agent ??= new PythonAgentOptions();
        if (agent.Text || agent.Interpret || agent.Receipt || agent.Narrate || agent.Loop)
        {
            agent.Register(services);
        }

        if (string.IsNullOrWhiteSpace(geminiKey))
        {
            if (!agent.Text)
                services.AddSingleton<IPumiTextRecognizer, LocalHeuristicTextRecognizer>();
        }
        else if (!agent.Text || !agent.Interpret || !agent.Receipt)
        {
            if (string.IsNullOrWhiteSpace(model))
            {
                throw new InvalidOperationException("Cần cấu hình Pumi:GeminiModel khi bật Gemini.");
            }

            var trimmedModel = model.Trim();
            var trimmedKey = geminiKey.Trim();
            services.AddHttpClient<GeminiRecognizer>(client =>
            {
                client.BaseAddress = new Uri($"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(trimmedModel)}:generateContent");
                client.DefaultRequestHeaders.Add("x-goog-api-key", trimmedKey);
                client.DefaultRequestHeaders.UserAgent.ParseAdd("Pumo-Api/1.0");
                client.Timeout = Timeout.InfiniteTimeSpan;
            }).AddStandardResilienceHandler(options =>
            {
                options.AttemptTimeout.Timeout = TimeSpan.FromSeconds(20);
                options.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(20);
                options.CircuitBreaker.SamplingDuration = TimeSpan.FromSeconds(45);
                // Non-idempotent billable AI POST: fail fast and let the caller retry with the same requestId.
                options.Retry.ShouldHandle = _ => ValueTask.FromResult(false);
            });
            if (!agent.Text)
                services.AddScoped<IPumiTextRecognizer>(sp => sp.GetRequiredService<GeminiRecognizer>());
            if (!agent.Receipt)
                services.AddScoped<IReceiptRecognizer>(sp => sp.GetRequiredService<GeminiRecognizer>());
            if (!agent.Interpret)
                services.AddScoped<IPumiAssistantAi>(sp => sp.GetRequiredService<GeminiRecognizer>());
        }

        services.AddScoped<DraftService>();
        services.AddScoped<DraftWorkflow>();
        if (string.IsNullOrWhiteSpace(geminiKey) && agent.Text && !agent.Interpret)
        {
            // Local chat also parses transactions. Enabling only drafts/text must not send chat to Python.
            services.AddScoped(sp => ActivatorUtilities.CreateInstance<PumiAssistantService>(
                sp, new LocalHeuristicTextRecognizer(), sp.GetRequiredService<PumiFeatureOptions>()));
        }
        else
        {
            services.AddScoped<PumiAssistantService>();
        }
        return services;
    }
}
