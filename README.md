<div align="center">
  <img src="apps/web/public/icons/icon-192.png" alt="Pumo logo" width="76" height="76" />
  <h1>Pumo · Trợ lý tài chính cá nhân Pumi</h1>
  <p>
    <strong>Hệ thống quản lý tài chính cá nhân đa người dùng kết hợp Agentic AI có kiểm chứng số liệu</strong><br />
    .NET 10 Modular Monolith · React 19 / TypeScript / PWA · Python 3.12 FastAPI + LangGraph · PostgreSQL 18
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

<br />

|                Backend & Dữ liệu                |              Pumi Agentic AI               |              Concurrency & An toàn              |                    Kiểm thử & Tự động hóa                    |
| :---------------------------------------------: | :----------------------------------------: | :---------------------------------------------: | :----------------------------------------------------------: |
| **6 Modules · 30 `.csproj`**<br />23 Migrations | **15 Tools · 3 Rounds**<br />8.5s Hard Cap | **9 Advisory Locks**<br />Single-Leader Workers | **47 `.NET` · 74 Vitest · 31 E2E**<br />7 Workflows · 3 Bots |

---

## 1. Kiến trúc hệ thống & Pumi Agentic AI

Cả **Staging** và **Production** vận hành cùng một container image gộp (`Dockerfile`, `target: pumi-staging`): API **`.NET 10` Modular Monolith** đặt cạnh tiến trình loopback **`Python 3.12` FastAPI + LangGraph** (`127.0.0.1:8000`, xác thực bằng `X-Pumi-Service-Token`). Thiết kế này vừa tiết kiệm tài nguyên (chạy gọn trong `0.25 vCPU / 0.5 GiB` trên Azure Container Apps và Render Free), vừa loại bỏ độ trễ mạng liên vùng giữa `.NET` và `Python`, đồng thời có **kill-switch tức thì** qua `PUMI_COLOCATED=false`.

![Pumo System and Agentic AI Architecture Blueprint](docs/assets/pumo-architecture.png)

### 1.1. `.NET 10` Modular Monolith (6 Bounded Contexts · 30 Projects)

Mỗi module tuân thủ Clean Architecture (`Domain` → `Application` → `Infrastructure` → `API` + `Contracts`) với **schema PostgreSQL riêng** và **23 EF Core migrations**. Các module chỉ giao tiếp chéo qua `Contracts` và `InProcessIntegrationEventBus` (không JOIN thẳng sang bảng của module khác).

| Module / Tầng               | Trách nhiệm cốt lõi                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**              | Đăng ký/đăng nhập JWT + HttpOnly cookie tách biệt User/Mod (`__Host-pumo-*`), OTP qua Brevo HTTPS, Google OAuth 2.0, khoá/mở tài khoản & Mod Portal.           |
| **`Ledger`**                | Ví nguồn (tiền mặt, ngân hàng), giao dịch thu/chi/chuyển khoản cặp, đối soát số dư, SePay OAuth 2.0 đa người dùng & webhook biến động số dư.                   |
| **`Planning`**              | Chu kỳ ngân sách theo ví mục đích, hạn mức chi tiêu, phân bổ mục tiêu tiết kiệm & tự động kiểm soát số dư chưa phân bổ.                                        |
| **`Recurring`**             | Lịch thu/chi định kỳ, tính trước 7 ngày (lookahead), xác nhận/bỏ qua/phân loại nguyên tử (atomic) và chống trùng kỳ khi chỉnh sửa lịch.                        |
| **`Notifications`**         | Thông báo trong ứng dụng, cảnh báo Mod Portal, tuỳ chọn email theo từng loại sự kiện & hàng đợi gửi mail Brevo HTTPS API (`noreply@pumo.uk`).                  |
| **`Pumi`**                  | Điều phối vòng lặp Agent (`PumiAgentLoop`), thực thi 15 tool (`PumiToolbox`), kiểm chứng số liệu, nhật ký không chứa PII (`PumiToolAudit`) & dự báo dòng tiền. |
| **`Pumo.BuildingBlocks.*`** | `AdvisoryLockNamespaces`, `PostgresUnitOfWork`, `LeaderPeriodicWorker`, `PostgresWorkerLeaderLock`, `InProcessIntegrationEventBus`, `ClientIpPartition`.       |

