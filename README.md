<div align="center">
  <img src="apps/web/public/icons/pumo-icon.svg" alt="Pumo logo" width="84" height="84" />
  <h1>Pumo</h1>
  <p>
    Ứng dụng quản lý tài chính cá nhân đa người dùng kết hợp đồng bộ ngân hàng SePay real-time và trợ lý Agentic AI Pumi.<br />
    <code>.NET 10 Modular Monolith</code> · <code>React 19 PWA</code> · <code>Python 3.12 LangGraph</code> · <code>PostgreSQL 18</code>
  </p>
  <p>
    <a href="https://pumo.uk">Production</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0">Release v1.4.0</a> ·
    <a href="AGENTS.md">AGENTS.md</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml/badge.svg" alt="Docs Check" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

Phần lớn app ghi chép chi tiêu dừng lại ở CRUD cộng trừ. Pumo tách bạch **ví nguồn** (tiền mặt, ngân hàng đồng bộ qua SePay) với **ví mục đích** (ngân sách kiểu phong bì), khóa đồng thời bằng 9 PostgreSQL Advisory Locks, và nhúng một AI Agent 15 công cụ chạy loopback mà **không bao giờ chạm trực tiếp vào database**.

## Giao diện thực tế

Ảnh chụp trực tiếp từ bản `origin/main` hiện tại (React 19, Vite 8, Tailwind CSS 4, chế độ Sandbox có dữ liệu mẫu tháng 11/2026).

<table align="center">
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/ui-overview.png" alt="Pumo Tổng quan" width="100%" /><br />
      <sub><strong>Tổng quan</strong> · Tài sản, phân bổ và thu chi cộng dồn trong kỳ</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/ui-wallets.png" alt="Pumo Ví và Giao dịch" width="100%" /><br />
      <sub><strong>Ví &amp; Giao dịch</strong> · Ví nguồn, SePay OAuth 2.0 và đối soát</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/ui-planning.png" alt="Pumo Kế hoạch ngân sách" width="100%" /><br />
      <sub><strong>Kế hoạch</strong> · Ngân sách theo ví mục đích và quỹ tiết kiệm</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/ui-pumi.png" alt="Trợ lý Pumi" width="100%" /><br />
      <sub><strong>Trợ lý Pumi</strong> · Đề xuất giao dịch nháp, xác nhận mới ghi sổ</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/ui-recurring.png" alt="Pumo Lịch định kỳ" width="100%" /><br />
      <sub><strong>Lịch định kỳ</strong> · Tính trước 7 ngày, xử lý từng kỳ hạn</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/ui-reports.png" alt="Pumo Báo cáo thu chi" width="100%" /><br />
      <sub><strong>Báo cáo</strong> · Cơ cấu chi tiêu và so sánh giữa hai khoảng ngày</sub>
    </td>
  </tr>
</table>

## Kiến trúc hệ thống

Staging và Production dùng chung một container image (`Dockerfile`, `target: pumi-staging`): `.NET 10` Modular Monolith chạy cạnh `Python 3.12` FastAPI + LangGraph trên `127.0.0.1:8000` (xác thực qua `X-Pumi-Service-Token`). Image này chạy gọn trong `0.25 vCPU / 0.5 GiB` trên Azure Container Apps và Render Free, giảm hẳn độ trễ liên vùng giữa API và AI, kèm công tắc tắt khẩn cấp `PUMI_COLOCATED=false`.

![Pumo System and Agentic AI Architecture Blueprint](docs/assets/pumo-architecture.png)

### 6 Bounded Contexts (30 `.csproj` · 23 EF Core Migrations)

Mỗi module giữ schema PostgreSQL riêng theo Clean Architecture (`Domain`, `Application`, `Infrastructure`, `API`, `Contracts`). Giao tiếp chéo chỉ đi qua `Contracts` và `InProcessIntegrationEventBus`, không JOIN trực tiếp sang bảng của module khác.

| Module / Tầng               | Phạm vi xử lý                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**              | Đăng ký/đăng nhập JWT, cookie `HttpOnly` tách User/Mod (`__Host-pumo-*`), OTP Brevo HTTPS, Google OAuth 2.0, khoá/mở tài khoản & Mod Portal.             |
| **`Ledger`**                | Ví nguồn, giao dịch thu/chi/chuyển khoản cặp, đối soát số dư, SePay OAuth 2.0 đa người dùng & webhook biến động số dư.                                   |
| **`Planning`**              | Chu kỳ ngân sách theo ví mục đích, hạn mức chi tiêu, quỹ mục tiêu tiết kiệm & kiểm soát số dư chưa phân bổ.                                              |
| **`Recurring`**             | Lịch thu/chi định kỳ, lookahead 7 ngày, xác nhận/bỏ qua/phân loại nguyên tử & chống trùng kỳ khi sửa lịch.                                               |
| **`Notifications`**         | Thông báo in-app, cảnh báo Mod Portal, tuỳ chọn email theo loại sự kiện & hàng đợi Brevo HTTPS (`noreply@pumo.uk`).                                      |
| **`Pumi`**                  | Điều phối `PumiAgentLoop`, chạy 15 tool (`PumiToolbox`), kiểm chứng số liệu, `PumiToolAudit` không PII & dự báo dòng tiền.                               |
| **`Pumo.BuildingBlocks.*`** | `AdvisoryLockNamespaces`, `PostgresUnitOfWork`, `LeaderPeriodicWorker`, `PostgresWorkerLeaderLock`, `InProcessIntegrationEventBus`, `ClientIpPartition`. |

