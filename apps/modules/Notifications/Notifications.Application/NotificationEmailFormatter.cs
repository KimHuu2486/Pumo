// Purpose: Format all 13 notification kinds and security emails into unified, XSS-safe Pumo HTML templates.
using System.Net;
using System.Text;
using Pumo.Shared;

namespace Pumo.Notifications;

/// <summary>Rendered email subject, plain-text fallback and inline-styled HTML payload.</summary>
public sealed record FormattedEmail(string Subject, string TextBody, string HtmlBody);

/// <summary>Builds consistent, client-compatible HTML emails for notifications and security notices.</summary>
public static class NotificationEmailFormatter
{
    public const string DefaultAppBaseUrl = "https://pumo.uk";

    private sealed record ToneStyle(string PillBg, string PillText, string PillBorder, string AccentColor);
    private sealed record KindMeta(
        string CategoryLabel,
        ToneStyle Tone,
        string CtaLabel,
        string Route,
        string FooterReason,
        string? SecurityNote = null);

    private static readonly ToneStyle BrandTone = new("#e3f0e8", "#00583b", "#b8dac7", "#00583b");
    private static readonly ToneStyle WarningTone = new("#fff3d6", "#855600", "#f2d68a", "#d97706");
    private static readonly ToneStyle DangerTone = new("#fdecea", "#b42318", "#f5c2be", "#b42318");

    private const string DefaultSecurityNote =
        "Nếu bạn không thực hiện thao tác này, hãy đổi mật khẩu ngay và kiểm tra các phiên đang đăng nhập.";

    private static readonly IReadOnlyDictionary<string, KindMeta> Kinds = new Dictionary<string, KindMeta>(StringComparer.Ordinal)
    {
        [NotificationKinds.BudgetNear] = new(
            "Ngân sách", WarningTone, "Xem kế hoạch ngân sách", "/#/budgets",
            "Bạn nhận được email này vì đã bật thông báo ngân sách gần chạm hạn mức trong Pumo."),
        [NotificationKinds.BudgetExceeded] = new(
            "Ngân sách", DangerTone, "Điều chỉnh ngân sách", "/#/budgets",
            "Bạn nhận được email này vì đã bật thông báo ngân sách đạt hoặc vượt hạn mức trong Pumo."),
        [NotificationKinds.ForecastOverspend] = new(
            "Ngân sách", WarningTone, "Xem dự báo ngân sách", "/#/budgets",
            "Bạn nhận được email này vì đã bật dự báo có khả năng vượt ngân sách trong Pumo."),
        [NotificationKinds.RunwayLow] = new(
            "Ngân sách", WarningTone, "Xem số dư mục đích", "/#/budgets",
            "Bạn nhận được email này vì đã bật dự báo tiền trong ví mục đích hết sớm."),
        [NotificationKinds.AllocationShortfall] = new(
            "Ví và giao dịch", WarningTone, "Xem phân bổ kỳ này", "/#/budgets",
            "Bạn nhận được email này vì đã bật cảnh báo phân bổ đầu kỳ thiếu tiền."),
        [NotificationKinds.FundsShortfall] = new(
            "Ví và giao dịch", DangerTone, "Kiểm tra số dư ví", "/#/budgets",
            "Bạn nhận được email này vì đã bật cảnh báo số dư không bảo đảm tiền đã dành."),
        [NotificationKinds.SyncError] = new(
            "Ví và giao dịch", DangerTone, "Kiểm tra ví ngân hàng", "/#/wallets/sources",
            "Bạn nhận được email này vì đã bật cảnh báo đồng bộ ngân hàng cần xử lý."),
        [NotificationKinds.Unclassified] = new(
            "Ví và giao dịch", WarningTone, "Phân loại giao dịch", "/#/wallets/pending",
            "Bạn nhận được email này vì đã bật tổng hợp hằng ngày các giao dịch chờ phân loại."),
        [NotificationKinds.Upcoming] = new(
            "Lịch định kỳ", BrandTone, "Xem lịch định kỳ", "/#/recurring",
            "Bạn nhận được email này vì đã bật nhắc lịch định kỳ sắp đến hạn."),
        [NotificationKinds.Due] = new(
            "Lịch định kỳ", WarningTone, "Xác nhận khoản đến hạn", "/#/recurring",
            "Bạn nhận được email này vì đã bật nhắc lịch định kỳ đến hạn hôm nay."),
        [NotificationKinds.Overdue] = new(
            "Lịch định kỳ", DangerTone, "Xử lý khoản quá hạn", "/#/recurring",
            "Bạn nhận được email này vì đã bật nhắc lịch định kỳ quá hạn."),
        [NotificationKinds.PasswordChanged] = new(
            "Bảo mật", BrandTone, "Xem hoạt động tài khoản", "/#/account",
            "Bạn nhận được email bảo mật này vì mật khẩu tài khoản Pumo của bạn vừa thay đổi.",
            DefaultSecurityNote),
        [NotificationKinds.NewDevice] = new(
            "Bảo mật", WarningTone, "Kiểm tra phiên đăng nhập", "/#/account",
            "Bạn nhận được email bảo mật này vì tài khoản Pumo vừa đăng nhập từ trình duyệt mới.",
            DefaultSecurityNote),
    };

