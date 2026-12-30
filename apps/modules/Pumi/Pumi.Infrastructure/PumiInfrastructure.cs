// Purpose: Implement EF Core persistence, heuristic NLP recognizer adapter and DI registration for Pumi.
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Notifications;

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

    /// <summary>Zalo Bot chat pairings, one row per user.</summary>
    public DbSet<ZaloBotLink> ZaloBotLinks => Set<ZaloBotLink>();

    /// <summary>Single-use hashed pairing codes for linking a Zalo chat.</summary>
    public DbSet<ZaloBotLinkCode> ZaloBotLinkCodes => Set<ZaloBotLinkCode>();

    /// <summary>Processed Zalo Bot message IDs for webhook deduplication.</summary>
    public DbSet<ZaloBotProcessedMessage> ZaloBotProcessedMessages => Set<ZaloBotProcessedMessage>();

    /// <summary>Telegram Bot chat pairings, one row per user.</summary>
    public DbSet<TelegramBotLink> TelegramBotLinks => Set<TelegramBotLink>();

    /// <summary>Single-use hashed pairing codes for linking a Telegram chat.</summary>
    public DbSet<TelegramBotLinkCode> TelegramBotLinkCodes => Set<TelegramBotLinkCode>();

    /// <summary>Processed Telegram Bot update IDs for webhook deduplication.</summary>
    public DbSet<TelegramBotProcessedMessage> TelegramBotProcessedMessages => Set<TelegramBotProcessedMessage>();

    /// <summary>Shared group expenses recorded inside Telegram group chats.</summary>
    public DbSet<TelegramGroupExpense> TelegramGroupExpenses => Set<TelegramGroupExpense>();

    /// <summary>Individual debt shares belonging to Telegram group expenses.</summary>
    public DbSet<TelegramGroupExpenseShare> TelegramGroupExpenseShares => Set<TelegramGroupExpenseShare>();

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

        var zaloLink = modelBuilder.Entity<ZaloBotLink>().ToTable("zalo_bot_links");
        zaloLink.HasKey(x => x.UserId);
        zaloLink.Property(x => x.UserId).ValueGeneratedNever();
        zaloLink.Property(x => x.ZaloChatId).HasMaxLength(128).IsRequired();
        zaloLink.Property(x => x.ZaloUserId).HasMaxLength(128).IsRequired();
        zaloLink.Property(x => x.DisplayName).HasMaxLength(200);
        zaloLink.Property(x => x.AlertsEnabled).HasDefaultValue(false);
        zaloLink.HasIndex(x => x.ZaloChatId).IsUnique();
        zaloLink.HasIndex(x => x.ZaloUserId).IsUnique();

        var zaloCode = modelBuilder.Entity<ZaloBotLinkCode>().ToTable("zalo_bot_link_codes");
        zaloCode.HasKey(x => x.UserId);
        zaloCode.Property(x => x.UserId).ValueGeneratedNever();
        zaloCode.Property(x => x.CodeHash).HasMaxLength(64).IsRequired();
        zaloCode.HasIndex(x => x.CodeHash).IsUnique();

        var zaloMsg = modelBuilder.Entity<ZaloBotProcessedMessage>().ToTable("zalo_bot_processed_messages");
        zaloMsg.HasKey(x => x.MessageId);
        zaloMsg.Property(x => x.MessageId).HasMaxLength(160);

        var tgLink = modelBuilder.Entity<TelegramBotLink>().ToTable("telegram_bot_links");
        tgLink.HasKey(x => x.UserId);
        tgLink.Property(x => x.UserId).ValueGeneratedNever();
        tgLink.Property(x => x.TelegramChatId).HasMaxLength(128).IsRequired();
        tgLink.Property(x => x.TelegramUserId).HasMaxLength(128).IsRequired();
        tgLink.Property(x => x.DisplayName).HasMaxLength(200);
        tgLink.Property(x => x.AlertsEnabled).HasDefaultValue(true);
        tgLink.HasIndex(x => x.TelegramChatId).IsUnique();
        tgLink.HasIndex(x => x.TelegramUserId).IsUnique();

        var tgCode = modelBuilder.Entity<TelegramBotLinkCode>().ToTable("telegram_bot_link_codes");
        tgCode.HasKey(x => x.UserId);
        tgCode.Property(x => x.UserId).ValueGeneratedNever();
        tgCode.Property(x => x.CodeHash).HasMaxLength(64).IsRequired();
        tgCode.HasIndex(x => x.CodeHash).IsUnique();

        var tgMsg = modelBuilder.Entity<TelegramBotProcessedMessage>().ToTable("telegram_bot_processed_messages");
        tgMsg.HasKey(x => x.MessageId);
        tgMsg.Property(x => x.MessageId).HasMaxLength(160);

        var tgExpense = modelBuilder.Entity<TelegramGroupExpense>().ToTable("telegram_group_expenses");
        tgExpense.HasKey(x => x.Id);
        tgExpense.Property(x => x.Id).ValueGeneratedNever();
        tgExpense.Property(x => x.TelegramChatId).HasMaxLength(128).IsRequired();
        tgExpense.Property(x => x.MessageDedupKey).HasMaxLength(160);
        tgExpense.Property(x => x.PayerTelegramUserId).HasMaxLength(128).IsRequired();
        tgExpense.Property(x => x.PayerDisplayName).HasMaxLength(200).IsRequired();
        tgExpense.Property(x => x.Description).HasMaxLength(120).IsRequired();
        tgExpense.HasIndex(x => new { x.TelegramChatId, x.CreatedAt });
        tgExpense.HasIndex(x => new { x.TelegramChatId, x.MessageDedupKey }).IsUnique();
        tgExpense.HasMany(x => x.Shares)
            .WithOne()
            .HasForeignKey(s => s.ExpenseId)
            .OnDelete(DeleteBehavior.Cascade);

        var tgShare = modelBuilder.Entity<TelegramGroupExpenseShare>().ToTable("telegram_group_expense_shares");
        tgShare.HasKey(x => x.Id);
        tgShare.Property(x => x.Id).ValueGeneratedNever();
        tgShare.Property(x => x.TelegramChatId).HasMaxLength(128).IsRequired();
        tgShare.Property(x => x.DebtorKey).HasMaxLength(128).IsRequired();
        tgShare.Property(x => x.DebtorDisplayName).HasMaxLength(200).IsRequired();
        tgShare.Property(x => x.SettledByTelegramUserId).HasMaxLength(128);
        tgShare.Property(x => x.SettledByName).HasMaxLength(200);
        tgShare.HasIndex(x => x.ExpenseId);
        tgShare.HasIndex(x => new { x.TelegramChatId, x.PaidAt });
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

