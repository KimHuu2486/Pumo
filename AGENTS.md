# AGENTS.md — Chuẩn làm việc cho AI trên repository Pumo

Tài liệu này là **nguồn quy tắc duy nhất (Single Source of Truth)** cho mọi AI coding/review agent làm việc trên Pumo.

## Tóm tắt hệ thống trong 30 giây

- **Backend `.NET 10` Modular Monolith (`apps/`):** 6 module (`Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`) dùng chung PostgreSQL 18 nhưng tách 6 schema độc lập; commit xuyên module nguyên tử trong 1 `DbTransaction` kèm pre-commit `InProcessIntegrationEventBus`; tuần tự hóa bằng 9 PostgreSQL Advisory Locks (không dùng Redis).
- **Frontend Web/PWA (`apps/web/`):** React 19, TypeScript, Vite 8, Tailwind CSS 4, chạy hai chế độ (`Sandbox` và `API Mode`) cùng ứng dụng tài liệu tương tác `Pumo Lab`.
- **Pumi Agent (`apps/pumi-agent/`):** Python 3.12, FastAPI, LangGraph, chạy loopback chung container (`target: pumi-staging`, `127.0.0.1:8000`) và **không** giữ thông tin đăng nhập database (Zero-Trust).

## Bản đồ mã nguồn (Codebase Map)

```text
apphost.cs                        # .NET Aspire AppHost điều phối API, Web, PostgreSQL 18
apps/
  Program.cs, Pumo.Api.csproj     # Composition Root của Core Backend
  Startup/                        # Migration + LeaderLock, CORS, Proxy/RateLimit, SecurityHeaders, Brevo, OTel
  building-blocks/                # ScopedDatabaseSession, PostgresUnitOfWork, InProcessIntegrationEventBus,
                                  # AdvisoryLockNamespaces, PostgresWorkerLeaderLock, LeaderPeriodicWorker
  shared/Pumo.Shared/             # Shared Kernel (AccountRoleNames, BusinessCalendar, InputRules)
  modules/{Identity,Ledger,Planning,Recurring,Notifications,Pumi}/
                                  # 5 tầng chuẩn: *.API, *.Application, *.Contracts, *.Domain, *.Infrastructure
  web/src/
    app/{ports,adapters/{http,sandbox},data,domain,models,platform,shell}
    features/*                    # auth, budgets, minimal, mod, notifications, overview, pumi, recurring, reports, settings, wallets
    lab/                          # Pumo Lab (api-catalog.ts, core-contracts.json, ArchitectureMap.tsx, Sandbox)
  landing/                        # Trang giới thiệu sản phẩm (about.pumo.uk)
  pumi-agent/                     # contracts/v1 (OpenAPI + fixtures), src/pumi, tests
tests/{api,e2e,e2e-api,pumi-eval,pumi-live}
scripts/                          # check-documentation.{mjs,py}, docs/report.py, mock-api/, submission/
```

## Định tuyến tài liệu theo tác vụ

Đọc **đúng 1 tài liệu** phù hợp với tác vụ thay vì nạp toàn bộ `docs/`:

| Tác vụ                                       | Đọc trước                                                                 | Nơi sửa chính                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Sửa module / thêm endpoint `.NET`            | [Kiến trúc & 6 module](docs/guides/architecture-guide.md) (Mục 2)         | `apps/modules/<M>/` + đồng bộ `apps/web/src/lab/core-contracts.json`                        |
| Sửa transaction, lock, chống trùng, worker   | [Kiến trúc & Concurrency](docs/guides/architecture-guide.md) (Mục 4.4)    | `apps/building-blocks/`                                                                     |
| Tra hợp đồng HTTP, DTO, mã lỗi               | Tìm theo heading trong [Hợp đồng HTTP](docs/guides/api-contract-guide.md) | (tệp tra cứu lớn ~84 KB, không đọc toàn bộ) hoặc xem `apps/web/src/lab/core-contracts.json` |
| Sửa Pumi AI, 16 công cụ, Bot Telegram / Zalo | [Pumi Agent Guide](docs/guides/pumi-agent-guide.md)                       | `apps/modules/Pumi/` + `apps/pumi-agent/`                                                   |
| Sửa giao diện Web, Sandbox, Pumo Lab         | [Kiểm thử & Pumo Lab](docs/guides/testing-guide.md)                       | `apps/web/src/app/ports/workspace-gateway.ts` + `apps/web/src/features/<feature>/`          |
| Chạy kiểm thử / sửa CI/CD                    | [Hướng dẫn kiểm thử](docs/guides/testing-guide.md)                        | `.github/workflows/`                                                                        |

