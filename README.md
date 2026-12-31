**Tiếng Việt** · [English](en/README.md)

<div align="center">
  <img src="apps/web/public/icons/pumo-icon.svg" alt="Pumo logo" width="84" height="84" />
  <h1>Pumo</h1>
  <p>
    Ứng dụng quản lý tài chính cá nhân tách bạch ví nguồn và ví mục đích, đồng bộ ngân hàng SePay thời gian thực và tích hợp trợ lý AI Pumi theo mô hình Zero Trust.<br />
    <code>.NET 10 Modular Monolith</code> · <code>React 19 PWA</code> · <code>Python 3.12 LangGraph</code> · <code>PostgreSQL 18</code>
  </p>
  <p>
    <a href="https://about.pumo.uk">Landing Page</a> ·
    <a href="https://pumo.uk">Ứng dụng</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://lab.pumo.uk">Pumo Lab</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.5.0">Release v1.5.0</a> ·
    <a href="AGENTS.md">AGENTS.md</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

## 1. Pumo là gì?

Pumo tách hai câu hỏi tài chính: **tiền đang ở đâu** (ví nguồn) và **tiền được dành cho việc gì** (ví mục đích). Khi chi tiêu, cả hai phía cùng giảm để bạn luôn biết số dư thực và phần còn được phép chi mà không đếm trùng.

Ứng dụng hỗ trợ đồng bộ ngân hàng SePay thời gian thực, ngân sách theo kỳ, quỹ mục tiêu, lịch định kỳ, bot **Telegram** / **Zalo** và trợ lý AI **Pumi** (tra cứu số liệu, gợi ý kế hoạch và tạo thẻ nháp chờ bạn xác nhận).

![Tổng quan giao diện quản lý tài chính cá nhân Pumo](docs/assets/ui-overview.png)

```mermaid
flowchart LR
  S["Tiền mặt · 500.000 ₫"] --> T["Bữa trưa · 45.000 ₫"]
  P["Ăn uống · 200.000 ₫"] --> T
  T --> A["Tiền mặt · 455.000 ₫"]
  T --> B["Ăn uống · 155.000 ₫"]
  A --> U["Chưa phân bổ · 300.000 ₫"]
  B --> U
```