### 1.2. Đồng bộ đồng thời & chống Race-Condition (PostgreSQL 18 Advisory Locks)

Toàn bộ luồng ghi tài chính, liên kết ngân hàng, đăng ký/OTP và rolling deploy được tuần tự hóa bằng **9 namespace khoá tư vấn** (`hashtextextended`) định nghĩa tập trung tại [`AdvisoryLockNamespaces.cs`](apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs):

| Lock Namespace     | Seed | Phạm vi & Mục đích                                                                                                    |
| ------------------ | :--: | --------------------------------------------------------------------------------------------------------------------- |
| `Owner`            | `0`  | Khoá trạng thái tài chính theo từng user, dùng chung giữa `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`. |
| `Email`            | `11` | Tuần tự hoá đăng ký, đăng nhập, OTP, đổi mật khẩu và kiểm duyệt theo email.                                           |
| `IdentityLookup`   | `12` | Chống race-condition khi ánh xạ external subject (OAuth/OIDC như Google).                                             |
| `ProviderAccount`  | `13` | Ngăn hai người dùng cùng liên kết một tài khoản ngân hàng ngoài.                                                      |
| `BankConnection`   | `14` | Tuần tự hoá làm mới OAuth token và đăng ký webhook SePay theo user.                                                   |
| `Notification`     | `23` | Khử trùng lặp khi phát hành thông báo và cập nhật tuỳ chọn email.                                                     |
| `ModAlert`         | `24` | Gom nhóm cảnh báo bảo mật (`coalescing`) cho Mod Portal.                                                              |
| `WorkerLeader`     | `91` | Bầu duy nhất **1 leader replica** cho `LeaderPeriodicWorker` khi scale ngang.                                         |
| `StartupMigration` | `97` | Khoá cấp session để tuần tự hoá EF Core DDL migration khi rolling deploy.                                             |

### 1.3. Bên trong Pumi Agentic AI (`PumiAgentLoop` ↔ `LangGraph`)

> [!IMPORTANT]
> **Nguyên tắc Zero-Trust với LLM:** Python Agent **không kết nối database**, **không giữ secret ngân hàng/người dùng** và **không được phép tự ghi dữ liệu**. Mọi số liệu tài chính đều do `.NET 10` tính toán, xác thực quyền sở hữu và kiểm chứng lại trước khi trả về UI.

Hai tiến trình giao tiếp qua hợp đồng **OpenAPI v1** dùng chung tại [`apps/pumi-agent/contracts/`](apps/pumi-agent/contracts/) (được kiểm thử chéo hai chiều trong CI). Mỗi lượt chat được khống chế chặt chẽ bởi [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs):

- **Giới hạn cứng (Deterministic Limits):** `MaxRounds = 3` vòng lặp, `MaxCallsPerRound = 4` tool call/vòng, `MaxArgumentLength = 2000` ký tự và `TurnLimit = 8500ms`.
- **Tự sửa 1 lần (1-Shot Self-Correction):** Nếu câu trả lời nháp do LLM sinh ra chứa số liệu không khớp với kết quả tool (`facts[]`), backend chặn bản nháp (không bao giờ lộ lên UI) và yêu cầu mô hình sửa lại đúng 1 lần trong cùng ngân sách `8.5s`.
- **Audit không chứa dữ liệu nhạy cảm (`PumiToolAudit`):** Chỉ ghi `(Tool, ArgumentKeys, DurationMs, Rows, Outcome)` — không lưu giá trị tham số, nội dung câu hỏi hay số tiền của người dùng.
- **Ghi dữ liệu theo cơ chế bản nháp (Proposal-Only):** Mọi yêu cầu ghi chỉ tạo thẻ nháp để người dùng bấm xác nhận trực tiếp.