> **Bỏ qua khi làm kỹ thuật:** Không quét `docs/template0-proposal/`..`docs/template3-testing/`, `docs/ai-logs/`, `docs/traceability/`, `submissions/` (~2,9 MB hồ sơ học phần lịch sử) trừ khi tác vụ yêu cầu trực tiếp.

## Môi trường triển khai

| Môi trường     | Địa chỉ                                                                                 | Nền tảng                                                 |
| -------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Production** | `https://pumo.uk`, `https://mod.pumo.uk`, `https://api.pumo.uk`                         | Azure Static Web Apps + Azure Container Apps Consumption |
| **Staging**    | `https://staging.pumo.uk`, `https://mod.staging.pumo.uk`, `https://api-staging.pumo.uk` | Cloudflare Pages + Render                                |
| **Pumo Lab**   | `https://lab.pumo.uk`                                                                   | Cloudflare Pages (`VITE_LAB_MODE=true`)                  |
| **Landing**    | `https://about.pumo.uk`                                                                 | Cloudflare Pages (`apps/landing/`)                       |

## Bất biến kiến trúc, bảo mật và tài chính

- **Ranh giới module:** Module A **chỉ** được tham chiếu `*.Contracts` của module B (kiểm chứng tự động bởi `ArchitectureFitnessTests`).
- **Danh tính chủ sở hữu:** Luôn lấy từ phiên đã xác thực (`__Host-pumo-*` cookie `HttpOnly` hoặc Bearer JWT); không bao giờ tin `userId`/`ownerId` từ client hoặc LLM.
- **Tiền tệ & giao dịch:** Lưu số nguyên VND (`long`). Các thao tác đổi số dư phải chạy trong PostgreSQL transaction chung có `pg_advisory_xact_lock` và hỗ trợ `requestId` chống ghi trùng.
- **Pumi Zero-Trust:** Lấy số liệu từ backend `.NET` qua `PumiToolbox` (16 công cụ) và kiểm duyệt qua `PumiFactSheet`. Câu hỏi không được tự tạo giao dịch; mọi thao tác ghi sổ phải qua xác nhận rõ ràng của người dùng. Khi sửa `apps/pumi-agent/contracts/v1`, kiểm tra đồng thời cả phía `.NET` và `Python`.
- **Bot & Webhook (`Zalo`, `Telegram`):** Dùng `BotDelivery` lease 3 phút, chỉ trả `503` với lỗi tạm thời (`408`/`429`/`5xx`/mạng) và bỏ qua lỗi `4xx` vĩnh viễn. Lệnh nhanh (`/sodu`, `/ngansach`) dùng 0 quota AI. Lệnh nhóm Telegram (`/chia`, `/congno`) chỉ cho phép người trả trước xác nhận đã trả hoặc hủy khoản chi.
- **Bảo mật dữ liệu:** Tuyệt đối không in, ghi log hoặc commit secret, API key, JWT, mã OTP, webhook key hay nội dung ảnh hóa đơn thô.

## 6 bẫy CI hay gặp (Silent CI Traps)