### 9 PostgreSQL Advisory Locks

Thay vì dựng thêm Redis cho một đồ án chạy Consumption plan, Pumo tuần tự hóa toàn bộ luồng nhạy cảm bằng 9 namespace khóa `hashtextextended` khai báo tại [`AdvisoryLockNamespaces.cs`](apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs):

| Namespace          | Seed | Ngăn chặn rủi ro gì                                                                                                  |
| ------------------ | :--: | -------------------------------------------------------------------------------------------------------------------- |
| `Owner`            | `0`  | Race-condition trên số dư/ngân sách của cùng 1 user giữa `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`. |
| `Email`            | `11` | Đăng ký trùng email, spam OTP, xung đột đổi mật khẩu và kiểm duyệt.                                                  |
| `IdentityLookup`   | `12` | Nhân đôi tài khoản khi ánh xạ subject OAuth/OIDC (Google).                                                           |
| `ProviderAccount`  | `13` | Hai người dùng cùng liên kết một tài khoản ngân hàng SePay.                                                          |
| `BankConnection`   | `14` | Xung đột làm mới OAuth token và đăng ký webhook SePay.                                                               |
| `Notification`     | `23` | Phát hành trùng thông báo hoặc ghi đè tuỳ chọn email.                                                                |
| `ModAlert`         | `24` | Gom nhóm cảnh báo bảo mật (`coalescing`) trên Mod Portal.                                                            |
| `WorkerLeader`     | `91` | Chạy trùng background sweep khi scale nhiều replica (`LeaderPeriodicWorker`).                                        |
| `StartupMigration` | `97` | Xung đột EF Core DDL migration lúc rolling deploy.                                                                   |

## Bên trong Pumi: Zero-Trust Agentic AI

Python Agent không có chuỗi kết nối database, không giữ secret ngân hàng và không tự ghi dữ liệu. Hai tiến trình giao tiếp qua hợp đồng OpenAPI v1 tại [`apps/pumi-agent/contracts/`](apps/pumi-agent/contracts/) (được test chéo cả hai đầu trong CI).

![Inside 1 Pumi Turn: Zero-Trust Agentic Loop](docs/assets/pumo-agentic-loop.png)

Mỗi lượt chat bị khóa cứng bởi [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs):

- `MaxRounds = 3`, `MaxCallsPerRound = 4`, `MaxArgumentLength = 2000`, `TurnLimit = 8500ms`.
- **Tự sửa 1 lần:** nếu câu trả lời nháp do Gemini sinh ra chứa con số lệch `facts[]`, backend chặn bản nháp (không bao giờ lộ lên UI) và yêu cầu mô hình sửa đúng 1 lần trong cùng ngân sách `8.5s`.
- **Audit sạch PII (`PumiToolAudit`):** chỉ ghi `(Tool, ArgumentKeys, DurationMs, Rows, Outcome)` để đo hiệu năng và debug.
- **Proposal-Only:** mọi thao tác ghi chỉ sinh thẻ nháp (`create_transaction_draft`), người dùng bấm xác nhận mới ghi xuống sổ.

| Nhóm                              | 15 Tool allowlist (`PumiToolbox.cs`)                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Tra cứu & tìm kiếm**            | `get_balances`, `get_cashflow`, `query_transactions`, `search_transactions`                      |
| **Phân tích, so sánh & dự báo**   | `compare_periods`, `get_spending_anomalies`, `get_forecast`, `check_affordability`, `get_streak` |
| **Ngân sách, mục tiêu & định kỳ** | `get_budget_status`, `suggest_budget`, `plan_spending`, `get_goals`, `get_upcoming_recurring`    |
| **Ghi nhận có xác nhận**          | `create_transaction_draft` _(chỉ tạo bản nháp)_                                                  |

## Quy trình Human + AI Agents & DevOps

Codex, Antigravity, Copilot và CodeRabbit đều tuân theo cùng một luật gốc tại [`AGENTS.md`](AGENTS.md). Mọi task code đều tách `git worktree` riêng từ `origin/main`. Production chỉ được triển khai sau khi `ci.yml` (Application checks) pass ở job `verify`; các workflow còn lại chạy theo sự kiện hoặc theo đường dẫn thay đổi, và `build-reports.yml` chỉ chạy thủ công.