[Mở Pumo Lab](https://lab.pumo.uk) ([hướng dẫn](docs/guides/lab.md)) · [Bản đồ tri thức](docs/README.md) · [Hợp đồng HTTP](docs/guides/api-contract-guide.md)

## 2. Kiến trúc & 5 cam kết thiết kế

![Kiến trúc hệ thống Pumo](docs/assets/pumo-architecture.png)

- **Cô lập 6 schema:** 6 module (`Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`) dùng chung PostgreSQL 18 nhưng cấm truy vấn chéo bảng — kiểm chứng tự động bởi `ArchitectureFitnessTests.cs`.
- **Commit nguyên tử xuyên module:** `ScopedDatabaseSession` chia sẻ 1 `NpgsqlConnection` và 1 `DbTransaction` kèm `InProcessIntegrationEventBus` pre-commit; không cần 2PC hay Saga.
- **Tuần tự hóa theo chủ sở hữu:** 9 PostgreSQL Advisory Locks (không dùng Redis), trong đó `#0 Owner` chặn tranh chấp số dư đa bảng mà không khóa chéo giữa các user.
- **Chống trùng rõ ràng:** `RequestId` + composite/partial unique index trên 12 ranh giới thực tế (Ledger, Planning, Pumi, SePay, Telegram, Zalo, Recurring, ModAlert).
- **AI Zero-Trust:** sidecar Python (`127.0.0.1:8000`) không cầm mật khẩu DB; `.NET 10` kiểm chứng mọi con số VND qua 16 tool allowlist và mọi thao tác ghi đều chờ người dùng xác nhận.

Xem chi tiết tại [Kiến trúc & vận hành](docs/guides/architecture-guide.md) và [Concurrency, Chống trùng & Đồng bộ/Bất đồng bộ](docs/guides/concurrency-and-execution.md).

## 3. Môi trường live & chạy local

| Môi trường     | Địa chỉ                                      | Mục đích                                    |
| -------------- | -------------------------------------------- | ------------------------------------------- |
| **Landing**    | [`about.pumo.uk`](https://about.pumo.uk)     | Giới thiệu sản phẩm                         |
| **Production** | [`pumo.uk`](https://pumo.uk)                 | Ứng dụng chính thức                         |
| **Mod Portal** | [`mod.pumo.uk`](https://mod.pumo.uk)         | Cổng quản trị và kiểm duyệt                 |
| **Pumo Lab**   | [`lab.pumo.uk`](https://lab.pumo.uk)         | Sandbox tương tác 137 API & sơ đồ kiến trúc |
| **Staging**    | [`staging.pumo.uk`](https://staging.pumo.uk) | Môi trường kiểm thử nội bộ                  |
| **API**        | `https://api.pumo.uk`                        | Backend API (kèm Pumi Agent nội bộ)         |

Yêu cầu **.NET 10 SDK**, **Aspire CLI 17**, **Node.js 24**, **pnpm 12.14.0** và **Docker**:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Mở `http://127.0.0.1:5173/Pumo/` (tài khoản sandbox: `kimhuu@example.com` / `PumoDemo!2026`). Đặt `VITE_PUMO_API_MODE=true` trước `pnpm dev` để nối API thật qua Aspire.

> [!WARNING]
> Tài khoản sandbox chỉ dùng cho kiểm thử cục bộ. Không nhập dữ liệu tài chính hay thông tin ngân hàng thật vào môi trường demo.

## 4. Đọc sâu trong `docs/`

| Tài liệu                                                                                          | Nội dung                                                               |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [Bản đồ tri thức](docs/README.md)                                                                 | Lộ trình đọc theo tác vụ, 12 câu hỏi kiểm chứng và hồ sơ học phần.     |
| [Kiến trúc & vận hành](docs/guides/architecture-guide.md)                                         | Tổng thể `.NET 10`, CI/CD, vòng đời HTTP, SePay, Brevo và Pumi.        |
| [Concurrency & Execution](docs/guides/concurrency-and-execution.md)                               | 4 lớp chống race/trùng, 9 Advisory Locks, `SKIP LOCKED` và sync/async. |
| [Tham chiếu 6 module](docs/guides/modules-reference.md)                                           | Ranh giới dữ liệu, bất biến, contracts và endpoint từng module.        |
| [Pumi Agent Guide](docs/guides/pumi-agent-guide.md)                                               | 16 allowlist tools, `PumiFactSheet`, Telegram & Zalo Bot.              |
| [Hợp đồng HTTP](docs/guides/api-contract-guide.md)                                                | API contract Frontend ↔ Backend, mã lỗi, retry và xác thực.            |
| [Hướng dẫn kiểm thử](docs/guides/testing-guide.md)                                                | Unit, PostgreSQL integration, Playwright E2E và đánh giá Pumi.         |
| [AGENTS.md](AGENTS.md) · [CONTRIBUTING.md](CONTRIBUTING.md)                                       | Quy ước làm việc cho AI agents, branch/PR và quy tắc kiểm tra.         |
| [Course References](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references) | Đề bài và tài liệu tham khảo môn học (nhánh lưu trữ riêng).            |

<details>
<summary><strong>Biến môi trường cấu hình</strong></summary>

`.env.example` ở thư mục gốc là danh sách tham khảo. Khi chạy backend độc lập (`dotnet run --project apps/Pumo.Api.csproj`), cần cấu hình `ConnectionStrings__Pumo` và `Identity__SigningKey`.

| Biến                                                                                                                                      | Thành phần  | Vai trò                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `ConnectionStrings__Pumo`, `Identity__SigningKey`                                                                                         | API         | Kết nối PostgreSQL 18 và khóa ký JWT.                                                     |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | API         | Các cờ bật/tắt tính năng của trợ lý Pumi.                                                 |
| `PUMI_COLOCATED`                                                                                                                          | Container   | Công tắc tắt nhanh tiến trình AI nội bộ khi cần cô lập sự cố (mặc định `true`).           |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Agent / API | Khóa API và model Gemini cho hội thoại và đọc hóa đơn.                                    |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | API         | Thông tin OAuth 2.0 và webhook đồng bộ ngân hàng SePay.                                   |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`                                                                       | API         | Gửi email OTP và thông báo qua Brevo HTTPS API (`Pumo <noreply@pumo.uk>`).                |
| `Identity__GoogleClientId`                                                                                                                | API         | Client ID cho đăng nhập Google.                                                           |
| `Identity__Zalo__AppId`, `__AppSecret`, `__AllowedRedirectUris`, `__OAuthBaseUrl`, `__GraphBaseUrl`, `__GraphProxySecret`                 | API         | Đăng nhập/liên kết Zalo OAuth 2.0 v4 (+ PKCE) và VN egress relay tùy chọn.                |
| `Identity__Telegram__BotToken`, `__BotUsername`                                                                                           | API         | Đăng nhập/liên kết Telegram Login (popup desktop / redirect mobile).                      |
| `Pumi__ZaloBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                                | API         | Zalo Bot Platform (`/ketnoi`, `/sodu`, `/ngansach`, cảnh báo opt-in).                     |
| `Pumi__TelegramBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                            | API         | Telegram Bot (1-1 inline drafts, `/sodu`, `/ngansach`, cảnh báo, nhóm `/chia`/`/congno`). |
| `VITE_PUMO_API_MODE`, `VITE_PUMO_API_BASE_URL`, `VITE_BASE_PATH`                                                                          | Frontend    | Chỉ biến có tiền tố `VITE_` được đưa vào bundle trình duyệt; không lưu secret tại đây.    |

</details>

<details>
<summary><strong>Lệnh kiểm thử &amp; xuất báo cáo môn học</strong></summary>

| Lệnh                                       | Phạm vi                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `pnpm lint`, `pnpm typecheck`              | Kiểm tra ESLint và kiểu TypeScript toàn workspace.                     |
| `pnpm test`                                | Unit & component tests frontend (Vitest + Mock API).                   |
| `pnpm test:api`                            | Integration & unit tests .NET 10 với PostgreSQL 18 thật.               |
| `pnpm test:python`                         | Unit tests Python cho script tài liệu/báo cáo.                         |
| `pnpm test:e2e`, `pnpm test:e2e:api`       | Playwright E2E chế độ Sandbox và API mode.                             |
| `pnpm format:check`, `pnpm docs:check`     | Prettier, JSDoc/docstring AST và liên kết Markdown qua Pandoc.         |
| `pnpm report:build`, `pnpm submission:zip` | Xuất xem trước báo cáo hoặc đóng gói hồ sơ nộp bài vào `submissions/`. |

Xem thêm [hướng dẫn đóng gói](docs/guides/submission-guide.md).

</details>
