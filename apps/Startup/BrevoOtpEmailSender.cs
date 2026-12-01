// Purpose: Bridge Notifications IEmailSender to Identity IOtpEmailSender with bounded timeout and structured failure logging.
using System.Net.Sockets;
using Pumo.Identity;
using Pumo.Identity.Api;
using Pumo.Notifications;

namespace Pumo.Api.Startup;

/// <summary>Composition-root adapter delivering Identity OTP verification emails via the Notifications email transport.</summary>
internal sealed class BrevoOtpEmailSender(
    IEmailSender emailSender,
    ILogger<BrevoOtpEmailSender> logger)
{
    public bool IsConfigured => emailSender.IsConfigured;

    public async Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default)
    {
        var purpose = isPasswordReset ? "đặt lại mật khẩu" : "đăng ký tài khoản";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            await emailSender.SendAsync(
                Guid.NewGuid(),
                issued.Email,
                $"Pumo – Mã {purpose}",
                $"Mã xác minh để {purpose} Pumo là {issued.Code}. Mã có hiệu lực trong 5 phút.",
                timeout.Token);
        }
        catch (Exception error) when (error is HttpRequestException or InvalidOperationException or SocketException or IOException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            logger.LogWarning(error, "Unable to send OTP email.");
            throw new OtpDeliveryException(error);
        }
    }
}