![Pumo Human and Autonomous AI Engineering Workflow Blueprint](docs/assets/pumo-ai-workflow.png)

| Pipeline / Bot                                   | Kiểm tra gì                                                                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **`ci.yml`** (_Application checks_)              | Fast CI 2 chế độ theo `paths-ignore` & `changes`: Web zero-leak, Playwright E2E, `.NET 10` + PostgreSQL 18 (`notExecuted = 0`), Docker build. |
| **`pumi-agent.yml`** (_Pumi Agent checks_)       | OpenAPI v1 contract, `ruff`, `pytest`, Aspire manifest wiring (`check_deployment.py`), publish isolation & `pumi-live`.                       |
| **`codeql.yml`** (_CodeQL SAST_)                 | Quét bảo mật tĩnh 3 ngôn ngữ: C# (manual build `.NET 10`), JavaScript/TypeScript và Python.                                                   |
| **`docs-check.yml`** (_Documentation checks_)    | `prettier --check`, TS AST JSDoc, Python AST docstring, liên kết Markdown qua Pandoc (`report.py check --links`) và `unittest`.               |
| **`deploy-staging.yml`** (_Deploy Staging_)      | Tự động triển khai bản gộp (`target: pumi-staging`) lên Cloudflare Pages và Render khi merge `main`.                                          |
| **`deploy-prod.yml`** (_Deploy Production_)      | Chỉ chạy khi con người duyệt **tag `v*`** rồi deploy lên Azure Static Web Apps + Azure Container Apps.                                        |
| **`build-reports.yml`** (_Build report preview_) | Xuất bản xem trước báo cáo học phần từ Markdown qua Pandoc.                                                                                   |
| **CodeRabbit** (`.coderabbit.yaml`)              | Tóm tắt PR & bắt edge-case bằng tiếng Việt (`profile: chill`, non-blocking, bỏ qua AI logs và lockfiles).                                     |
| **Dependabot** (`.github/dependabot.yml`)        | Quét bản vá hàng ngày cho NuGet, pnpm, uv và GitHub Actions.                                                                                  |

| Tầng kiểm thử                  | Quy mô trên `origin/main`                                    | Phạm vi                                                                                              |
| ------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| **Backend Integration & Unit** | **47** file · **320+** `[Fact]/[Theory]`                     | xUnit + PostgreSQL 18 thật (`SecurityHardeningTests.cs`, race-condition, SePay webhook, migrations). |
| **Frontend Unit & Component**  | **74** file · **454** tests                                  | Vitest + Testing Library + tích hợp HTTP Gateway ↔ Mock API server.                                  |
| **End-to-End Browser & API**   | **21** Sandbox specs + **10** API specs + `tests/pumi-live/` | Playwright (Desktop & Mobile `≤900px`, dual-mode, cookie isolation, Pumi live stack).                |
| **Pumi Agent & Contract**      | **7** file (`pytest` 184 ca parametrized) + `pumi-eval/`     | OpenAPI v1 JSON Schema validation (`.NET ↔ Python`), `ruff`, TLS & chất lượng LLM.                   |

Telemetry được đẩy qua **OpenTelemetry (`OTLP`) → Better Stack Telemetry** (structured logs, correlation ID, cảnh báo spike `5xx`, lỗi Gemini `502` và SePay retry). Uptime monitors chỉ ping các trang tĩnh (`pumo.uk`, `mod.pumo.uk`) để container Consumption (`minReplicas: 0`) không bị đánh thức vô ích; Azure Startup Probe có grace period `120s`.

## Môi trường & Chạy local

| Môi trường     | Web & Mod Portal                                          | API (kèm loopback Pumi Agent) | Hạ tầng                                                  |
| -------------- | --------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| **Production** | `https://pumo.uk` · `https://mod.pumo.uk`                 | `https://api.pumo.uk`         | Azure Static Web Apps + Azure Container Apps Consumption |
| **Staging**    | `https://staging.pumo.uk` · `https://mod.staging.pumo.uk` | `https://api-staging.pumo.uk` | Cloudflare Pages + Render                                |

Yêu cầu: .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang chạy.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Aspire (`apphost.cs`) tự dựng PostgreSQL 18, API, Vite và tự cấp JWT/service token cục bộ nên không cần tạo `.env`. Mở `http://127.0.0.1:5173/Pumo/` (tài khoản sandbox: `kimhuu@example.com` / `PumoDemo!2026`) hoặc kiểm tra `http://127.0.0.1:3001/health`.

```bash
# Chỉ chạy frontend sandbox (không cần API)
pnpm --filter @pumo/web dev

# Chỉ chạy backend ASP.NET Core (cần ConnectionStrings__Pumo & Identity__SigningKey)
dotnet run --project apps/Pumo.Api.csproj
```