/// <summary>EF Core implementation of <see cref="IZaloBotStore"/>.</summary>
internal sealed class EfZaloBotStore(PumiDbContext db) : EfBotDeliveryStore<ZaloBotProcessedMessage>(db), IZaloBotStore
{
    public Task<ZaloBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct) =>
        Db.ZaloBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == userId, ct);

    public Task<ZaloBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct) =>
        Db.ZaloBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.ZaloChatId == chatId, ct);

    public Task<ZaloBotLink?> FindLinkByZaloUserAsync(string zaloUserId, CancellationToken ct) =>
        Db.ZaloBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.ZaloUserId == zaloUserId, ct);

    public Task UpsertLinkAsync(ZaloBotLink link, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.zalo_bot_links ("UserId", "ZaloChatId", "ZaloUserId", "DisplayName", "ConversationId", "PendingDraftId", "LinkedAt", "LastInteractionAt", "AlertsEnabled")
            VALUES ({link.UserId}, {link.ZaloChatId}, {link.ZaloUserId}, {link.DisplayName}, {link.ConversationId}, {link.PendingDraftId}, {link.LinkedAt}, {link.LastInteractionAt}, {link.AlertsEnabled})
            ON CONFLICT ("UserId") DO UPDATE
            SET "ZaloChatId" = EXCLUDED."ZaloChatId",
                "ZaloUserId" = EXCLUDED."ZaloUserId",
                "DisplayName" = EXCLUDED."DisplayName",
                "ConversationId" = EXCLUDED."ConversationId",
                "PendingDraftId" = EXCLUDED."PendingDraftId",
                "LinkedAt" = EXCLUDED."LinkedAt",
                "LastInteractionAt" = EXCLUDED."LastInteractionAt",
                "AlertsEnabled" = EXCLUDED."AlertsEnabled"
            """, ct);

    public async Task<bool> UpdateConversationAsync(ZaloBotLink link, Guid nextConversation, CancellationToken ct) =>
        await Db.ZaloBotLinks.Where(x => x.UserId == link.UserId && x.ZaloChatId == link.ZaloChatId &&
                x.ConversationId == link.ConversationId && x.LinkedAt == link.LinkedAt)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.ConversationId, nextConversation)
                .SetProperty(x => x.PendingDraftId, link.PendingDraftId)
                .SetProperty(x => x.LastInteractionAt, link.LastInteractionAt), ct) == 1;

    public async Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct) =>
        await Db.ZaloBotLinkCodes.Where(x => x.UserId == userId && x.CodeHash == hash && x.ExpiresAt > now)
            .ExecuteDeleteAsync(ct) == 1;

    public Task DeleteLinkAsync(Guid userId, CancellationToken ct) =>
        Db.ZaloBotLinks.Where(x => x.UserId == userId).ExecuteDeleteAsync(ct);

    public Task UpsertLinkCodeAsync(ZaloBotLinkCode code, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.zalo_bot_link_codes ("UserId", "CodeHash", "ExpiresAt", "CreatedAt")
            VALUES ({code.UserId}, {code.CodeHash}, {code.ExpiresAt}, {code.CreatedAt})
            ON CONFLICT ("UserId") DO UPDATE
            SET "CodeHash" = EXCLUDED."CodeHash",
                "ExpiresAt" = EXCLUDED."ExpiresAt",
                "CreatedAt" = EXCLUDED."CreatedAt"
            """, ct);

    public Task<ZaloBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct) =>
        Db.ZaloBotLinkCodes.AsNoTracking().SingleOrDefaultAsync(x => x.CodeHash == codeHash, ct);

    public Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct) =>
        Db.ZaloBotLinkCodes.Where(x => x.UserId == userId).ExecuteDeleteAsync(ct);

    protected override Task<int> InsertAsync(string messageId, Guid lease, DateTimeOffset processedAt, DateTimeOffset until, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.zalo_bot_processed_messages ("MessageId", "ProcessedAt", "LeaseId", "LeaseUntil")
            VALUES ({messageId}, {processedAt}, {lease}, {until})
            ON CONFLICT ("MessageId") DO NOTHING
            """, ct);

    public Task SaveChangesAsync(CancellationToken ct) => Db.SaveChangesAsync(ct);
}

/// <summary>EF Core implementation of <see cref="ITelegramBotStore"/>.</summary>
internal sealed class EfTelegramBotStore(PumiDbContext db) : EfBotDeliveryStore<TelegramBotProcessedMessage>(db), ITelegramBotStore
{
    public Task<TelegramBotLink?> FindLinkByUserAsync(Guid userId, CancellationToken ct) =>
        Db.TelegramBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == userId, ct);

    public Task<TelegramBotLink?> FindLinkByChatAsync(string chatId, CancellationToken ct) =>
        Db.TelegramBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.TelegramChatId == chatId, ct);

    public Task<TelegramBotLink?> FindLinkByTelegramUserAsync(string telegramUserId, CancellationToken ct) =>
        Db.TelegramBotLinks.AsNoTracking().SingleOrDefaultAsync(x => x.TelegramUserId == telegramUserId, ct);

    public Task UpsertLinkAsync(TelegramBotLink link, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.telegram_bot_links ("UserId", "TelegramChatId", "TelegramUserId", "DisplayName", "ConversationId", "PendingDraftId", "LinkedAt", "LastInteractionAt", "AlertsEnabled")
            VALUES ({link.UserId}, {link.TelegramChatId}, {link.TelegramUserId}, {link.DisplayName}, {link.ConversationId}, {link.PendingDraftId}, {link.LinkedAt}, {link.LastInteractionAt}, {link.AlertsEnabled})
            ON CONFLICT ("UserId") DO UPDATE
            SET "TelegramChatId" = EXCLUDED."TelegramChatId",
                "TelegramUserId" = EXCLUDED."TelegramUserId",
                "DisplayName" = EXCLUDED."DisplayName",
                "ConversationId" = EXCLUDED."ConversationId",
                "PendingDraftId" = EXCLUDED."PendingDraftId",
                "LinkedAt" = EXCLUDED."LinkedAt",
                "LastInteractionAt" = EXCLUDED."LastInteractionAt",
                "AlertsEnabled" = EXCLUDED."AlertsEnabled"
            """, ct);

    public async Task<bool> UpdateConversationAsync(TelegramBotLink link, Guid nextConversation, CancellationToken ct) =>
        await Db.TelegramBotLinks.Where(x => x.UserId == link.UserId && x.TelegramChatId == link.TelegramChatId &&
                x.ConversationId == link.ConversationId && x.LinkedAt == link.LinkedAt)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.ConversationId, nextConversation)
                .SetProperty(x => x.PendingDraftId, link.PendingDraftId)
                .SetProperty(x => x.LastInteractionAt, link.LastInteractionAt), ct) == 1;

    public async Task<bool> ConsumeCodeAsync(Guid userId, string hash, DateTimeOffset now, CancellationToken ct) =>
        await Db.TelegramBotLinkCodes.Where(x => x.UserId == userId && x.CodeHash == hash && x.ExpiresAt > now)
            .ExecuteDeleteAsync(ct) == 1;

    public Task DeleteLinkAsync(Guid userId, CancellationToken ct) =>
        Db.TelegramBotLinks.Where(x => x.UserId == userId).ExecuteDeleteAsync(ct);

    public Task UpsertLinkCodeAsync(TelegramBotLinkCode code, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.telegram_bot_link_codes ("UserId", "CodeHash", "ExpiresAt", "CreatedAt")
            VALUES ({code.UserId}, {code.CodeHash}, {code.ExpiresAt}, {code.CreatedAt})
            ON CONFLICT ("UserId") DO UPDATE
            SET "CodeHash" = EXCLUDED."CodeHash",
                "ExpiresAt" = EXCLUDED."ExpiresAt",
                "CreatedAt" = EXCLUDED."CreatedAt"
            """, ct);

    public Task<TelegramBotLinkCode?> FindLinkCodeByHashAsync(string codeHash, CancellationToken ct) =>
        Db.TelegramBotLinkCodes.AsNoTracking().SingleOrDefaultAsync(x => x.CodeHash == codeHash, ct);

    public Task DeleteLinkCodeAsync(Guid userId, CancellationToken ct) =>
        Db.TelegramBotLinkCodes.Where(x => x.UserId == userId).ExecuteDeleteAsync(ct);

    protected override Task<int> InsertAsync(string messageId, Guid lease, DateTimeOffset processedAt, DateTimeOffset until, CancellationToken ct) =>
        Db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO pumi.telegram_bot_processed_messages ("MessageId", "ProcessedAt", "LeaseId", "LeaseUntil")
            VALUES ({messageId}, {processedAt}, {lease}, {until})
            ON CONFLICT ("MessageId") DO NOTHING
            """, ct);

    public Task SaveChangesAsync(CancellationToken ct) => Db.SaveChangesAsync(ct);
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
        services.AddScoped<IZaloBotStore, EfZaloBotStore>();
        services.AddSingleton<IZaloBotClient, UnconfiguredZaloBotClient>();
        services.AddScoped<ITelegramBotStore, EfTelegramBotStore>();
        services.AddSingleton<ITelegramBotClient, UnconfiguredTelegramBotClient>();
        services.AddScoped<ITelegramGroupExpenseStore, EfTelegramGroupExpenseStore>();
        services.AddScoped<TelegramGroupExpenseService>();
        services.AddSingleton(features ?? new PumiFeatureOptions());
        services.AddScoped<PumiInsightService>();
        services.AddScoped<PumiStreakService>();
        services.AddScoped<PumiStyleService>();
        services.AddScoped<PumiZaloBotService>();
        services.AddScoped<PumiTelegramBotService>();
        services.AddScoped<INotificationBotDispatcher, PumiTelegramNotificationDispatcher>();
        services.AddScoped<INotificationBotDispatcher, PumiZaloNotificationDispatcher>();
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
