# AGENTS.md — Chuẩn làm việc cho AI trên repository Pumo

Tài liệu này là **nguồn quy tắc duy nhất (Single Source of Truth)** cho mọi AI coding/review agent làm việc trên Pumo (Codex, Antigravity, Claude Code, Cursor, GitHub Copilot, CodeRabbit).

## Kiến trúc và ranh giới bất biến

- **Backend `.NET 10` Modular Monolith (`apps/modules/`):** Gồm 6 module (`Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, `Pumi`). Module A **chỉ** được tham chiếu `*.Contracts` của module B (kiểm chứng tự động bởi `ArchitectureFitnessTests`).
- **Frontend Web/PWA (`apps/web/`):** React 19, TypeScript, Vite 8, Tailwind CSS 4, hỗ trợ cả chế độ Sandbox và API Mode. Tuyệt đối không để lọt tài khoản demo (`PumoDemo!2026`, `PumoMod!2026`) vào bundle API/Production.
- **Pumi Agent (`apps/pumi-agent/`):** Python 3.12, FastAPI, LangGraph, chạy loopback chung container (`target: pumi-staging`) trên cả Staging và Production. Khi sửa hợp đồng `apps/pumi-agent/contracts/v1`, phải kiểm tra đồng thời cả phía `.NET` và `Python`.
- **Môi trường triển khai:**
  - **Production:** `https://pumo.uk`, `https://mod.pumo.uk` (Azure Static Web Apps), `https://api.pumo.uk` (Azure Container Apps Consumption).
  - **Staging:** `https://staging.pumo.uk`, `https://mod.staging.pumo.uk` (Cloudflare Pages), `https://api-staging.pumo.uk` (Render).

## Bất biến bảo mật và tài chính

- Luôn lấy danh tính chủ sở hữu từ phiên đã xác thực (`__Host-pumo-*` cookie `HttpOnly` hoặc Bearer JWT); không bao giờ tin `userId`/`ownerId` từ client hoặc LLM.
- Tiền tệ lưu số nguyên VND (`long`). Các thao tác làm đổi số dư phải chạy trong PostgreSQL transaction chung có `pg_advisory_xact_lock` và hỗ trợ `requestId` chống ghi trùng.
- Pumi lấy số liệu từ backend `.NET` qua `PumiToolbox` (16 công cụ) và kiểm duyệt qua `PumiFactSheet`. Câu hỏi không được tự tạo giao dịch; mọi thao tác ghi sổ phải qua xác nhận rõ ràng của người dùng.
- Webhook bot (`Zalo`, `Telegram`) dùng `BotDelivery` lease 3 phút, chỉ trả `503` với lỗi tạm thời (`408`/`429`/`5xx`/mạng) và bỏ qua lỗi `4xx` vĩnh viễn. Lệnh nhóm Telegram (`/chia`, `/congno`) chỉ cho phép người trả trước xác nhận đã trả hoặc hủy khoản chi.
- Không bao giờ in, ghi log hoặc commit secret, API key, JWT, mã OTP, webhook key hay nội dung ảnh hóa đơn thô.

## Vùng cấm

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

## Báo cáo trung thực

- Phân biệt rõ kết quả **đã chạy thật** và phần **chưa kiểm tra**; nêu ngắn gọn rủi ro còn lại.
- Ghi đúng công việc đã xác minh vào AI Log cá nhân tại `docs/ai-logs/`. Xem thêm [CONTRIBUTING.md](CONTRIBUTING.md) và [Handbook](docs/guides/README.md).