> [!TIP]
> Để nối giao diện local với API thật qua Aspire, đặt `$env:VITE_PUMO_API_MODE = "true"` (PowerShell) hoặc `export VITE_PUMO_API_MODE=true` (bash) trước khi chạy `pnpm dev` (hoặc chạy `VITE_PUMO_API_MODE=true pnpm dev`).

## Bản đồ mã nguồn

| Thành phần                                                                                  | Đường dẫn                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Điểm khởi chạy API, DI, đăng ký 6 module & feature flags                                    | [`apps/Program.cs`](apps/Program.cs)                                                                                                                                  |
| CORS, Brevo HTTPS email, rate-limiting theo IP & security headers                           | [`apps/Startup/`](apps/Startup/)                                                                                                                                      |
| 9 PostgreSQL Advisory Locks                                                                 | [`AdvisoryLockNamespaces.cs`](apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs)                                                        |
| 6 bounded contexts (`Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`) | [`apps/modules/`](apps/modules/)                                                                                                                                      |
| Vòng lặp Agent (`8.5s`), tự sửa 1 lần & 15 tools allowlist                                  | [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs) · [`PumiToolbox.cs`](apps/modules/Pumi/Pumi.Application/PumiToolbox.cs)                     |
| Python LangGraph, prompts & hợp đồng OpenAPI v1                                             | [`recognition.py`](apps/pumi-agent/src/pumi/graphs/recognition.py) · [`prompts.py`](apps/pumi-agent/src/pumi/prompts.py) · [`contracts/`](apps/pumi-agent/contracts/) |
| Giao diện React 19, chat Pumi & SePay callback                                              | [`apps/web/src/features/pumi/`](apps/web/src/features/pumi/) · [`sepay-callback.html`](apps/web/public/sepay-callback.html)                                           |
| Local Aspire orchestrator & Dockerfile gộp (`pumi-staging`)                                 | [`apphost.cs`](apphost.cs) · [`Dockerfile`](Dockerfile)                                                                                                               |
| Workflows CI/CD, CodeQL, luật AI agents & tài liệu kỹ thuật                                 | [`.github/workflows/`](.github/workflows/) · [`AGENTS.md`](AGENTS.md) · [`docs/guides/`](docs/guides/README.md)                                                       |
| Đề bài, 4 `.docx` template & 8 PDF khóa trước (lưu ngoài `main`)                            | [`archive/course-references`](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references)                                                           |

<details>
<summary><strong>Quyết định thiết kế & trade-offs</strong></summary>

- **Modular Monolith + loopback thay vì Microservices:** Giữ ranh giới domain sạch (6 schema riêng, giao tiếp qua `Contracts`/Event Bus) mà không gánh chi phí mạng, distributed transaction hay vận hành 6 container rời trên ngân sách Azure Consumption (`0.25 vCPU / 0.5 GiB`).
- **Python Agent không nối thẳng PostgreSQL:** Tách quyền suy luận ngôn ngữ ra khỏi dữ liệu tài chính; mọi phép tính tiền và xác thực quyền sở hữu đều do C# kiểm soát.
- **PostgreSQL Advisory Locks thay vì Redis:** Tránh thêm một dịch vụ hạ tầng có phí trong khi lượng truy cập hiện tại được tuần tự hóa an toàn ngay trên DB chính (`Owner`, `ProviderAccount`, `BankConnection`, `WorkerLeader`).
- **Kill-switch `PUMI_COLOCATED=false`:** Khi Gemini lỗi `502` kéo dài hoặc cần cô lập dịch vụ AI, tắt loopback Agent không làm ảnh hưởng các nghiệp vụ ví/ngân sách cốt lõi.
- **Uptime Monitor chỉ ping trang tĩnh:** API chạy `minReplicas: 0`; ping định kỳ vào API giữ container nóng và tốn credit vô ích, nên lỗi backend thật đi qua OTLP Log Alerts của Better Stack.

</details>

<details>
<summary><strong>Biến môi trường (Production / Staging / Tùy chọn)</strong></summary>

`.env.example` ở gốc là file tham khảo. ASP.NET Core và AppHost đọc biến từ môi trường tiến trình khi chạy.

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
<summary><strong>Lệnh kiểm thử &amp; xuất báo cáo môn học</strong></summary>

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

Báo cáo HTML cần Pandoc (thêm `$PWD/.tools/pandoc/bin` vào `PATH` nếu dùng bản cục bộ). `pnpm submission:zip` xuất PDF từ HTML qua Playwright/Chromium và đóng gói vào `submissions/templateN/`. Xem thêm [hướng dẫn đóng gói](docs/guides/submission-guide.md) và [quy ước đóng góp](CONTRIBUTING.md).

</details>