#### Danh mục 15 Tool được phép (`PumiToolbox.cs`)

| Nhóm chức năng                    | Tool allowlist                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Tra cứu & tìm kiếm**            | `get_balances`, `get_cashflow`, `query_transactions`, `search_transactions`                      |
| **Phân tích, so sánh & dự báo**   | `compare_periods`, `get_spending_anomalies`, `get_forecast`, `check_affordability`, `get_streak` |
| **Ngân sách, mục tiêu & định kỳ** | `get_budget_status`, `suggest_budget`, `plan_spending`, `get_goals`, `get_upcoming_recurring`    |
| **Ghi nhận có xác nhận**          | `create_transaction_draft` _(chỉ sinh bản nháp, không tự ghi sổ)_                                |

Ở phía Python (`apps/pumi-agent/src/pumi/`), đồ thị `LangGraph` (`graphs/recognition.py`) kết hợp Gemini `2.5 Flash / Lite` (`providers/gemini.py`) xử lý lập kế hoạch gọi tool, phân tích câu nhập giao dịch tự nhiên, OCR ảnh hóa đơn (`receipts.py`) và diễn đạt câu trả lời tiếng Việt dựa trên `facts[]` đã xác thực.

### 1.4. Frontend Dual-Mode (`apps/web`) & Bảo mật biên mạng (`apps/Startup/`)

- **Kiến trúc Gateway hai chế độ:** Ứng dụng React 19 / Vite 8 / Tailwind CSS 4 / PWA chạy cùng một tập UI và domain selector trên cả **`LocalSandboxGateway`** (chạy thử offline hoàn toàn không cần API) lẫn **`HttpWorkspaceGateway`** (kết nối API thật).
- **Bảo mật lớp HTTP (`apps/Startup/`):**
  - Cookie `HttpOnly` tách biệt tuyệt đối giữa User và Mod Portal, giữa Staging và Production (`__Host-pumo-*`).
  - Rate-limiting theo IP thật (`ClientIpPartition` + `ForwardedHeaders` cho proxy Azure / Render).
  - Security Headers cứng (CSP, HSTS, anti-framing) và CORS allow-list chính xác theo origin (`pumo.uk`, `mod.pumo.uk`, `staging.pumo.uk`, `mod.staging.pumo.uk`).
- **Tích hợp ngoài:** SePay OAuth 2.0 + webhook theo từng người dùng (mã hoá token lưu DB), Google Identity OAuth 2.0 (verify ID token phía server), Brevo HTTPS Email API cổng `443` (`Pumo <noreply@pumo.uk>`, SPF/DKIM/DMARC verified).

---

## 2. Quy trình Human + Autonomous AI & DevOps

Dự án áp dụng quy trình kỹ thuật khép kín giữa **Con người**, **Autonomous AI Agents** (Codex, Antigravity, GitHub Copilot), **Automated Bots** (CodeRabbit, CodeQL, Dependabot) và **Better Stack SRE Telemetry**. Mọi công cụ AI tuân thủ cùng một hiến pháp duy nhất tại [`AGENTS.md`](AGENTS.md).

![Pumo Human and Autonomous AI Engineering Workflow Blueprint](docs/assets/pumo-ai-workflow.png)

### 2.1. Governance & Multi-Agent Worktree Protocol

- **`AGENTS.md` (Single Source of Truth):** Định nghĩa ranh giới kiến trúc, lệnh kiểm thử bắt buộc, quy tắc bảo mật (cấm lộ secret, cấm sửa thẳng `main`, cấm tự deploy Production khi chưa được duyệt tag `v*`). `.github/copilot-instructions.md` tham chiếu trực tiếp về `AGENTS.md`.
- **Cô lập bằng Git Worktree:** Mỗi task do AI thực hiện đều tách nhánh trên một thư mục `git worktree` riêng từ `origin/main`, tránh đụng độ workspace đang làm việc.
- **Khai báo minh bạch:** Mọi tương tác AI phục vụ đồ án được ghi nhận trung thực trong `docs/ai-logs/`.

