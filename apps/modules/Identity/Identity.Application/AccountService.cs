// Purpose: Manage user profile updates, avatar images and authenticated password changes.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Identity;

/// <summary>Application service managing user profile updates, avatar images and authenticated password changes.</summary>
public sealed class AccountService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher,
    SessionService sessions,
    TimeProvider? clock = null)
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;

    /// <summary>Detects supported image MIME types solely from file magic bytes.</summary>
    /// <param name="bytes">Raw uploaded file bytes.</param>
    /// <returns>Detected MIME type (<c>image/jpeg</c>, <c>image/png</c>, <c>image/webp</c>) or <c>null</c>.</returns>
    public static string? DetectImageContentType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
        {
            return "image/jpeg";
        }

        if (bytes.Length >= 8 &&
            bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 &&
            bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
        {
            return "image/png";
        }

        if (bytes.Length >= 12 &&
            bytes[0] == (byte)'R' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F' && bytes[3] == (byte)'F' &&
            bytes[8] == (byte)'W' && bytes[9] == (byte)'E' && bytes[10] == (byte)'B' && bytes[11] == (byte)'P')
        {
            return "image/webp";
        }

        return null;
    }

    /// <summary>Returns the caller's profile and optionally updates the display name.</summary>
    public async Task<AccountSummary> ProfileAsync(Guid id, string? name, CancellationToken ct = default)
    {
        var account = await store.FindAccountByIdAsync(id, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        if (name is not null)
        {
            InputRules.Name.ValidateAndThrow(name);
            account.Name = name.Trim();
            await store.SaveChangesAsync(ct);
        }

        var avatarUpdatedAt = await store.FindAvatarStampAsync(id, ct);
        return VerificationService.ToSummary(account, avatarUpdatedAt);
    }

    /// <summary>Validates image bytes and stores or replaces the caller's avatar.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="bytes">Raw uploaded image bytes.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Updated account summary with new <c>AvatarUpdatedAt</c> timestamp.</returns>
    public async Task<AccountSummary> SetAvatarAsync(Guid id, byte[] bytes, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(bytes);
        if (bytes.Length > AccountAvatar.MaxBytes)
        {
            throw new AvatarTooLargeException("Ảnh vượt quá 128 KiB sau khi nén.");
        }

        var contentType = DetectImageContentType(bytes);
        if (contentType is null)
        {
            throw new AvatarFormatException("Chọn ảnh JPG, PNG hoặc WebP.");
        }

        if (!AvatarImageInspector.TryReadDimensions(bytes, contentType, out var width, out var height))
        {
            throw new AvatarFormatException("Không đọc được kích thước ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP khác.");
        }

        if (width > AccountAvatar.MaxDimension || height > AccountAvatar.MaxDimension)
        {
            throw new AvatarTooLargeException("Ảnh vượt quá 1024×1024 điểm ảnh.");
        }

        var account = await store.FindAccountByIdAsync(id, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        var now = time.GetUtcNow();
        await store.UpsertAvatarAsync(
            new AccountAvatar
            {
                AccountId = id,
                ContentType = contentType,
                Image = bytes,
                UpdatedAt = now
            },
            ct);
        return VerificationService.ToSummary(account, now);
    }

    /// <summary>Loads the stored binary avatar for the specified account, or null if absent.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Stored <see cref="AccountAvatar"/> or null.</returns>
    public Task<AccountAvatar?> GetAvatarAsync(Guid id, CancellationToken ct = default) =>
        store.FindAvatarAsync(id, ct);

    /// <summary>Removes the stored avatar for the specified account if present.</summary>
    /// <param name="id">Authenticated account identifier.</param>
    /// <param name="ct">Cancellation token.</param>
    /// <returns>Completion task.</returns>
    public async Task DeleteAvatarAsync(Guid id, CancellationToken ct = default)
    {
        await store.DeleteAvatarAsync(id, ct);
    }

    /// <summary>Verifies the current password, updates it and revokes all sessions atomically.</summary>
    public async Task ChangePasswordAsync(Guid id, string previous, string replacement, CancellationToken ct = default)
    {
        InputRules.Password.ValidateAndThrow(replacement);

        var email = await store.FindEmailByIdAsync(id, userRoleOnly: false, ct)
            ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var account = await store.FindAccountByIdAsync(id, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");

            if (!account.Locked && string.IsNullOrEmpty(account.PasswordHash))
            {
                throw new IdentityRuleException(
                    "Tài khoản chưa có mật khẩu. Vui lòng dùng Quên mật khẩu để tạo mật khẩu lần đầu.");
            }

            InputRules.CurrentPassword.ValidateAndThrow(previous);
            if (account.Locked || !hasher.Verify(account.PasswordHash, previous))
            {
                throw new IdentityRuleException("Mật khẩu hiện tại không hợp lệ.");
            }

            account.PasswordHash = hasher.Hash(replacement);
            account.ClearLoginFailures();
            await store.ClearDeviceLoginFailuresAsync(account.Id, token);
            await sessions.RevokeAsync(id, null, token);
            await store.SaveChangesAsync(token);
            await notifications.PublishAsync(new NotificationRequest(
                id,
                NotificationKinds.PasswordChanged,
                $"password:{Guid.NewGuid()}",
                "Mật khẩu đã được thay đổi",
                "Mật khẩu Pumo của bạn đã được thay đổi. Tất cả phiên đăng nhập đã được thu hồi.",
                "account",
                id), token);
        }, ct: ct);
    }

    /// <summary>Link an authoritative Google identity to its matching verified Pumo email.</summary>
    public Task<AccountSummary> LinkGoogleAsync(Guid id, string subject, string email, CancellationToken ct)
    {
        email = email.Trim().ToLowerInvariant();
        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(subject, AdvisoryLockNamespaces.IdentityLookup, token);
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await unitOfWork.AcquireOwnerLockAsync(id, AdvisoryLockNamespaces.Owner, token);
            var account = await store.FindAccountByIdAsync(id, token);
            if (account is not { Role: AccountRole.User, Locked: false } || account.Email != email ||
                ZaloSyntheticEmail.IsSynthetic(email) || TelegramSyntheticEmail.IsSynthetic(email))
                throw new IdentityRuleException("Hãy chọn tài khoản Google có cùng email với Pumo.");
            var owner = await store.FindByGoogleSubjectAsync(subject, token);
            if ((owner is not null && owner.Id != id) ||
                (account.GoogleSubject is not null && account.GoogleSubject != subject))
                throw new IdentityRuleException("Không thể thay thế liên kết Google hiện có.");
            account.GoogleSubject = subject;
            await store.SaveChangesAsync(token);
            return VerificationService.ToSummary(account, await store.FindAvatarStampAsync(id, token));
        }, ct: ct);
    }

    /// <summary>Links a verified Zalo subject to an authenticated User account after checking uniqueness.</summary>
    public Task<AccountSummary> LinkZaloAsync(Guid accountId, string zaloSubject, CancellationToken ct = default)
    {
        zaloSubject = zaloSubject?.Trim() ?? "";
        if (string.IsNullOrEmpty(zaloSubject))
        {
            throw new IdentityRuleException("Không xác định được tài khoản Zalo.");
        }

        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"zalo:{zaloSubject}", AdvisoryLockNamespaces.IdentityLookup, token);
            await unitOfWork.AcquireOwnerLockAsync(accountId, AdvisoryLockNamespaces.Owner, token);

            var account = await store.FindAccountByIdAsync(accountId, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");
            if (account.Role != AccountRole.User || account.Locked)
            {
                throw new IdentityRuleException("Chỉ áp dụng với tài khoản người dùng đang hoạt động.");
            }

            var existingOwner = await store.FindByZaloSubjectAsync(zaloSubject, token);
            if (existingOwner is not null && existingOwner.Id != accountId)
            {
                throw new IdentityRuleException("Tài khoản Zalo này đã được liên kết với một tài khoản Pumo khác.");
            }

            if (account.ZaloSubject is not null && !string.Equals(account.ZaloSubject, zaloSubject, StringComparison.Ordinal))
            {
                throw new IdentityRuleException("Tài khoản này đã liên kết với một tài khoản Zalo khác.");
            }

            account.ZaloSubject = zaloSubject;
            await store.SaveChangesAsync(token);
            var avatarUpdatedAt = await store.FindAvatarStampAsync(accountId, token);
            return VerificationService.ToSummary(account, avatarUpdatedAt);
        }, ct: ct);
    }

    /// <summary>Unlinks Zalo from an authenticated User account when another login method remains available.</summary>
    public Task<AccountSummary> UnlinkZaloAsync(Guid accountId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(accountId, AdvisoryLockNamespaces.Owner, token);

            var account = await store.FindAccountByIdAsync(accountId, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");
            if (account.Role != AccountRole.User || account.Locked)
            {
                throw new IdentityRuleException("Chỉ áp dụng với tài khoản người dùng đang hoạt động.");
            }

            if (account.ZaloSubject is null)
            {
                var currentStamp = await store.FindAvatarStampAsync(accountId, token);
                return VerificationService.ToSummary(account, currentStamp);
            }

            if (string.IsNullOrEmpty(account.PasswordHash) && account.GoogleSubject is null && account.TelegramSubject is null)
            {
                throw new IdentityRuleException("Cần thiết lập mật khẩu hoặc liên kết Google/Telegram trước khi hủy liên kết Zalo.");
            }

            account.ZaloSubject = null;
            await store.SaveChangesAsync(token);
            var avatarUpdatedAt = await store.FindAvatarStampAsync(accountId, token);
            return VerificationService.ToSummary(account, avatarUpdatedAt);
        }, ct: ct);

    /// <summary>Links a verified Telegram subject to an authenticated User account after checking uniqueness.</summary>
    public Task<AccountSummary> LinkTelegramAsync(Guid accountId, string telegramSubject, CancellationToken ct = default)
    {
        telegramSubject = telegramSubject?.Trim() ?? "";
        if (string.IsNullOrEmpty(telegramSubject))
        {
            throw new IdentityRuleException("Không xác định được tài khoản Telegram.");
        }

        return unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync($"telegram:{telegramSubject}", AdvisoryLockNamespaces.IdentityLookup, token);
            await unitOfWork.AcquireOwnerLockAsync(accountId, AdvisoryLockNamespaces.Owner, token);

            var account = await store.FindAccountByIdAsync(accountId, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");
            if (account.Role != AccountRole.User || account.Locked)
            {
                throw new IdentityRuleException("Chỉ áp dụng với tài khoản người dùng đang hoạt động.");
            }

            var existingOwner = await store.FindByTelegramSubjectAsync(telegramSubject, token);
            if (existingOwner is not null && existingOwner.Id != accountId)
            {
                throw new IdentityRuleException("Tài khoản Telegram này đã được liên kết với một tài khoản Pumo khác.");
            }

            if (account.TelegramSubject is not null && !string.Equals(account.TelegramSubject, telegramSubject, StringComparison.Ordinal))
            {
                throw new IdentityRuleException("Tài khoản này đã liên kết với một tài khoản Telegram khác.");
            }

            account.TelegramSubject = telegramSubject;
            await store.SaveChangesAsync(token);
            var avatarUpdatedAt = await store.FindAvatarStampAsync(accountId, token);
            return VerificationService.ToSummary(account, avatarUpdatedAt);
        }, ct: ct);
    }

    /// <summary>Unlinks Telegram from an authenticated User account when another login method remains available.</summary>
    public Task<AccountSummary> UnlinkTelegramAsync(Guid accountId, CancellationToken ct = default) =>
        unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireOwnerLockAsync(accountId, AdvisoryLockNamespaces.Owner, token);

            var account = await store.FindAccountByIdAsync(accountId, token)
                ?? throw new IdentityRuleException("Không tìm thấy tài khoản.");
            if (account.Role != AccountRole.User || account.Locked)
            {
                throw new IdentityRuleException("Chỉ áp dụng với tài khoản người dùng đang hoạt động.");
            }

            if (account.TelegramSubject is null)
            {
                var currentStamp = await store.FindAvatarStampAsync(accountId, token);
                return VerificationService.ToSummary(account, currentStamp);
            }

            if (string.IsNullOrEmpty(account.PasswordHash) && account.GoogleSubject is null && account.ZaloSubject is null)
            {
                throw new IdentityRuleException("Cần thiết lập mật khẩu hoặc liên kết Google/Zalo trước khi hủy liên kết Telegram.");
            }

            account.TelegramSubject = null;
            await store.SaveChangesAsync(token);
            var avatarUpdatedAt = await store.FindAvatarStampAsync(accountId, token);
            return VerificationService.ToSummary(account, avatarUpdatedAt);
        }, ct: ct);
}
