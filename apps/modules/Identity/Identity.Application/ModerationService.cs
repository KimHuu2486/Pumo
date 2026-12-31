// Purpose: Manage Mod Portal user search, account lock/unlock, security alerts and audit logs.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Identity;

/// <summary>Application service managing Mod Portal user search, account lock/unlock and audit logs.</summary>
public sealed class ModerationService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    SessionService sessions,
    IPasswordHasherPort hasher)
{
    /// <summary>Idempotently provisions a bootstrap Moderator account when none exists for the configured email.</summary>
    public async Task<AccountSummary?> EnsureBootstrapModeratorAsync(
        string email,
        string password,
        string name = "Quản trị viên Pumo",
        CancellationToken ct = default)
    {
        var normalizedEmail = email?.Trim().ToLowerInvariant();
        InputRules.Email.ValidateAndThrow(normalizedEmail);
        InputRules.Password.ValidateAndThrow(password);
        InputRules.Name.ValidateAndThrow(name);

        return await unitOfWork.ExecuteInTransactionAsync<AccountSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(normalizedEmail!, AdvisoryLockNamespaces.Email, token);
            var existing = await store.FindAccountByEmailAsync(normalizedEmail!, token);
            if (existing is not null)
            {
                return existing.Role == AccountRole.Mod ? VerificationService.ToSummary(existing) : null;
            }

            var moderator = Account.CreateModerator(
                Guid.NewGuid(),
                normalizedEmail!,
                name.Trim(),
                hasher.Hash(password));
            await store.AddAccountAsync(moderator, token);
            await store.SaveChangesAsync(token);
            return VerificationService.ToSummary(moderator);
        }, ct: ct);
    }

    public Task<List<AccountSummary>> SearchAsync(string? query, CancellationToken ct = default) =>
        store.SearchUsersAsync(query?.Trim().ToLowerInvariant() ?? "", ct);

    public async Task<AccountSummary> SetLockAsync(Guid modId, Guid userId, bool locked, string reason, CancellationToken ct = default)
    {
        InputRules.Reason.ValidateAndThrow(reason);

        var email = await store.FindEmailByIdAsync(userId, userRoleOnly: true, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var account = await store.FindAccountByIdAsync(userId, token);
            if (account is null || account.Role != AccountRole.User)
            {
                throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");
            }

            return await ApplyLockAsync(modId, account, locked, reason, token);
        }, ct: ct);
    }

    private async Task<AccountSummary> ApplyLockAsync(
        Guid modId, Account account, bool locked, string reason, CancellationToken token)
    {
        if (account.SetLock(locked))
        {
            if (locked)
            {
                await sessions.RevokeAsync(account.Id, null, token);
            }
            else
            {
                await store.ClearDeviceLoginFailuresAsync(account.Id, token);
            }

            await store.AddModActionAsync(new ModAction
            {
                Id = Guid.NewGuid(),
                ModId = modId,
                UserId = account.Id,
                Locked = locked,
                Reason = reason.Trim(),
                CreatedAt = clock.GetUtcNow()
            }, token);

            await store.SaveChangesAsync(token);
        }

        return VerificationService.ToSummary(account);
    }

    public Task<List<ModerationEntry>> ModHistoryAsync(CancellationToken ct = default) =>
        store.ListModHistoryAsync(ct);

    private static readonly TimeSpan AnomalyWindow = TimeSpan.FromMinutes(10);

    /// <summary>Lists immutable, financial-data-free user activity logs for Mod Portal inspection (FR-1-12 / U109).</summary>
    public Task<List<UserActivityEntry>> ListUserActivityAsync(
        Guid? userId = null,
        string? eventKind = null,
        int limit = 100,
        CancellationToken ct = default)
    {
        if (eventKind is not null && !UserActivityEvents.All.Contains(eventKind))
        {
            throw new IdentityRuleException("Loại sự kiện không hợp lệ.");
        }

        return store.ListUserActivitiesAsync(userId, eventKind, Math.Clamp(limit, 1, 200), ct);
    }

    /// <summary>Appends a sanitized authentication, profile or business-category activity record for a User account (FR-1-12 / U109).</summary>
    public async Task RecordUserActivityAsync(
        Guid userId,
        string eventKind,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        if (!UserActivityEvents.All.Contains(eventKind))
        {
            throw new IdentityRuleException("Loại sự kiện không hợp lệ.");
        }

        var validCategory = eventKind == UserActivityEvents.Business
            ? UserActivityCategories.Business.Contains(category)
            : UserActivityCategories.NonBusiness.Contains(category);
        if (!validCategory)
        {
            throw new IdentityRuleException("Nhóm hoạt động không hợp lệ.");
        }

        var account = await store.FindAccountByIdAsync(userId, ct);
        if (account is null || account.Role != AccountRole.User)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(userId, eventKind, category, deviceLabel, ipAddress, ct);
    }

    private async Task AppendVerifiedUserActivityAsync(
        Guid userId,
        string eventKind,
        string category,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct)
    {
        var ip = string.IsNullOrWhiteSpace(ipAddress) ? "unknown" : ipAddress.Trim();
        await store.AddUserActivityAsync(new UserActivity
        {
            Id = Guid.NewGuid(),
            AccountId = userId,
            Event = eventKind,
            Category = category,
            OccurredAt = clock.GetUtcNow(),
            DeviceLabel = DeviceLabelRules.Normalize(deviceLabel),
            IpAddress = ip.Length <= 45 ? ip : ip[..45]
        }, ct);
        await store.SaveChangesAsync(ct);
    }

    /// <summary>Lists security anomaly alerts for Moderator review, optionally filtered by status (FR-1-13 / U110).</summary>
    public Task<List<ModAlertSummary>> ListAlertsAsync(
        string? status = null,
        CancellationToken ct = default)
    {
        if (status is not null
            && status is not (ModAlertCodes.Pending or ModAlertCodes.Locked or ModAlertCodes.Dismissed))
        {
            throw new IdentityRuleException("Trạng thái cảnh báo không hợp lệ.");
        }

        return store.ListAlertsAsync(status, ct);
    }

    /// <summary>Evaluates rolling 10-minute anomaly thresholds and coalesces open alerts per user and kind (FR-1-13 / U110).</summary>
    public async Task<ModAlertSummary?> RecordSecurityAnomalyAsync(
        Guid userId,
        string alertKind,
        DateTimeOffset occurredAt,
        CancellationToken ct = default)
    {
        var (sourceEvent, threshold) = alertKind switch
        {
            ModAlertCodes.RepeatedLoginFailure => (UserActivityEvents.LoginFailure, 5),
            ModAlertCodes.RateLimitExceeded => (UserActivityEvents.RateLimited, 3),
            _ => throw new IdentityRuleException("Loại cảnh báo không hợp lệ.")
        };

        return await unitOfWork.ExecuteInTransactionAsync<ModAlertSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(
                $"{userId}:{alertKind}", AdvisoryLockNamespaces.ModAlert, token);

            // Count restarts after the latest resolved alert so a dismissed alert is not revived by one new event.
            var windowStart = occurredAt - AnomalyWindow;
            var lastResolvedAt = await store.FindLastAlertResolvedAtAsync(userId, alertKind, token);
            var since = lastResolvedAt is { } resolved && resolved > windowStart ? resolved : windowStart;
            var count = await store.CountUserActivitiesSinceAsync(userId, sourceEvent, since, token);
            if (count < threshold)
            {
                return null;
            }

            var alert = await store.FindPendingAlertAsync(userId, alertKind, token);
            if (alert is null)
            {
                alert = new ModAlert
                {
                    Id = Guid.NewGuid(),
                    AccountId = userId,
                    Kind = alertKind,
                    Count = count,
                    FirstSeenAt = occurredAt,
                    LastSeenAt = occurredAt
                };
                await store.AddAlertAsync(alert, token);
            }
            else
            {
                alert.Count = count;
                alert.LastSeenAt = occurredAt;
            }

            await store.SaveChangesAsync(token);
            return ToAlertSummary(alert);
        }, ct: ct);
    }

    /// <summary>Resolves a pending security alert by locking the user account or dismissing the alert with a mandatory reason (FR-1-13 / U110).</summary>
    public async Task<ModAlertSummary> ResolveAlertAsync(
        Guid modId,
        Guid alertId,
        string decision,
        string reason,
        CancellationToken ct = default)
    {
        InputRules.Reason.ValidateAndThrow(reason);
        if (decision is not ("lock" or "dismiss"))
        {
            throw new IdentityRuleException("Quyết định xử lý không hợp lệ.");
        }

        var preview = await store.FindAlertLockKeyAsync(alertId, ct)
            ?? throw new IdentityRuleException("Không tìm thấy cảnh báo.");
        var email = await store.FindEmailByIdAsync(preview.AccountId, userRoleOnly: true, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");

        return await unitOfWork.ExecuteInTransactionAsync<ModAlertSummary>(async token =>
        {
            // Fixed lock order: Email first, then ModAlert (RecordSecurityAnomalyAsync only takes ModAlert).
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await unitOfWork.AcquireKeyLockAsync(
                $"{preview.AccountId}:{preview.Kind}", AdvisoryLockNamespaces.ModAlert, token);
            var alert = await store.FindAlertByIdAsync(alertId, token)
                ?? throw new IdentityRuleException("Không tìm thấy cảnh báo.");
            if (alert.Status != ModAlertCodes.Pending)
            {
                throw new IdentityRuleException("Cảnh báo này đã được xử lý.");
            }

            if (decision == "lock")
            {
                var account = await store.FindAccountByIdAsync(alert.AccountId, token);
                if (account is null || account.Role != AccountRole.User)
                {
                    throw new IdentityRuleException("Không tìm thấy tài khoản người dùng.");
                }

                await ApplyLockAsync(modId, account, true, reason, token);
            }

            alert.Status = decision == "lock" ? ModAlertCodes.Locked : ModAlertCodes.Dismissed;
            alert.ResolvedByModId = modId;
            alert.ResolutionReason = reason.Trim();
            alert.ResolvedAt = clock.GetUtcNow();
            await store.SaveChangesAsync(token);
            return ToAlertSummary(alert);
        }, ct: ct);
    }

    /// <summary>Records a User sign-in outcome by email and raises a repeated-failure alert when thresholds are met (FR-1-12, FR-1-13).</summary>
    public async Task RecordLoginOutcomeAsync(
        string email,
        bool success,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        var normalized = email?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(normalized))
        {
            return;
        }

        var account = await store.FindAccountByEmailAsync(normalized, ct);
        if (account is null || account.Role != AccountRole.User)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(
            account.Id,
            success ? UserActivityEvents.LoginSuccess : UserActivityEvents.LoginFailure,
            "authentication",
            deviceLabel,
            ipAddress,
            ct);
        if (!success)
        {
            await RecordSecurityAnomalyAsync(account.Id, ModAlertCodes.RepeatedLoginFailure, clock.GetUtcNow(), ct);
        }
    }

    /// <summary>Records an HTTP 429 rejection for a User and raises a rate-limit alert when thresholds are met (FR-1-13).</summary>
    public async Task RecordRateLimitRejectionAsync(
        Guid userId,
        string deviceLabel,
        string ipAddress,
        CancellationToken ct = default)
    {
        var account = await store.FindAccountByIdAsync(userId, ct);
        if (account is null || account.Role != AccountRole.User || account.Locked)
        {
            return;
        }

        await AppendVerifiedUserActivityAsync(
            userId, UserActivityEvents.RateLimited, "security", deviceLabel, ipAddress, ct);
        await RecordSecurityAnomalyAsync(userId, ModAlertCodes.RateLimitExceeded, clock.GetUtcNow(), ct);
    }

    private static ModAlertSummary ToAlertSummary(ModAlert a) => new(
        a.Id, a.AccountId, a.Kind, a.Count, a.FirstSeenAt, a.LastSeenAt,
        a.Status, a.ResolvedByModId, a.ResolutionReason, a.ResolvedAt);
}