### 2.2. Ma trận 7 GitHub Actions Workflows & 3 Automated Bots

| Workflow / Bot                                   | Vai trò chính                                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`ci.yml`** (_Application checks_)              | Fast CI 2 chế độ theo `paths-ignore` & `changes`: chạy Web quality/zero-leak, Playwright E2E, `.NET 10` + PostgreSQL 18 (`notExecuted = 0`) và kiểm tra build Dockerfile. |
| **`pumi-agent.yml`** (_Pumi Agent checks_)       | Kiểm thử chéo OpenAPI v1 contract, `ruff`, `pytest`, Aspire manifest wiring (`check_deployment.py`), publish isolation & `pumi-live`.                                     |
| **`codeql.yml`** (_CodeQL SAST_)                 | Quét bảo mật tĩnh **3 ngôn ngữ**: C# (manual build `.NET 10`), JavaScript/TypeScript và Python.                                                                           |
| **`docs-check.yml`** (_Documentation checks_)    | `prettier --check`, TS AST JSDoc check, Python AST docstring check, kiểm tra toàn bộ liên kết Markdown bằng Pandoc (`report.py check --links`) và `unittest`.             |
| **`deploy-staging.yml`** (_Deploy Staging_)      | Tự động triển khai bản gộp (`target: pumi-staging`) lên Cloudflare Pages & Render khi merge vào `main`.                                                                   |
| **`deploy-prod.yml`** (_Deploy Production_)      | Chỉ kích hoạt khi con người duyệt **tag `v*`** — build & deploy lên Azure Static Web Apps + Azure Container Apps.                                                         |
| **`build-reports.yml`** (_Build report preview_) | Xuất bản xem trước báo cáo học phần từ Markdown qua Pandoc.                                                                                                               |
| **CodeRabbit AI Reviewer** (`.coderabbit.yaml`)  | Tự động tóm tắt PR và bắt lỗi logic/edge-case bằng **tiếng Việt** (`profile: chill`, non-blocking, bỏ qua AI logs & lockfiles).                                           |
| **Dependabot** (`.github/dependabot.yml`)        | Quét bản vá hàng ngày cho NuGet, pnpm, uv và GitHub Actions; mọi PR nâng cấp đều phải đi qua đủ CI & CodeQL.                                                              |

### 2.3. Kim tự tháp kiểm thử (Multi-Layer Testing Fortress)

| Tầng kiểm thử                  | Quy mô trên `origin/main`                                     | Công cụ & Trọng tâm                                                                                  |
| ------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Backend Integration & Unit** | **47** file test · **320+** `[Fact]/[Theory]`                 | xUnit + PostgreSQL 18 thật (`SecurityHardeningTests.cs`, race-condition, SePay webhook, migrations). |
| **Frontend Unit & Component**  | **74** file test · **454** tests                              | Vitest + Testing Library + tích hợp HTTP Gateway ↔ Mock API server.                                  |
| **End-to-End Browser & API**   | **21** Sandbox specs + **10** API specs + `tests/pumi-live/`  | Playwright (Desktop & Mobile responsive `≤900px`, dual-mode, cookie isolation, Pumi live stack).     |
| **Pumi Agent & Contract**      | **7** file test (`pytest` 184 ca parametrized) + `pumi-eval/` | OpenAPI v1 JSON Schema validation (`.NET ↔ Python`), `ruff`, kiểm tra TLS & đánh giá chất lượng LLM. |

### 2.4. Observability & Vòng lặp phản hồi SRE (Closed-Loop Ops)