    private static readonly KindMeta FallbackMeta = new(
        "Thông báo", BrandTone, "Mở Pumo", "/#/notifications",
        "Bạn nhận được email này theo cài đặt thông báo tài khoản Pumo của bạn.");

    /// <summary>Validates and normalizes the public app URL used in email CTA links.</summary>
    public static string NormalizeAppBaseUrl(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw) || !Uri.TryCreate(raw.Trim(), UriKind.Absolute, out var uri))
        {
            return DefaultAppBaseUrl;
        }

        var isHttps = uri.Scheme == Uri.UriSchemeHttps;
        var isLocalHttp = uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback;
        if (!isHttps && !isLocalHttp)
        {
            return DefaultAppBaseUrl;
        }

        return uri.AbsoluteUri.TrimEnd('/');
    }

    /// <summary>Formats any claimed notification delivery into subject, text fallback and styled HTML.</summary>
    public static FormattedEmail FormatNotification(
        ClaimedDeliveryContext context,
        string? appBaseUrl = null,
        DateTimeOffset? sentAtUtc = null)
    {
        ArgumentNullException.ThrowIfNull(context);
        var baseUrl = NormalizeAppBaseUrl(appBaseUrl);
        var meta = Kinds.TryGetValue(context.Kind, out var found) ? found : FallbackMeta;
        var title = string.IsNullOrWhiteSpace(context.Title) ? "Thông báo từ Pumo" : context.Title.Trim();
        var message = (context.Message ?? "").Trim();
        var subject = title.StartsWith("Pumo", StringComparison.OrdinalIgnoreCase) ? title : $"Pumo – {title}";
        var ctaUrl = $"{baseUrl}{meta.Route}";
        var settingsUrl = $"{baseUrl}/#/settings";
        var subtitle = sentAtUtc is { } timestamp
            ? $"{meta.CategoryLabel} · {timestamp.ToOffset(BusinessCalendar.Offset):HH:mm dd/MM/yyyy} (giờ Việt Nam)"
            : meta.CategoryLabel;

        var bodyHtml = BuildBodyHtml(message, meta.Tone.AccentColor);
        var securityNoteHtml = meta.SecurityNote is { Length: > 0 } note
            ? BuildSecurityNoteHtml(note)
            : "";

        var html = RenderShell(
            preheader: string.IsNullOrWhiteSpace(message) ? title : message,
            categoryLabel: meta.CategoryLabel,
            tone: meta.Tone,
            title: title,
            subtitle: subtitle,
            bodyHtml: bodyHtml,
            securityNoteHtml: securityNoteHtml,
            ctaUrl: ctaUrl,
            ctaLabel: meta.CtaLabel,
            secondaryLinkHtml: "",
            footerReason: meta.FooterReason,
            settingsUrl: settingsUrl);

        var textBuilder = new StringBuilder();
        if (!string.IsNullOrEmpty(message))
        {
            textBuilder.AppendLine(message);
            textBuilder.AppendLine();
        }
        if (meta.SecurityNote is { Length: > 0 } textNote)
        {
            textBuilder.AppendLine($"Lưu ý bảo mật: {textNote}");
            textBuilder.AppendLine();
        }
        textBuilder.AppendLine($"{meta.CtaLabel}: {ctaUrl}");
        textBuilder.AppendLine();
        textBuilder.AppendLine(meta.FooterReason);
        textBuilder.Append($"Quản lý thông báo qua email: {settingsUrl}");

        return new FormattedEmail(subject, textBuilder.ToString(), html);
    }

    /// <summary>Formats the duplicate-registration security warning email using the shared Pumo shell.</summary>
    public static FormattedEmail FormatRegistrationWarning(string? appBaseUrl = null)
    {
        var baseUrl = NormalizeAppBaseUrl(appBaseUrl);
        const string title = "Có người đăng ký bằng email của bạn";
        const string message =
            "Email này đã có tài khoản Pumo, nên không có tài khoản mới nào được tạo. Nếu là bạn, hãy đăng nhập bằng mật khẩu hoặc Google.";
        const string securityNote =
            "Nếu không phải bạn, bạn có thể bỏ qua email này. Tài khoản của bạn không bị thay đổi.";
        var loginUrl = $"{baseUrl}/#/login";
        var recoverUrl = $"{baseUrl}/#/recover";
        var settingsUrl = $"{baseUrl}/#/settings";

        var html = RenderShell(
            preheader: "Email này đã có tài khoản Pumo. Không có tài khoản mới nào được tạo.",
            categoryLabel: "Bảo mật",
            tone: WarningTone,
            title: title,
            subtitle: "Cảnh báo bảo mật tài khoản",
            bodyHtml: BuildBodyHtml(message, WarningTone.AccentColor),
            securityNoteHtml: BuildSecurityNoteHtml(securityNote),
            ctaUrl: loginUrl,
            ctaLabel: "Đăng nhập Pumo",
            secondaryLinkHtml: BuildSecondaryLinkHtml(recoverUrl, "Quên mật khẩu?"),
            footerReason: "Bạn nhận được email bảo mật này vì có yêu cầu đăng ký bằng địa chỉ email đã tồn tại trên Pumo.",
            settingsUrl: settingsUrl);

        const string text = """
            Email này đã có tài khoản Pumo, nên không có tài khoản mới nào được tạo.

            Nếu là bạn, hãy đăng nhập bằng mật khẩu hoặc Google. Nếu quên mật khẩu, chọn "Quên mật khẩu" ở trang đăng nhập.

            Nếu không phải bạn, bạn có thể bỏ qua thư này. Tài khoản của bạn không bị thay đổi.
            """;

        return new FormattedEmail($"Pumo – {title}", text, html);
    }

    private static string BuildBodyHtml(string message, string accentColor)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return "";
        }

        var parts = message.Split(" · ", StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2)
        {
            return $"""
                <p style="margin:0; padding:0; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:15px; line-height:24px; font-weight:400; color:#101914; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">{Encode(message)}</p>
                """;
        }

        var rows = new StringBuilder();
        rows.Append($"""
            <tr>
              <td colspan="2" align="left" style="padding:0; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:15px; line-height:24px; font-weight:700; color:#101914; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">{Encode(parts[0])}</td>
            </tr>
            """);

        for (var i = 1; i < parts.Length; i++)
        {
            rows.Append($"""
                <tr>
                  <td width="16" valign="top" align="left" style="width:16px; padding:4px 0 0 0; font-family:Arial,sans-serif; font-size:16px; line-height:24px; font-weight:700; color:{accentColor}; mso-line-height-rule:exactly;">&bull;</td>
                  <td valign="top" align="left" style="padding:4px 0 0 0; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:15px; line-height:24px; font-weight:400; color:#4b5a51; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">{Encode(parts[i])}</td>
                </tr>
                """);
        }

        return $"""
            <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
              {rows}
            </table>
            """;
    }

    private static string BuildSecurityNoteHtml(string note) => $"""
        <tr>
          <td align="left" style="padding:16px 24px 0 24px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:13px; line-height:21px; font-weight:400; color:#4b5a51; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">
            <strong style="font-weight:700; color:#101914;">Lưu ý bảo mật:</strong> {Encode(note)}
          </td>
        </tr>
        """;

    private static string BuildSecondaryLinkHtml(string url, string label) => $"""
        <tr>
          <td align="center" style="padding:12px 24px 0 24px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:13px; line-height:22px; color:#4b5a51; text-align:center; mso-line-height-rule:exactly;">
            <a href="{Encode(url)}" target="_blank" style="display:inline-block; padding:4px 8px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:13px; line-height:22px; font-weight:400; color:#4b5a51; text-decoration:underline; text-underline-offset:3px;">{Encode(label)}</a>
          </td>
        </tr>
        """;

    private static string Encode(string value) => WebUtility.HtmlEncode(value);

    private static string RenderShell(
        string preheader,
        string categoryLabel,
        ToneStyle tone,
        string title,
        string subtitle,
        string bodyHtml,
        string securityNoteHtml,
        string ctaUrl,
        string ctaLabel,
        string secondaryLinkHtml,
        string footerReason,
        string settingsUrl)
    {
        var safePreheader = Encode(preheader);
        var safeCategory = Encode(categoryLabel);
        var safeTitle = Encode(title);
        var safeSubtitle = Encode(subtitle);
        var safeCtaUrl = Encode(ctaUrl);
        var safeCtaLabel = Encode(ctaLabel);
        var safeFooterReason = Encode(footerReason);
        var safeSettingsUrl = Encode(settingsUrl);

        return $"""
            <!DOCTYPE html>
            <html lang="vi" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1">
              <meta http-equiv="X-UA-Compatible" content="IE=edge">
              <meta name="x-apple-disable-message-reformatting">
              <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
              <meta name="color-scheme" content="light">
              <meta name="supported-color-schemes" content="light">
              <title>{safeTitle} — Pumo</title>
              <!--[if gte mso 9]>
              <xml>
                <o:OfficeDocumentSettings>
                  <o:AllowPNG/>
                  <o:PixelsPerInch>96</o:PixelsPerInch>
                </o:OfficeDocumentSettings>
              </xml>
              <![endif]-->
            </head>
            <body bgcolor="#f5f6f4" style="margin:0; padding:0; width:100%; background-color:#f5f6f4; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; color:#101914; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%;">
              <div aria-hidden="true" style="display:none; visibility:hidden; overflow:hidden; opacity:0; color:transparent; height:0; width:0; max-height:0; max-width:0; font-size:1px; line-height:1px; mso-hide:all;">
                {safePreheader}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;
              </div>
              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#f5f6f4" style="width:100%; background-color:#f5f6f4; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                <tr>
                  <td align="center" valign="top" style="padding:32px 12px 40px 12px;">
                    <!--[if mso]>
                    <table role="presentation" align="center" width="520" border="0" cellpadding="0" cellspacing="0" style="width:520px;">
                      <tr><td>
                    <![endif]-->
                    <table role="presentation" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%; max-width:520px; background-color:#ffffff; border:1px solid #e1e6e2; border-radius:18px; border-collapse:separate; border-spacing:0; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                      <tr>
                        <td style="padding:26px 24px 0 24px;">
                          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                            <tr>
                              <td align="left" valign="middle" style="padding:0 8px 0 0; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:25px; line-height:32px; font-weight:700; letter-spacing:-1px; color:#00583b; mso-line-height-rule:exactly;">
                                Pumo
                              </td>
                              <td align="right" valign="middle" style="padding:0;">
                                <table role="presentation" align="right" border="0" cellpadding="0" cellspacing="0" style="border-collapse:separate; border-spacing:0; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                                  <tr>
                                    <td align="center" valign="middle" bgcolor="{tone.PillBg}" style="padding:5px 11px; background-color:{tone.PillBg}; border:1px solid {tone.PillBorder}; border-radius:100px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:12px; line-height:18px; font-weight:700; color:{tone.PillText}; white-space:nowrap; mso-line-height-rule:exactly;">
                                      {safeCategory}
                                    </td>
                                  </tr>
                                </table>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:20px 24px 0 24px;">
                          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                            <tr>
                              <td height="1" bgcolor="#e1e6e2" style="height:1px; background-color:#e1e6e2; font-size:0; line-height:1px; mso-line-height-rule:exactly;">&nbsp;</td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                      <tr>
                        <td align="left" style="padding:23px 24px 0 24px;">
                          <h1 style="margin:0; padding:0; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:22px; line-height:30px; font-weight:700; letter-spacing:-0.3px; color:#101914; text-align:left; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">
                            {safeTitle}
                          </h1>
                        </td>
                      </tr>
                      <tr>
                        <td align="left" style="padding:6px 24px 0 24px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:13px; line-height:20px; font-weight:400; color:#5f6c64; text-align:left; mso-line-height-rule:exactly;">
                          {safeSubtitle}
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:20px 24px 0 24px;">
                          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:separate; border-spacing:0; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                            <tr>
                              <td align="left" valign="top" bgcolor="#f8faf8" style="padding:16px 16px 16px 16px; background-color:#f8faf8; border-left:4px solid {tone.AccentColor}; border-radius:4px 12px 12px 4px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:15px; line-height:24px; font-weight:400; color:#101914; text-align:left; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">
                                {bodyHtml}
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                      {securityNoteHtml}
                      <tr>
                        <td align="center" style="padding:24px 24px 0 24px;">
                          <!--[if mso]>
                          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="{safeCtaUrl}" style="height:44px; v-text-anchor:middle; width:240px;" arcsize="28%" stroke="f" fillcolor="#00583b">
                            <w:anchorlock/>
                            <center style="font-family:Arial,sans-serif; font-size:15px; font-weight:bold; color:#ffffff;">{safeCtaLabel}</center>
                          </v:roundrect>
                          <![endif]-->
                          <!--[if !mso]><!-->
                          <table role="presentation" align="center" border="0" cellpadding="0" cellspacing="0" style="border-collapse:separate; border-spacing:0; mso-table-lspace:0pt; mso-table-rspace:0pt; mso-hide:all;">
                            <tr>
                              <td align="center" valign="middle" height="44" bgcolor="#00583b" style="height:44px; background-color:#00583b; border-radius:12px; text-align:center; mso-hide:all;">
                                <a href="{safeCtaUrl}" target="_blank" style="display:inline-block; padding:0 24px; background-color:#00583b; border-radius:12px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:15px; line-height:44px; font-weight:700; color:#ffffff; text-align:center; text-decoration:none; white-space:nowrap; -webkit-text-size-adjust:none; mso-hide:all;">{safeCtaLabel}</a>
                              </td>
                            </tr>
                          </table>
                          <!--<![endif]-->
                        </td>
                      </tr>
                      {secondaryLinkHtml}
                      <tr>
                        <td style="padding:26px 24px 0 24px;">
                          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
                            <tr>
                              <td height="1" bgcolor="#e1e6e2" style="height:1px; background-color:#e1e6e2; font-size:0; line-height:1px; mso-line-height-rule:exactly;">&nbsp;</td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                      <tr>
                        <td align="center" style="padding:18px 24px 0 24px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:12px; line-height:19px; font-weight:400; color:#5f6c64; text-align:center; overflow-wrap:break-word; word-wrap:break-word; mso-line-height-rule:exactly;">
                          {safeFooterReason}
                        </td>
                      </tr>
                      <tr>
                        <td align="center" style="padding:6px 24px 24px 24px; font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:12px; line-height:20px; color:#5f6c64; text-align:center; mso-line-height-rule:exactly;">
                          <a href="{safeSettingsUrl}" target="_blank" style="font-family:Arial,'Helvetica Neue',Helvetica,sans-serif; font-size:12px; line-height:20px; font-weight:400; color:#5f6c64; text-decoration:underline; text-underline-offset:2px;">Quản lý thông báo qua email</a>
                        </td>
                      </tr>
                    </table>
                    <!--[if mso]>
                      </td></tr>
                    </table>
                    <![endif]-->
                  </td>
                </tr>
              </table>
            </body>
            </html>
            """;
    }
}
