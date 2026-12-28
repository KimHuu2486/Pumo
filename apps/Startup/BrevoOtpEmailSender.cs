// Purpose: Bridge Notifications IEmailSender to Identity IOtpEmailSender with bounded timeout and structured failure logging.
using System.Net.Sockets;
using Pumo.Identity;
using Pumo.Notifications;

namespace Pumo.Api.Startup;

/// <summary>Composition-root adapter delivering Identity OTP verification emails via the Notifications email transport.</summary>
internal sealed class BrevoOtpEmailSender(
    IEmailSender emailSender,
    ILogger<BrevoOtpEmailSender> logger) : IOtpEmailSender
{
    public bool IsConfigured => emailSender.IsConfigured;

    /// <inheritdoc />
    public Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default)
    {
        var purpose = isPasswordReset ? "đặt lại mật khẩu" : "đăng ký tài khoản";
        return SendAsync(issued.Email, $"Pumo – Mã {purpose}",
            $"Mã xác minh để {purpose} Pumo là {issued.Code}. Mã có hiệu lực trong 5 phút.", ct);
    }

    /// <inheritdoc />
    public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
        SendAsync(email, "Pumo – Có người đăng ký bằng email của bạn",
            """
            Email này đã có tài khoản Pumo, nên không có tài khoản mới nào được tạo.

            Nếu là bạn, hãy đăng nhập bằng mật khẩu hoặc Google. Nếu quên mật khẩu, chọn "Quên mật khẩu" ở trang đăng nhập.

            Nếu không phải bạn, bạn có thể bỏ qua thư này. Tài khoản của bạn không bị thay đổi.
            """, ct);

    private async Task SendAsync(string email, string subject, string body, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            await emailSender.SendAsync(Guid.NewGuid(), email, subject, body, timeout.Token);
        }
        catch (Exception error) when (error is HttpRequestException or InvalidOperationException or SocketException or IOException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            logger.LogWarning(error, "Unable to send OTP email.");
            throw new OtpDeliveryException(error);
        }
    }
}
