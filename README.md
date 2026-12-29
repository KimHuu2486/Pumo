<div align="center">
  <img src="apps/web/public/icons/icon-192.png" alt="Pumo logo" width="68" height="68" />
  <h1>Pumo · Trợ lý tài chính Pumi</h1>
  <p>
    <strong>Nền tảng quản lý tài chính cá nhân đa người dùng kết hợp Agentic AI</strong><br />
    .NET 10 Modular Monolith · React 19 / PWA · Python 3.12 FastAPI + LangGraph · PostgreSQL 18
  </p>
  <p>
    <a href="https://pumo.uk">Production</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0">Release v1.4.0</a> ·
    <a href="docs/guides/README.md">Tài liệu kỹ thuật</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml/badge.svg" alt="Docs Check" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=10b981" alt="Latest Release" /></a>
  </p>
  <p>
    <sub>Đồ án Nhập môn Công nghệ Phần mềm · CNTN2024 · Nhóm 1 (<a href="project.config.json">project.config.json</a>)</sub>
  </p>
</div>

---

## Tính năng cốt lõi

| Nhóm tính năng             | Mô tả ngắn                                                                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quản lý tài chính**      | 6 module độc lập: `Identity` (JWT, OTP Brevo, Google OAuth, Mod Portal), `Ledger` (ví, giao dịch), `Planning` (ngân sách, mục tiêu), `Recurring` (lịch định kỳ & nhắc nhở), `Notifications` và `Pumi`.                |
| **Trợ lý Agentic AI Pumi** | Vòng lặp `LangGraph` loopback trong cùng container với **15 tool đọc/đề xuất** (`PumiToolbox`), OCR hóa đơn qua Gemini Vision, diễn đạt tiếng Việt dựa trên số liệu thật (không tự ghi dữ liệu khi chưa có xác nhận). |
| **Đồng bộ ngân hàng thật** | Kết nối SePay OAuth 2.0 đa người dùng, tự động đăng ký webhook biến động số dư riêng theo từng tài khoản (`/api/v1/sepay/webhook/{userId}`).                                                                          |
| **Bảo mật & Quan sát**     | Cookie `HttpOnly` tách biệt User/Mod (`__Host-pumo-*`), rate-limiting per-IP, `CodeQL SAST` 3 ngôn ngữ (C#/TS/Python), Dependabot hàng ngày và **Better Stack OpenTelemetry**.                                        |

## Kiến trúc hệ thống & Pumi Agentic AI

Cả **Staging** và **Production** đều chạy image gộp (`target: pumi-staging`) gồm API `.NET 10` + dịch vụ loopback `Python 3.12 FastAPI/LangGraph` trong cùng container, chia sẻ hợp đồng OpenAPI v1 tại [`apps/pumi-agent/contracts/`](apps/pumi-agent/contracts/). Có thể tắt nhanh chế độ gộp bằng `PUMI_COLOCATED=false`.

![Pumo System and Agentic AI Architecture Blueprint](docs/assets/pumo-architecture.png)

- **Biên mạng `(U1)–(U4)`:** Cloudflare DNS & Email Routing (`noreply@pumo.uk`), Azure Static Web Apps (Prod) / Cloudflare Pages (Staging) phục vụ React 19 PWA.
- **Vòng lặp Agentic AI `(P1)–(P4)`:** `.NET 10` xác thực quyền và thực thi 15 tool; Python Agent chỉ lập kế hoạch `tool_calls[]`, OCR hóa đơn và diễn đạt câu trả lời tiếng Việt qua Gemini 2.5.
- **Dữ liệu & tích hợp `(B1)–(B3)`, `(E1)`:** PostgreSQL 18 (6 schema + advisory locks), SePay OAuth/Webhook, Google Identity và Brevo HTTPS Email API.
- **Giám sát & vận hành `(O1)–(O2)`:** OpenTelemetry (OTLP) đẩy logs/traces về Better Stack Telemetry để DevOps/SRE theo dõi độ trễ, cảnh báo 5xx và sức khỏe hệ thống.

## Quy trình Human + Autonomous AI & DevOps

Mọi công cụ AI coding (Codex, Antigravity, Copilot, CodeRabbit) tuân thủ cùng một nguồn quy chuẩn duy nhất tại [`AGENTS.md`](AGENTS.md), làm việc trên Git Worktree cô lập và đi qua đầy đủ cổng kiểm thử tự động trước khi lên Production.

![Pumo Human and Autonomous AI Engineering Workflow Blueprint](docs/assets/pumo-ai-workflow.png)

- **Chuẩn hóa `(W1)–(W4)`:** Human Tech Lead chốt spec và luật trong `AGENTS.md`; AI Agent đọc chuẩn, tách nhánh bằng `git worktree` (không chạm `main`).
- **Tự kiểm chứng & Bot Gate `(W5)–(W6)`:** Mỗi PR chạy song song `CI`, `Pumi Agent CI`, `CodeQL SAST` (C#/TS/Python), `Docs Check`, cộng `CodeRabbit` (review tiếng Việt, non-blocking) và `Dependabot`.
- **Phát hành & phản hồi khép kín `(W7)–(W10)`:** Merge `main` tự deploy Staging; Production chỉ deploy khi con người duyệt tag `v*`. Cảnh báo từ Better Stack quay về DevOps/SRE → tạo Issue → giao lại cho Human + AI xử lý gốc rễ.

## Môi trường vận hành

| Môi trường     | Web & Mod Portal                                          | API (kèm loopback Pumi Agent) | Hạ tầng                                                  |
| -------------- | --------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| **Production** | `https://pumo.uk` · `https://mod.pumo.uk`                 | `https://api.pumo.uk`         | Azure Static Web Apps + Azure Container Apps Consumption |
| **Staging**    | `https://staging.pumo.uk` · `https://mod.staging.pumo.uk` | `https://api-staging.pumo.uk` | Cloudflare Pages + Render                                |

## Khởi chạy nhanh

Yêu cầu: .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang chạy.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Aspire (`apphost.cs`) tự khởi động PostgreSQL 18, API, web và tự cấp JWT/service token cục bộ — **không cần tạo file `.env`**. Mở giao diện tại `http://127.0.0.1:5173/Pumo/` hoặc kiểm tra API tại `http://127.0.0.1:3001/health`.

Chạy riêng từng phần:

```bash
# Frontend sandbox (không cần API)
pnpm --filter @pumo/web dev

# Backend ASP.NET Core
dotnet run --project apps/Pumo.Api.csproj
```

> [!TIP]
> Để kết nối giao diện local với API thật qua Aspire, đặt `$env:VITE_PUMO_API_MODE = "true"` (PowerShell) hoặc `export VITE_PUMO_API_MODE=true` (bash) trước khi chạy `pnpm dev` (hoặc chạy `VITE_PUMO_API_MODE=true pnpm dev`).

## Cấu trúc kho mã nguồn

| Đường dẫn                                                                                                   | Vai trò                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `AGENTS.md`                                                                                                 | Quy chuẩn làm việc chung cho mọi AI agent (Codex, Antigravity, Copilot, CodeRabbit) |
| `.coderabbit.yaml`                                                                                          | Cấu hình review PR tự động tiếng Việt (`profile: chill`, non-blocking)              |
| `apps/web/`                                                                                                 | Ứng dụng React 19 / Vite 8 / Tailwind CSS 4 (Desktop & Mobile PWA)                  |
| `apps/Program.cs`                                                                                           | Điểm khởi chạy, DI, middleware bảo mật và đăng ký endpoint API                      |
| `apps/modules/`                                                                                             | 6 module `Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`     |
| `apps/pumi-agent/`                                                                                          | Dịch vụ Python FastAPI/LangGraph & hợp đồng OpenAPI v1 (`contracts/`) của Pumi      |
| `docs/assets/`                                                                                              | Sơ đồ kiến trúc Blueprint & workflow dùng trong tài liệu                            |
| `docs/guides/`                                                                                              | 7 tài liệu kỹ thuật cốt lõi (kiến trúc, module, Pumi, contract, testing, nộp bài)   |
| `scripts/`                                                                                                  | Công cụ kiểm tra tài liệu, mock API, xuất báo cáo và đóng gói bài nộp               |
| `tests/`                                                                                                    | Kiểm thử API .NET, Playwright E2E, eval và fixture                                  |
| `.github/`                                                                                                  | Workflows (`ci`, `pumi-agent`, `codeql`, `docs-check`, `deploy-*`), templates       |
| [`archive/course-references`](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references) | Nhánh lưu trữ toàn bộ đề bài, template gốc & 8 PDF khóa trước (giữ `main` gọn nhẹ)  |
| `build/`, `submissions/`                                                                                    | Output sinh ra khi xuất báo cáo, không phải nội dung nguồn                          |

<details>
<summary><strong>Biến môi trường (Production / Staging / Tùy chọn)</strong></summary>

`.env.example` ở gốc là file tham khảo. ASP.NET Core và AppHost đọc biến từ môi trường tiến trình khi chạy.

### Khi dùng Aspire

| Biến trong shell     | Mặc định | Khi nào cần đổi                                                                     |
| -------------------- | -------- | ----------------------------------------------------------------------------------- |
| `VITE_PUMO_API_MODE` | `false`  | Đặt `true` khi kết nối API thật thay cho chế độ sandbox cục bộ.                     |
| `PUMO_LAN`           | `false`  | Đặt `true` khi cho thiết bị khác trong mạng LAN truy cập web hoặc API trên máy bạn. |

### Tham khảo toàn bộ biến cấu hình

| Biến                                                                                                                                      | Thành phần  | Vai trò                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `ConnectionStrings__Pumo`, `Identity__SigningKey`                                                                                         | API         | Chuỗi kết nối PostgreSQL 18 và khóa ký JWT. Khi chạy backend độc lập (`dotnet run`), **cần cấu hình cả hai** để đăng ký các route nghiệp vụ. |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | API         | Các cờ tính năng Pumi (`true`/`false`), bật đầy đủ trên cả Staging và Production `v1.4.0`.                                                   |
| `PUMI_COLOCATED`                                                                                                                          | Container   | Mặc định `true` trên ảnh `pumi-staging`; đặt `false` để tắt nhanh Python Agent loopback nếu cần sự cố.                                       |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Agent / API | Khóa Gemini API và model (ví dụ `gemini-2.5-flash`) cho tool-calling và OCR hóa đơn.                                                         |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | API         | Kết nối ngân hàng đa người dùng qua SePay OAuth 2.0 và webhook (`/api/v1/sepay/*`, tùy chọn `SePay__TokenEncryptionKey`).                    |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`                                                                       | API         | Gửi email OTP và thông báo qua Brevo HTTPS API (`Pumo <noreply@pumo.uk>`).                                                                   |
| `Identity__GoogleClientId`                                                                                                                | API         | OAuth 2.0 Web Client ID cho đăng nhập Google.                                                                                                |
| `VITE_PUMO_API_MODE`, `VITE_PUMO_API_BASE_URL`, `VITE_BASE_PATH`                                                                          | Frontend    | Chỉ các biến `VITE_` được đưa vào bundle client. Tuyệt đối giữ secret ở phía backend.                                                        |

</details>

<details>
<summary><strong>Kiểm thử & xuất báo cáo môn học</strong></summary>

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:api
pnpm test:python
pnpm test:e2e
pnpm format:check
pnpm docs:check
pnpm report:build
pnpm report:ai
pnpm contributions
pnpm submission:check
pnpm submission:zip
```

Báo cáo HTML mặc định cần Pandoc (thêm `$PWD/.tools/pandoc/bin` vào `PATH` nếu dùng bản cục bộ). `pnpm submission:zip` xuất PDF từ HTML bằng Playwright/Chromium và đóng gói vào `submissions/templateN/`; xem thêm [hướng dẫn đóng gói](docs/guides/submission-guide.md) và [quy ước đóng góp](CONTRIBUTING.md).

</details>

## Tài liệu liên quan

- [AGENTS.md](AGENTS.md) — Chuẩn kỹ thuật & an toàn bắt buộc cho AI agents
- [docs/guides/README.md](docs/guides/README.md) — Danh mục 7 hướng dẫn kỹ thuật cốt lõi
- [docs/guides/architecture-guide.md](docs/guides/architecture-guide.md) — Kiến trúc tổng thể & triển khai
- [docs/guides/pumi-agent-guide.md](docs/guides/pumi-agent-guide.md) — Thiết kế Pumi Agentic AI (15 tools)
- [docs/guides/modules-reference.md](docs/guides/modules-reference.md) — Tham chiếu 6 module nghiệp vụ
