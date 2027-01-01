// Purpose: Manage OTP verification challenges for account registration and password recovery.
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using Pumo.BuildingBlocks;
using Pumo.Notifications;
using Pumo.Shared.Validation;

namespace Pumo.Identity;

/// <summary>Application service managing OTP verification challenges for registration and password recovery.</summary>
public sealed class VerificationService(
    IUnitOfWork unitOfWork,
    IIdentityStore store,
    TimeProvider clock,
    INotificationPublisher notifications,
    IPasswordHasherPort hasher,
    SessionService sessions)
{
    private static readonly TimeSpan RequestWindow = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan RegistrationWindow = TimeSpan.FromHours(24);
    private const int MaxDailyRegistrations = 10;
    private const int MaxResetRequests = 3;
    private const string RegistrationLimitMessage =
        "Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.";

    private static string? RegistrationHash(string domain, string email, string? value) =>
        string.IsNullOrWhiteSpace(value) ? null :
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pumo.register.{domain}.v1:{email}:{value}")));

    /// <summary>Issues a rate-limited OTP or privately warns the owner of an existing account.</summary>
    public async Task<VerificationCode?> RequestCodeAsync(
        string email,
        string? name,
        string? password,
        bool reset,
        CancellationToken ct = default,
        Func<VerificationCode, CancellationToken, Task>? deliver = null,
        Func<string, CancellationToken, Task>? deliverWarning = null,
        string? clientKey = null,
        string? deviceId = null)
    {
        email = NormalizeEmail(email);
        if (ZaloSyntheticEmail.IsSynthetic(email) || TelegramSyntheticEmail.IsSynthetic(email))
        {
            if (reset)
            {
                return null;
            }

            throw new IdentityRuleException("Email không hợp lệ.");
        }

        if (!reset)
        {
            InputRules.Password.ValidateAndThrow(password);
            InputRules.Name.ValidateAndThrow(name);
        }

        var purpose = reset ? "reset" : "register";
        var clientKeyHash = reset ? null : RegistrationHash("client", email, clientKey);
        var deviceHash = reset ? null : RegistrationHash("device", email, deviceId);
        var created = await unitOfWork.ExecuteInTransactionAsync<(Guid ChallengeId, VerificationCode? Issued, bool Deliver)?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var existingAccount = await store.FindAccountByEmailAsync(email, token);
            var now = clock.GetUtcNow();
            if (reset)
            {
                if (existingAccount is not { Role: AccountRole.User, Locked: false } ||
                    await store.CountChallengesSinceAsync(email, purpose, now - RequestWindow, token) >= MaxResetRequests)
                {
                    return null;
                }
            }
            else if (await store.HasRecentRegistrationAsync(email, clientKeyHash, now - RequestWindow, token) ||
                     await store.CountChallengesSinceAsync(email, purpose, now - RegistrationWindow, token) >= MaxDailyRegistrations)
            {
                throw new IdentityRuleException(RegistrationLimitMessage);
            }

            var decoy = !reset && existingAccount is not null;
            var deliveryPending = decoy ? deliverWarning is not null : deliver is not null;
            if (!deliveryPending)
            {
                await store.InvalidateActiveChallengesAsync(email, purpose, deviceHash, allDevices: false, token);
            }

            // Do the same password and code hashing work for real and decoy registrations.
            var passwordHash = reset ? null : hasher.Hash(password!);
            var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
            var challengeId = Guid.NewGuid();
            await store.AddChallengeAsync(new Otp
            {
                Id = challengeId,
                Email = email,
                Purpose = purpose,
                CodeHash = hasher.Hash(code),
                ClientKeyHash = clientKeyHash,
                DeviceHash = deviceHash,
                PendingPasswordHash = decoy ? null : passwordHash,
                PendingName = reset || decoy ? null : name!.Trim(),
                CreatedAt = now,
                ExpiresAt = now.AddMinutes(5),
                DeliveryPending = deliveryPending
            }, token);

            await store.SaveChangesAsync(token);
            return (challengeId, decoy ? null : new VerificationCode(email, code), deliveryPending);
        }, ct: ct);

        if (created is null)
        {
            return null;
        }

        if (created.Value.Deliver)
        {
            try
            {
                // Deliver OTP email strictly outside DB transactions and advisory locks.
                if (created.Value.Issued is { } issued)
                {
                    await deliver!(issued, ct);
                }
                else
                {
                    await deliverWarning!(email, ct);
                }
            }
            catch
            {
                await unitOfWork.ExecuteInTransactionAsync(async cleanupCt =>
                {
                    await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, cleanupCt);
                    await store.RemoveChallengeAsync(created.Value.ChallengeId, cleanupCt);
                    await store.SaveChangesAsync(cleanupCt);
                }, ct: CancellationToken.None);
                throw;
            }

            await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
                await store.CompleteChallengeDeliveryAsync(created.Value.ChallengeId, token);
                await store.SaveChangesAsync(token);
            }, ct: CancellationToken.None);
        }

        return created.Value.Issued;
    }

    private const string EmailLink = "email-link";

    private async Task<Account> LinkCandidateAsync(Guid id, Guid sessionId, CancellationToken ct)
    {
        var account = await store.FindAccountByIdAsync(id, ct);
        if (account is not { Role: AccountRole.User, Locked: false } ||
            !(ZaloSyntheticEmail.IsSynthetic(account.Email) || TelegramSyntheticEmail.IsSynthetic(account.Email)))
            throw new IdentityRuleException("Chỉ có thể thêm email cho tài khoản chưa có email.");
        var now = clock.GetUtcNow();
        var active = await store.ListActiveSessionsAsync(id, now, ct);
        if (!active.Any(s => s.Id == sessionId && s.CreatedAt >= now.AddMinutes(-15)))
            throw new IdentityRuleException("Để thêm email, hãy đăng nhập lại rồi thử trong 15 phút.");
        return account;
    }

    /// <summary>Send a separate, session-bound challenge for a social account's first email.</summary>
    public async Task RequestEmailLinkAsync(Guid id, Guid sessionId, string email,
        Func<VerificationCode, CancellationToken, Task> deliver, CancellationToken ct)
    {
        email = NormalizeEmail(email);
        if (ZaloSyntheticEmail.IsSynthetic(email) || TelegramSyntheticEmail.IsSynthetic(email))
            throw new IdentityRuleException("Email không hợp lệ.");
        var challengeId = Guid.NewGuid();
        var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
        var send = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await unitOfWork.AcquireOwnerLockAsync(id, AdvisoryLockNamespaces.Owner, token);
            await LinkCandidateAsync(id, sessionId, token);
            var now = clock.GetUtcNow();
            if (await store.CountChallengesSinceAsync(email, EmailLink, now - RequestWindow, token) >= MaxResetRequests ||
                await store.FindAccountByEmailAsync(email, token) is not null)
                return false;
            await store.AddChallengeAsync(new Otp
            {
                Id = challengeId, Email = email, Purpose = EmailLink, CodeHash = hasher.Hash(code),
                DeviceHash = RegistrationHash(EmailLink, email, $"{id:N}:{sessionId:N}"),
                CreatedAt = now, ExpiresAt = now.AddMinutes(5), DeliveryPending = true
            }, token);
            await store.SaveChangesAsync(token);
            return true;
        }, ct: ct);
        if (!send) return;
        try
        {
            await deliver(new VerificationCode(email, code) { IsEmailLink = true }, ct);
        }
        catch
        {
            await unitOfWork.ExecuteInTransactionAsync(async token =>
            {
                await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
                await store.RemoveChallengeAsync(challengeId, token);
                await store.SaveChangesAsync(token);
            }, ct: CancellationToken.None);
            throw;
        }
        await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await store.CompleteChallengeDeliveryAsync(challengeId, token);
            await store.SaveChangesAsync(token);
        }, ct: CancellationToken.None);
    }

    /// <summary>Bind a verified address without replacing a login or merging account data.</summary>
    public async Task<AccountSummary> ConfirmEmailLinkAsync(Guid id, Guid sessionId, string email,
        string code, string? password, CancellationToken ct)
    {
        email = NormalizeEmail(email);
        if (password is not null) InputRules.Password.ValidateAndThrow(password);
        var result = await unitOfWork.ExecuteInTransactionAsync<AccountSummary?>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            await unitOfWork.AcquireOwnerLockAsync(id, AdvisoryLockNamespaces.Owner, token);
            var account = await LinkCandidateAsync(id, sessionId, token);
            var binding = RegistrationHash(EmailLink, email, $"{id:N}:{sessionId:N}");
            var otp = await store.FindLatestActiveChallengeAsync(email, EmailLink, binding, token);
            if (otp is null || !otp.IsUsableAt(clock.GetUtcNow())) return null;
            if (code is not { Length: 6 } || !code.All(char.IsAsciiDigit) || !hasher.Verify(otp.CodeHash, code))
            {
                otp.RecordFailedAttempt();
                await store.SaveChangesAsync(token);
                return null;
            }
            otp.Consume();
            if (await store.FindAccountByEmailAsync(email, token) is not null ||
                !string.IsNullOrEmpty(account.PasswordHash))
            {
                await store.SaveChangesAsync(token);
                return null;
            }
            account.Email = email;
            if (password is not null) account.PasswordHash = hasher.Hash(password);
            await store.SaveChangesAsync(token);
            return ToSummary(account, await store.FindAvatarStampAsync(id, token));
        }, ct: ct);
        return result ?? throw new IdentityRuleException("Mã không hợp lệ, đã hết hạn hoặc email đã được sử dụng.");
    }

    /// <summary>Validates an OTP code and completes registration or password reset atomically.</summary>
    public async Task<AccountSummary> ConfirmCodeAsync(
        string email,
        string code,
        string? newPassword,
        bool reset,
        CancellationToken ct = default,
        string? deviceId = null)
    {
        email = NormalizeEmail(email);
        code = code?.Trim() ?? string.Empty;
        if (code.Length != 6 || !code.All(char.IsAsciiDigit))
        {
            throw new ValidationException(
                [new FluentValidation.Results.ValidationFailure(
                    "Code", "Mã xác thực gồm đúng 6 chữ số.")]);
        }

        if (reset)
        {
            InputRules.Password.ValidateAndThrow(newPassword);
        }

        var (summary, failedCode) = await unitOfWork.ExecuteInTransactionAsync<(AccountSummary? Summary, bool FailedCode)>(async token =>
        {
            await unitOfWork.AcquireKeyLockAsync(email, AdvisoryLockNamespaces.Email, token);
            var purpose = reset ? "reset" : "register";
            var now = clock.GetUtcNow();
            var deviceHash = reset ? null : RegistrationHash("device", email, deviceId);
            var challenge = await store.FindLatestActiveChallengeAsync(email, purpose, deviceHash, token);
            if (challenge is null || !challenge.IsUsableAt(now))
            {
                throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
            }

            if (!hasher.Verify(challenge.CodeHash, code) ||
                (!reset && (challenge.PendingPasswordHash is null || challenge.PendingName is null)))
            {
                challenge.RecordFailedAttempt();
                await store.SaveChangesAsync(token);
                return (null, true);
            }

            var account = await store.FindAccountByEmailAsync(email, token);
            if (reset && account is not null && (account.Locked || account.Role != AccountRole.User))
            {
                // Moderator or locked accounts cannot recover by OTP; burn the code and answer like a wrong code.
                challenge.Consume();
                await store.SaveChangesAsync(token);
                return (null, true);
            }

            if (reset && account is { Role: AccountRole.User, Locked: false })
            {
                account.PasswordHash = hasher.Hash(newPassword!);
                account.ClearLoginFailures();
                await store.ClearDeviceLoginFailuresAsync(account.Id, token);
                await sessions.RevokeAsync(account.Id, null, token);
            }
            else if (!reset)
            {
                if (account is not null)
                {
                    throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
                }

                account = new Account
                {
                    Id = Guid.NewGuid(),
                    Email = email,
                    Name = challenge.PendingName!,
                    PasswordHash = challenge.PendingPasswordHash!
                };
                await store.InvalidateActiveChallengesAsync(email, purpose, deviceHash, allDevices: true, token);
                await store.AddAccountAsync(account, token);
            }
            else
            {
                throw new IdentityRuleException("Tài khoản không phù hợp với mã xác thực.");
            }

            challenge.Consume();
            await store.SaveChangesAsync(token);

            if (reset)
            {
                await notifications.PublishAsync(new NotificationRequest(
                    account.Id,
                    NotificationKinds.PasswordChanged,
                    $"password-reset:{challenge.Id}",
                    "Mật khẩu đã được đặt lại",
                    "Mật khẩu Pumo của bạn đã được đặt lại. Tất cả phiên đăng nhập đã được thu hồi.",
                    "account",
                    account.Id), token);
            }

            return (ToSummary(account), false);
        }, ct: ct);

        if (failedCode)
        {
            throw new IdentityRuleException("Mã xác thực sai hoặc hết hạn.");
        }

        return summary!;
    }

    private static string NormalizeEmail(string email)
    {
        var normalized = email?.Trim().ToLowerInvariant();
        InputRules.Email.ValidateAndThrow(normalized);
        return normalized!;
    }

    internal static AccountSummary ToSummary(Account account, DateTimeOffset? avatarUpdatedAt = null) =>
        new(
            account.Id,
            account.Email,
            account.Name,
            AccountRoleCodes.Format(account.Role),
            account.Locked,
            account.GoogleSubject is not null,
            account.PasswordHash.Length > 0,
            avatarUpdatedAt,
            account.ZaloSubject is not null,
            account.TelegramSubject is not null);
}
