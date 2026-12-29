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
        var title = isPasswordReset ? "Đặt lại mật khẩu" : "Xác minh email";
        var instruction = isPasswordReset
            ? "Nhập mã này trên Pumo để đặt lại mật khẩu."
            : "Nhập mã này trên Pumo để hoàn tất đăng ký.";
        var code = System.Net.WebUtility.HtmlEncode(issued.Code);
        const string warning = "Không chia sẻ mã này với bất kỳ ai. Nếu bạn không yêu cầu mã, hãy bỏ qua email này.";
        var html = $"""
            <!doctype html>
            <html lang="vi">
            <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
            <body style="margin:0;background:#f5f6f4">
              <div style="display:none;max-height:0;overflow:hidden">{instruction} Mã có hiệu lực trong 5 phút.</div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f6f4">
                <tr><td align="center" style="padding:24px 12px">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:460px;background:#ffffff;border:1px solid #e1e6e2;border-radius:20px">
                    <tr><td align="center" style="padding:30px 22px;font-family:Arial,sans-serif;color:#101914">
                      <div style="font-size:26px;font-weight:800;letter-spacing:-1px;color:#00583b">Pumo</div>
                      <h1 style="font-size:24px;line-height:32px;margin:24px 0 8px">{title}</h1>
                      <p style="margin:0 0 22px;font-size:15px;line-height:23px;color:#4b5a51">{instruction}</p>
                      <div dir="ltr" style="background:#e3f0e8;border-radius:14px;padding:18px 0 18px 6px;font:bold 36px/44px 'Courier New',monospace;letter-spacing:6px;color:#00583b">{code}</div>
                      <p style="margin:14px 0 24px;font-size:14px;color:#4b5a51">Mã có hiệu lực trong <strong>5 phút</strong>.</p>
                      <p style="border-top:1px solid #e1e6e2;padding-top:18px;margin:0;color:#5f6c64;font-size:13px;line-height:20px">{warning}</p>
                    </td></tr>
                  </table>
                </td></tr>
              </table>
            </body>
            </html>
            """;
        return SendAsync(issued.Email, $"Pumo – Mã {purpose}",
            $"Mã xác minh để {purpose} Pumo là {issued.Code}. Mã có hiệu lực trong 5 phút.\n\n{warning}", ct, html);
    }

    /// <inheritdoc />
    public Task SendRegistrationWarningAsync(string email, CancellationToken ct = default) =>
        SendAsync(email, "Pumo – Có người đăng ký bằng email của bạn",
            """
            Email này đã có tài khoản Pumo, nên không có tài khoản mới nào được tạo.

            Nếu là bạn, hãy đăng nhập bằng mật khẩu hoặc Google. Nếu quên mật khẩu, chọn "Quên mật khẩu" ở trang đăng nhập.

            Nếu không phải bạn, bạn có thể bỏ qua thư này. Tài khoản của bạn không bị thay đổi.
            """, ct);

    private async Task SendAsync(string email, string subject, string body, CancellationToken ct, string? html = null)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            if (html is null)
                await emailSender.SendAsync(Guid.NewGuid(), email, subject, body, timeout.Token);
            else
                await emailSender.SendWithHtmlAsync(Guid.NewGuid(), email, subject, body, html, timeout.Token);
        }
        catch (Exception error) when (error is HttpRequestException or InvalidOperationException or SocketException or IOException ||
                                      (error is OperationCanceledException && !ct.IsCancellationRequested))
        {
            logger.LogWarning(error, "Unable to send OTP email.");
            throw new OtpDeliveryException(error);
        }
    }
}