- **OpenTelemetry (`OTLP`) → Better Stack Telemetry:** Gom structured logs, correlation ID, traces độ trễ API/tool-call và cảnh báo spike `5xx` / lỗi Gemini `502` / SePay retry (lọc bỏ PII và secret).
- **Scale-to-0 Safe Monitoring:** Uptime monitors chỉ ping các trang tĩnh (`pumo.uk`, `mod.pumo.uk`) để không làm đánh thức vô ích container Consumption (`minReplicas: 0`); Azure Startup Probe cho phép grace period `120s`.
- **Phản ứng sự cố nhanh:** Tắt khẩn cấp loopback Python Agent bằng biến `PUMI_COLOCATED=false`, rollback revision trên Azure Container Apps, rồi tạo GitHub Issue kèm correlation ID để Human + AI xử lý tận gốc và bổ sung bài học mới vào `AGENTS.md`.

---

## 3. Môi trường vận hành & Khởi chạy nhanh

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

Aspire (`apphost.cs`) tự khởi động PostgreSQL 18, API, web và tự cấp JWT/service token cục bộ — **không cần tạo file `.env`**. Mở giao diện tại `http://127.0.0.1:5173/Pumo/` hoặc kiểm tra API tại `http://127.0.0.1:3001/health`.

Chạy riêng từng phần:

```bash
# Frontend sandbox (không cần API)
pnpm --filter @pumo/web dev

# Backend ASP.NET Core (cần ConnectionStrings__Pumo & Identity__SigningKey)
dotnet run --project apps/Pumo.Api.csproj
```

> [!TIP]
> Để kết nối giao diện local với API thật qua Aspire, đặt `$env:VITE_PUMO_API_MODE = "true"` (PowerShell) hoặc `export VITE_PUMO_API_MODE=true` (bash) trước khi chạy `pnpm dev` (hoặc chạy `VITE_PUMO_API_MODE=true pnpm dev`).

## Cấu trúc kho mã nguồn

| Đường dẫn                                                                                                   | Vai trò                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `AGENTS.md`                                                                                                 | Quy chuẩn kỹ thuật & an toàn bắt buộc cho mọi AI agent                                     |
| `.coderabbit.yaml`                                                                                          | Cấu hình CodeRabbit AI review tiếng Việt (`profile: chill`, non-blocking)                  |
| `apps/web/`                                                                                                 | Ứng dụng React 19 / Vite 8 / Tailwind CSS 4 (Desktop & Mobile PWA, dual-mode)              |
| `apps/Program.cs`, `apps/Startup/`                                                                          | Điểm khởi chạy, DI, CORS, rate-limiting, security headers, Brevo email, OTel               |
| `apps/building-blocks/`, `apps/shared/`                                                                     | `AdvisoryLockNamespaces`, UoW, leader workers, event bus, quy tắc dùng chung               |
| `apps/modules/`                                                                                             | 6 bounded contexts: `Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi` |
| `apps/pumi-agent/`                                                                                          | Dịch vụ Python FastAPI/LangGraph & hợp đồng OpenAPI v1 (`contracts/`)                      |
| `docs/assets/`                                                                                              | 2 sơ đồ vẽ tay Excalidraw (Kiến trúc & Human+AI/DevOps Workflow)                           |
| `docs/guides/`                                                                                              | 7 tài liệu kỹ thuật cốt lõi (kiến trúc, module, Pumi, contract, testing, nộp bài)          |
| `scripts/`                                                                                                  | Công cụ kiểm tra AST/docs, mock API, xuất báo cáo và đóng gói bài nộp                      |
| `tests/`                                                                                                    | 47 file test `.NET`, Playwright E2E, `pumi-live/`, `pumi-eval/` và fixture                 |
| `.github/`                                                                                                  | 7 GitHub Actions workflows, Dependabot, Copilot instructions & templates                   |
| [`archive/course-references`](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references) | Nhánh lưu trữ toàn bộ đề bài, template gốc & 8 PDF khóa trước (giữ `main` gọn nhẹ)         |
| `build/`, `submissions/`                                                                                    | Output sinh ra khi xuất báo cáo, không phải nội dung nguồn                                 |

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