1. **Bắt buộc docstring/JSDoc kiểm tra bằng AST (`pnpm docs:check`):** `scripts/check-documentation.mjs` đòi file header `/** ... */` + `@param <name>` + `@returns` cho **mọi** hàm/arrow/method JS/TS; `scripts/check-documentation.py` đòi docstring file + hàm có tên tham số và `Returns:`/`Output:`.
2. **Đồng bộ danh mục API Lab (`pnpm test`):** `apps/web/src/lab/api-catalog.test.ts` đối chiếu 1:1 toàn bộ `132` route Core `.NET` (`/api/v1/*`, `/health*`) và `5` route `apps/pumi-agent/contracts/v1/openapi.json`. Thêm/đổi/xóa route mà quên cập nhật `apps/web/src/lab/core-contracts.json` hoặc `api-catalog.ts` sẽ làm gãy `pnpm test`.
3. **Chống lọt tài khoản mẫu & đồng bộ 2 chế độ Web:** Tuyệt đối không để `PumoDemo!2026`/`PumoMod!2026` lọt vào bundle API/Production. Khi sửa luồng Web, kiểm tra cả `adapters/http` lẫn `adapters/sandbox` (`phase2-repository.ts`) và dùng `businessNow()` để giữ đúng `LAB_DATE` trên Lab.
4. **Khóa phiên PostgreSQL & cấm skip test trên CI:** Khi `ConnectionStrings__Pumo` đi qua transaction pooler (`6543`/`pgbouncer=true`), cần `ConnectionStrings__PumoDirect` cho khóa phiên `#91`/`#97`. Trên CI `.NET`, bắt buộc `notExecuted = 0`.
5. **Tách cổng CI theo tệp:** `ci.yml` bỏ qua `docs/**` và `**/*.md`; thay đổi tài liệu được kiểm tra bởi `docs-check.yml` (Prettier + AST docs + Pandoc links + `contracts/v1` jsonschema + `test:python`).
6. **Hai stage Python trong `Dockerfile`:** Khi đổi phụ thuộc hoặc phiên bản Python, phải kiểm tra đồng thời lockfile (`uv.lock`), cả hai stage Python và target `pumi-staging` trong `Dockerfile`.

## Quy trình Human–AI & Vùng cấm

- **Quy trình chuẩn:** Đọc đúng 1 tài liệu theo bảng định tuyến → Tạo branch/worktree riêng từ `main` → Sửa tối thiểu, đầy đủ (kèm test hồi quy khi thêm logic) → Chạy cổng kiểm chứng theo phạm vi → Mở PR báo cáo trung thực (**đã chạy thật** / **chưa kiểm tra** / **rủi ro còn lại**).
- **Vùng cấm:**
  - Không sửa trực tiếp trên `main` và không force-push `main`; luôn làm việc trên branch/worktree riêng và mở PR.
  - Không sửa các EF Core migration đã merge vào `main`; mọi thay đổi schema phải tạo migration mới.
  - Không deploy Production (tạo tag `v*`, chạy `deploy-prod.yml`) hoặc đổi biến môi trường/hạ tầng Production khi chưa có xác nhận rõ ràng từ người dùng.
  - Không sửa/xóa tài liệu nguồn trên nhánh `archive/course-references` và không khai giả kết quả kiểm thử hay AI Log.

## Cổng kiểm chứng bắt buộc theo phạm vi sửa

| Phạm vi sửa                     | Lệnh kiểm chứng bắt buộc                                                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Backend `.NET`**              | `dotnet build Pumo.slnx -nologo` và `dotnet test tests/api/Pumo.Api.Tests.csproj` (trỏ `PUMO_TEST_POSTGRES` tới DB test cô lập; ghi rõ nếu có test bị skip) |
| **Frontend `apps/web`**         | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check` (chạy thêm `pnpm test:e2e` / `pnpm test:e2e:api` khi sửa luồng UI)                          |
| **Pumi Agent / `contracts/v1`** | `uv sync --locked`, `uv run --frozen ruff check .`, `uv run --frozen ruff format --check .`, `uv run --frozen pytest -q`, `unittest` cho `contracts`        |
| **Tài liệu & cấu hình**         | `pnpm format:check`, `pnpm docs:check` (`report.py check --links`, `check-documentation.mjs`, `check-documentation.py`)                                     |
| **Phụ thuộc & Docker**          | Đối chiếu manifest, lockfile, cả hai stage Python trong `Dockerfile` và target `pumi-staging`                                                               |

Xem thêm [CONTRIBUTING.md](CONTRIBUTING.md) và [Bản đồ tri thức](docs/README.md).
