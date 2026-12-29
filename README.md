<div align="center">
  <img src="apps/web/public/icons/icon-192.png" alt="Pumo logo" width="76" height="76" />
  <h1>Pumo · Trợ lý tài chính cá nhân Pumi</h1>
  <p>
    <strong>Cẩm nang kỹ thuật toàn diện — đọc một trang hiểu trọn Pumo từ nghiệp vụ, kiến trúc bên trong đến CI/CD &amp; DevOps</strong><br />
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

> [!NOTE]
> **Mục lục nhanh (đọc từ trên xuống để nắm trọn Pumo trong ~10 phút):**
> [Chương 1: Nghiệp vụ trong 60s](#chương-1--bức-tranh-nghiệp-vụ-pumo-trong-60-giây) ·
> [Chương 2: Kiến trúc & 9 Advisory Locks](#chương-2--kiến-trúc-tổng-thể-6-bounded-contexts--9-postgresql-advisory-locks) ·
> [Chương 3: 4 luồng chạy thực tế](#chương-3--đi-theo-4-luồng-chạy-thực-tế-end-to-end-walkthroughs) ·
> [Chương 4: Bên trong Pumi Agentic AI (15 tools)](#chương-4--bên-trong-pumi-agentic-ai-zero-trust-guardrails--15-tools) ·
> [Chương 5: Muốn sửa X thì mở file nào?](#chương-5--bản-đồ-muốn-sửa-x-thì-mở-file-nào) ·
> [Chương 6: Human + AI Workflow, CI/CD & SRE](#chương-6--quy-trình-human--autonomous-ai-cicd--better-stack-sre) ·
> [Chương 7: Vận hành, Cấu trúc & Hỏi–Đáp](#chương-7--môi-trường-vận-hành-khởi-chạy-nhanh--cẩm-nang-hỏiđáp)

---

## Chương 1 — Bức tranh nghiệp vụ Pumo trong 60 giây

Nếu lâu ngày quay lại dự án, bạn chỉ cần nhớ đúng **5 khái niệm cốt lõi** sau là hiểu toàn bộ Pumo giải quyết bài toán gì:

1. **Ví nguồn (`Source Wallets`):** Nơi tiền thật đang nằm — có thể là ví tiền mặt nhập tay hoặc tài khoản ngân hàng đồng bộ tự động qua **SePay OAuth 2.0 + Webhook**.
2. **Ví mục đích (`Purpose Wallets` / Envelope Budgeting):** Người dùng chia tiền ra từng hũ theo mục tiêu (Ăn uống, Di chuyển, Giải trí, Học tập…) trong mỗi chu kỳ ngân sách.
3. **Số dư chưa phân bổ an toàn (`Safe Unallocated`):** Phần tiền còn lại trong các ví nguồn sau khi trừ đi các khoản đã phân bổ vào ví mục đích/mục tiêu tiết kiệm — là con số Pumi dùng để trả lời câu hỏi _"mình mua nổi món 500k không?"_.
4. **Lịch định kỳ (`Recurring`) & Thông báo (`Notifications`):** Các khoản thu/chi lặp lại (tiền trọ, internet, lương…) được tính trước 7 ngày (`lookahead`), nhắc đúng hạn trong app và qua email **Brevo**.
5. **Trợ lý Pumi (`Agentic AI`):** Không chỉ chat cho vui — Pumi tự lập kế hoạch gọi **15 công cụ đọc/đề xuất** trên số liệu thật của chính bạn, bóc tách hóa đơn ảnh bằng Gemini Vision, phát hiện chi tiêu bất thường, dự báo dòng tiền và chỉ tạo **bản nháp** để bạn bấm xác nhận.

---

## Chương 2 — Kiến trúc tổng thể, 6 Bounded Contexts & 9 PostgreSQL Advisory Locks

Cả **Staging** và **Production** vận hành cùng một container image gộp (`Dockerfile`, `target: pumi-staging`): API **`.NET 10` Modular Monolith** đặt cạnh tiến trình loopback **`Python 3.12` FastAPI + LangGraph** (`127.0.0.1:8000`, xác thực bằng `X-Pumi-Service-Token`). Thiết kế này chạy gọn trong `0.25 vCPU / 0.5 GiB` trên Azure Container Apps và Render Free, triệt tiêu độ trễ mạng liên vùng giữa `.NET` và `Python`, đồng thời có **kill-switch tức thì** qua `PUMI_COLOCATED=false`.

![Pumo System and Agentic AI Architecture Blueprint](docs/assets/pumo-architecture.png)

### 2.1. `.NET 10` Modular Monolith (6 Bounded Contexts · 30 Projects)

Mỗi module tuân thủ Clean Architecture (`Domain` → `Application` → `Infrastructure` → `API` + `Contracts`) với **schema PostgreSQL riêng** và **23 EF Core migrations**. Các module chỉ giao tiếp chéo qua `Contracts` và `InProcessIntegrationEventBus` (không JOIN thẳng sang bảng của module khác).

| Module / Tầng               | Trách nhiệm cốt lõi                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**              | Đăng ký/đăng nhập JWT + HttpOnly cookie tách biệt User/Mod (`__Host-pumo-*`), OTP qua Brevo HTTPS, Google OAuth 2.0, khoá/mở tài khoản & Mod Portal.           |
| **`Ledger`**                | Ví nguồn (tiền mặt, ngân hàng), giao dịch thu/chi/chuyển khoản cặp, đối soát số dư, SePay OAuth 2.0 đa người dùng & webhook biến động số dư.                   |
| **`Planning`**              | Chu kỳ ngân sách theo ví mục đích, hạn mức chi tiêu, phân bổ mục tiêu tiết kiệm & tự động kiểm soát số dư chưa phân bổ.                                        |
| **`Recurring`**             | Lịch thu/chi định kỳ, tính trước 7 ngày (`lookahead`), xác nhận/bỏ qua/phân loại nguyên tử (atomic) và chống trùng kỳ khi chỉnh sửa lịch.                      |
| **`Notifications`**         | Thông báo trong ứng dụng, cảnh báo Mod Portal, tuỳ chọn email theo từng loại sự kiện & hàng đợi gửi mail Brevo HTTPS API (`noreply@pumo.uk`).                  |
| **`Pumi`**                  | Điều phối vòng lặp Agent (`PumiAgentLoop`), thực thi 15 tool (`PumiToolbox`), kiểm chứng số liệu, nhật ký không chứa PII (`PumiToolAudit`) & dự báo dòng tiền. |
| **`Pumo.BuildingBlocks.*`** | `AdvisoryLockNamespaces`, `PostgresUnitOfWork`, `LeaderPeriodicWorker`, `PostgresWorkerLeaderLock`, `InProcessIntegrationEventBus`, `ClientIpPartition`.       |

### 2.2. Đồng bộ đồng thời & chống Race-Condition (PostgreSQL 18 Advisory Locks)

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

---

## Chương 3 — Đi theo 4 luồng chạy thực tế (End-to-End Walkthroughs)

Cách nhanh nhất để hiểu lại toàn bộ code là đi theo **4 hành trình dữ liệu thật** từ lúc người dùng bấm nút đến lúc lưu xuống DB:

### Luồng A — Đăng nhập, OTP Brevo & tách phiên User/Mod

1. Người dùng mở `https://pumo.uk` (hoặc Moderator mở `https://mod.pumo.uk`).
2. `Identity` lấy khoá `Email (11)` để chống tạo tài khoản/gửi OTP trùng lặp.
3. Mã OTP được gửi qua **[`BrevoOtpEmailSender.cs`](apps/Startup/BrevoOtpEmailSender.cs)** bằng HTTPS cổng `443` từ `Pumo <noreply@pumo.uk>` (đã xác thực SPF/DKIM/DMARC). Với Google Login, server tự xác thực ID Token phía backend.
4. Backend phát hành cookie **`HttpOnly` tiền tố `__Host-pumo*`** tách biệt hoàn toàn giữa User và Mod, giữa Staging và Production — chặn đứng nguy cơ lộ token qua XSS hoặc dùng chéo cookie giữa các cổng.

### Luồng B — Đồng bộ ngân hàng thật qua SePay (OAuth 2.0 + Webhook)

1. Người dùng bấm liên kết ngân hàng → hoàn tất OAuth trên SePay → quay về [`sepay-callback.html`](apps/web/public/sepay-callback.html).
2. Backend giữ khoá `BankConnection (14)` và `ProviderAccount (13)` để đảm bảo một tài khoản ngân hàng không thể bị 2 user cùng liên kết.
3. Token OAuth được mã hoá trước khi lưu PostgreSQL; hệ thống tự gọi API SePay đăng ký webhook riêng `/api/v1/sepay/webhook/{userId}`.
4. Khi có biến động số dư, webhook đổ về `Ledger` dưới khoá `Owner (0)` → ghi giao dịch chưa phân loại và cập nhật trạng thái đối soát tức thì.

### Luồng C — Một câu hỏi thật gửi cho Pumi (Agentic Loop `8.5s`)

1. Người dùng hỏi _"mua nổi món 500k không?"_ trên giao diện chat ([`apps/web/src/features/pumi/`](apps/web/src/features/pumi/)).
2. `.NET 10` xác thực cookie, mở [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs), gắn bộ đếm giới hạn `8500ms` và gọi sang Python Agent qua loopback `127.0.0.1:8000` (header `X-Pumi-Service-Token`).
3. Python **`LangGraph`** ([`recognition.py`](apps/pumi-agent/src/pumi/graphs/recognition.py)) + Gemini `2.5 Flash` trả về danh sách `tool_calls[]` (ví dụ `get_budget_status`, `check_affordability`).
4. **`.NET` tự thực thi** các tool đó trong [`PumiToolbox.cs`](apps/modules/Pumi/Pumi.Application/PumiToolbox.cs) bằng quyền của đúng user đó → thu về `facts[]` chính xác tuyệt đối từ DB.
5. Python Agent diễn đạt câu trả lời tiếng Việt dựa trên `facts[]` → `.NET` kiểm chứng số liệu (nếu lệch, chặn bản nháp và cho tự sửa đúng 1 lần) → ghi `PumiToolAudit` không chứa PII → hiển thị lên UI.

### Luồng D — Frontend Dual-Mode & `.NET Aspire` Local Dev

- Cùng một giao diện React 19 / Vite 8 / Tailwind CSS 4 / PWA chạy qua 2 adapter: **`LocalSandboxGateway`** (dùng dữ liệu demo offline, phục vụ `21` E2E specs không cần DB) và **`HttpWorkspaceGateway`** (gọi API thật, bật bằng biến `VITE_PUMO_API_MODE=true`).
- Khi phát triển local, chỉ cần `pnpm dev`: **[`apphost.cs`](apphost.cs)** (`.NET Aspire`) tự dựng PostgreSQL 18, API `.NET 10`, web Vite và container Pumi Agent, đồng thời tự cấp khóa JWT & service token mà **không cần tạo file `.env`**.

---

## Chương 4 — Bên trong Pumi Agentic AI (Zero-Trust, Guardrails & 15 Tools)

> [!IMPORTANT]
> **Nguyên tắc Zero-Trust với LLM:** Python Agent **không kết nối database**, **không giữ secret ngân hàng/người dùng** và **không được phép tự ghi dữ liệu**. Mọi số liệu tài chính đều do `.NET 10` tính toán, xác thực quyền sở hữu và kiểm chứng lại trước khi trả về UI.

Hai tiến trình giao tiếp qua hợp đồng **OpenAPI v1** dùng chung tại [`apps/pumi-agent/contracts/`](apps/pumi-agent/contracts/) (được kiểm thử chéo hai chiều trong CI). Mỗi lượt chat chịu sự kiểm soát cứng từ [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs):

- **Giới hạn cứng (Deterministic Limits):** `MaxRounds = 3` vòng lặp, `MaxCallsPerRound = 4` tool call/vòng, `MaxArgumentLength = 2000` ký tự và `TurnLimit = 8500ms`.
- **Tự sửa 1 lần (1-Shot Self-Correction):** Nếu câu trả lời nháp do LLM sinh ra chứa số liệu không khớp `facts[]`, backend chặn bản nháp (không bao giờ lộ lên UI) và yêu cầu sửa lại đúng 1 lần trong cùng ngân sách `8.5s`.
- **Audit không chứa dữ liệu nhạy cảm (`PumiToolAudit`):** Chỉ ghi `(Tool, ArgumentKeys, DurationMs, Rows, Outcome)` — không lưu giá trị tham số, nội dung câu hỏi hay số tiền của người dùng.
- **Ghi dữ liệu theo cơ chế bản nháp (Proposal-Only):** Mọi yêu cầu ghi chỉ tạo thẻ nháp để người dùng bấm xác nhận trực tiếp.

| Nhóm chức năng                    | 15 Tool allowlist (`PumiToolbox.cs`)                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Tra cứu & tìm kiếm**            | `get_balances`, `get_cashflow`, `query_transactions`, `search_transactions`                      |
| **Phân tích, so sánh & dự báo**   | `compare_periods`, `get_spending_anomalies`, `get_forecast`, `check_affordability`, `get_streak` |
| **Ngân sách, mục tiêu & định kỳ** | `get_budget_status`, `suggest_budget`, `plan_spending`, `get_goals`, `get_upcoming_recurring`    |
| **Ghi nhận có xác nhận**          | `create_transaction_draft` _(chỉ sinh bản nháp, không tự ghi sổ)_                                |

---

## Chương 5 — Bản đồ "Muốn sửa X thì mở file nào?"

| Bạn muốn sửa / tìm hiểu…                                     | Mở đúng đường dẫn này                                                                                          |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Điểm khởi chạy API, DI, đăng ký 6 module & feature flags     | [`apps/Program.cs`](apps/Program.cs)                                                                           |
| CORS allow-list (`pumo.uk`, `mod.*`, `staging.*`)            | [`apps/Startup/CorsExtensions.cs`](apps/Startup/CorsExtensions.cs)                                             |
| Gửi email OTP / thông báo qua Brevo HTTPS API                | [`apps/Startup/BrevoOtpEmailSender.cs`](apps/Startup/BrevoOtpEmailSender.cs)                                   |
| ForwardedHeaders & rate-limiting theo IP thật                | [`apps/Startup/ProxyAndRateLimitExtensions.cs`](apps/Startup/ProxyAndRateLimitExtensions.cs)                   |
| 9 PostgreSQL Advisory Locks chống race-condition             | [`AdvisoryLockNamespaces.cs`](apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs) |
| Giới hạn vòng lặp, tự sửa 1 lần & kiểm chứng số liệu Pumi    | [`PumiAgentLoop.cs`](apps/modules/Pumi/Pumi.Application/PumiAgentLoop.cs)                                      |
| Khai báo & thực thi 15 tool của Pumi                         | [`PumiToolbox.cs`](apps/modules/Pumi/Pumi.Application/PumiToolbox.cs)                                          |
| Đồ thị `LangGraph` điều phối ý định / OCR / câu trả lời      | [`recognition.py`](apps/pumi-agent/src/pumi/graphs/recognition.py)                                             |
| System prompt & phong cách trả lời tiếng Việt của Pumi       | [`prompts.py`](apps/pumi-agent/src/pumi/prompts.py)                                                            |
| Hợp đồng OpenAPI v1 dùng chung giữa `.NET` ↔ `Python`        | [`apps/pumi-agent/contracts/`](apps/pumi-agent/contracts/)                                                     |
| Giao diện chat Pumi, thẻ đề xuất & chụp hóa đơn              | [`apps/web/src/features/pumi/`](apps/web/src/features/pumi/)                                                   |
| Trang hứng OAuth callback từ SePay                           | [`apps/web/public/sepay-callback.html`](apps/web/public/sepay-callback.html)                                   |
| Cấu hình chạy local 1 lệnh (`pnpm dev`) bằng .NET Aspire     | [`apphost.cs`](apphost.cs)                                                                                     |
| Image gộp `.NET 10 + loopback Python Agent` (`pumi-staging`) | [`Dockerfile`](Dockerfile)                                                                                     |
| Toàn bộ CI/CD, CodeQL 3 ngôn ngữ & Deploy Staging/Prod       | [`.github/workflows/`](.github/workflows/)                                                                     |
| Luật chuẩn bắt buộc cho Codex / Antigravity / Copilot        | [`AGENTS.md`](AGENTS.md)                                                                                       |

---

## Chương 6 — Quy trình Human + Autonomous AI, CI/CD & Better Stack SRE

Dự án áp dụng quy trình kỹ thuật khép kín giữa **Con người**, **Autonomous AI Agents** (Codex, Antigravity, GitHub Copilot), **Automated Bots** (CodeRabbit, CodeQL, Dependabot) và **Better Stack SRE Telemetry**.

![Pumo Human and Autonomous AI Engineering Workflow Blueprint](docs/assets/pumo-ai-workflow.png)

### 6.1. Ma trận 7 GitHub Actions Workflows & 3 Automated Bots

| Workflow / Bot                                   | Vai trò chính                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`ci.yml`** (_Application checks_)              | Fast CI 2 chế độ theo `paths-ignore` & `changes`: chạy Web quality/zero-leak, Playwright E2E, `.NET 10` + PostgreSQL 18 (`notExecuted = 0`) & kiểm tra build Dockerfile. |
| **`pumi-agent.yml`** (_Pumi Agent checks_)       | Kiểm thử chéo OpenAPI v1 contract, `ruff`, `pytest`, Aspire manifest wiring (`check_deployment.py`), publish isolation & `pumi-live`.                                    |
| **`codeql.yml`** (_CodeQL SAST_)                 | Quét bảo mật tĩnh **3 ngôn ngữ**: C# (manual build `.NET 10`), JavaScript/TypeScript và Python.                                                                          |
| **`docs-check.yml`** (_Documentation checks_)    | `prettier --check`, TS AST JSDoc check, Python AST docstring check, kiểm tra toàn bộ liên kết Markdown bằng Pandoc (`report.py check --links`) và `unittest`.            |
| **`deploy-staging.yml`** (_Deploy Staging_)      | Tự động triển khai bản gộp (`target: pumi-staging`) lên Cloudflare Pages & Render khi merge vào `main`.                                                                  |
| **`deploy-prod.yml`** (_Deploy Production_)      | Chỉ kích hoạt khi con người duyệt **tag `v*`** — build & deploy lên Azure Static Web Apps + Azure Container Apps.                                                        |
| **`build-reports.yml`** (_Build report preview_) | Xuất bản xem trước báo cáo học phần từ Markdown qua Pandoc.                                                                                                              |
| **CodeRabbit AI Reviewer** (`.coderabbit.yaml`)  | Tự động tóm tắt PR và bắt lỗi logic/edge-case bằng **tiếng Việt** (`profile: chill`, non-blocking, bỏ qua AI logs & lockfiles).                                          |
| **Dependabot** (`.github/dependabot.yml`)        | Quét bản vá hàng ngày cho NuGet, pnpm, uv và GitHub Actions; mọi PR nâng cấp đều phải đi qua đủ CI & CodeQL.                                                             |

### 6.2. Kim tự tháp kiểm thử & Better Stack Closed-Loop SRE

| Tầng kiểm thử                  | Quy mô trên `origin/main`                                     | Công cụ & Trọng tâm                                                                                  |
| ------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Backend Integration & Unit** | **47** file test · **320+** `[Fact]/[Theory]`                 | xUnit + PostgreSQL 18 thật (`SecurityHardeningTests.cs`, race-condition, SePay webhook, migrations). |
| **Frontend Unit & Component**  | **74** file test · **454** tests                              | Vitest + Testing Library + tích hợp HTTP Gateway ↔ Mock API server.                                  |
| **End-to-End Browser & API**   | **21** Sandbox specs + **10** API specs + `tests/pumi-live/`  | Playwright (Desktop & Mobile responsive `≤900px`, dual-mode, cookie isolation, Pumi live stack).     |
| **Pumi Agent & Contract**      | **7** file test (`pytest` 184 ca parametrized) + `pumi-eval/` | OpenAPI v1 JSON Schema validation (`.NET ↔ Python`), `ruff`, kiểm tra TLS & đánh giá chất lượng LLM. |

- **OpenTelemetry (`OTLP`) → Better Stack Telemetry:** Gom structured logs, correlation ID, traces độ trễ API/tool-call và cảnh báo spike `5xx` / Gemini `502` / SePay retry (lọc bỏ PII và secret).
- **Scale-to-0 Safe Monitoring:** Uptime monitors chỉ ping các trang tĩnh (`pumo.uk`, `mod.pumo.uk`) để không làm đánh thức vô ích container Consumption (`minReplicas: 0`); Azure Startup Probe có grace period `120s`.
- **Xử lý sự cố khép kín:** Tắt nhanh Python Agent bằng `PUMI_COLOCATED=false`, rollback revision trên Azure Container Apps, rồi tạo GitHub Issue kèm correlation ID để Human + AI sửa gốc rễ và bổ sung bài học mới vào `AGENTS.md`.

---

## Chương 7 — Môi trường vận hành, Khởi chạy nhanh & Cẩm nang Hỏi–Đáp

### 7.1. Môi trường vận hành

| Môi trường     | Web & Mod Portal                                          | API (kèm loopback Pumi Agent) | Hạ tầng                                                  |
| -------------- | --------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| **Production** | `https://pumo.uk` · `https://mod.pumo.uk`                 | `https://api.pumo.uk`         | Azure Static Web Apps + Azure Container Apps Consumption |
| **Staging**    | `https://staging.pumo.uk` · `https://mod.staging.pumo.uk` | `https://api-staging.pumo.uk` | Cloudflare Pages + Render                                |

### 7.2. Khởi chạy nhanh

Yêu cầu: .NET 10 SDK, Aspire CLI 17, Node.js 24, pnpm 12.14.0 và Docker đang chạy.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Mở giao diện tại `http://127.0.0.1:5173/Pumo/` hoặc kiểm tra API tại `http://127.0.0.1:3001/health`. Chạy riêng từng phần:

```bash
# Frontend sandbox (không cần API)
pnpm --filter @pumo/web dev

# Backend ASP.NET Core (cần ConnectionStrings__Pumo & Identity__SigningKey)
dotnet run --project apps/Pumo.Api.csproj
```

> [!TIP]
> Để kết nối giao diện local với API thật qua Aspire, đặt `$env:VITE_PUMO_API_MODE = "true"` (PowerShell) hoặc `export VITE_PUMO_API_MODE=true` (bash) trước khi chạy `pnpm dev` (hoặc chạy `VITE_PUMO_API_MODE=true pnpm dev`).

### 7.3. Cấu trúc kho mã nguồn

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
<summary><strong>Kiểm thử &amp; xuất báo cáo môn học</strong></summary>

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

<details>
<summary><strong>Hỏi nhanh đáp gọn kiến trúc (Ôn tập bảo vệ &amp; phỏng vấn)</strong></summary>

1. **Vì sao chọn Modular Monolith + Colocated Loopback thay vì tách Microservices?**
   Với quy mô đồ án và ngân sách Cloud miễn phí/Consumption (`0.25 vCPU / 0.5 GiB`), Modular Monolith giữ được ranh giới domain sạch (6 schema riêng, giao tiếp qua `Contracts`/Event Bus) mà không gánh chi phí mạng, distributed transaction hay vận hành 6–7 container rời. Python LangGraph chạy loopback cùng container để gọi nhau ở `127.0.0.1` với độ trễ gần như bằng 0.
2. **Vì sao Python Agent không được kết nối trực tiếp PostgreSQL?**
   Để giữ nguyên tắc **Zero-Trust với LLM**: tránh lộ thông tin tài chính/ngân hàng ra khỏi tầng phân quyền `.NET 10`. Python chỉ làm nhiệm vụ suy luận ngôn ngữ và lập kế hoạch `tool_calls[]`; mọi phép tính tiền và kiểm tra quyền sở hữu đều nằm ở C#.
3. **Làm sao chống double-spend, trùng webhook SePay hoặc chạy trùng worker khi scale ngang?**
   Nhờ **9 PostgreSQL Advisory Lock namespaces** (`AdvisoryLockNamespaces.cs`). Giao dịch/webhook của cùng 1 user xếp hàng trên `Owner (0)`, liên kết ngân hàng khoá trên `ProviderAccount (13)`/`BankConnection (14)`, và các job nền bầu đúng 1 leader bằng `WorkerLeader (91)`.
4. **Khi Gemini lỗi `502` hoặc quá tải thì tắt khẩn cấp thế nào?**
   Mỗi lượt Pumi bị chặn cứng ở `8500ms` và tự rơi về thông báo retry thân thiện. Nếu cần cô lập hẳn dịch vụ AI mà không tắt app chính, đặt `PUMI_COLOCATED=false` trên container rồi restart — toàn bộ tính năng tài chính lõi vẫn chạy bình thường.
5. **Vì sao Better Stack Uptime Monitor chỉ ping `pumo.uk` / `mod.pumo.uk` mà không ping thẳng API?**
   API Production chạy Azure Container Apps Consumption với `minReplicas: 0` (scale-to-0 để tiết kiệm chi phí). Ping liên tục vào API sẽ giữ container luôn nóng và tốn credit vô ích; còn lỗi backend thật được giám sát qua **OTLP Log Alerts** của Better Stack.

</details>

## Tài liệu liên quan

- [AGENTS.md](AGENTS.md) — Chuẩn kỹ thuật & an toàn bắt buộc cho AI agents
- [docs/guides/README.md](docs/guides/README.md) — Danh mục 7 hướng dẫn kỹ thuật cốt lõi
- [docs/guides/architecture-guide.md](docs/guides/architecture-guide.md) — Kiến trúc tổng thể & triển khai
- [docs/guides/pumi-agent-guide.md](docs/guides/pumi-agent-guide.md) — Thiết kế Pumi Agentic AI (15 tools)
- [docs/guides/modules-reference.md](docs/guides/modules-reference.md) — Tham chiếu 6 module nghiệp vụ
