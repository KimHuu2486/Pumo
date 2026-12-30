**Tiếng Việt** · [English](../../en/docs/guides/testing-guide.md)

# Kiểm thử

Chọn unit/integration cho logic và contract; dùng Playwright cho luồng trình duyệt trên cả hai chế độ Sandbox và API mode. Mỗi thành viên xây dựng và thực hiện test, lưu bằng chứng gắn với Issue và requirement. Fixture chỉ là dữ liệu thử, không phải kết quả thực tế.

Ví dụ tình huống cần phân tích khi kiểm thử nghiệp vụ: giao dịch nháp không thay đổi số dư trước xác nhận; xác nhận thất bại không cập nhật một phần dữ liệu. Không coi ví dụ này là test case đã đặc tả hoặc đã chạy nếu chưa thực thi.

```sh
pnpm test
pnpm test:api
pnpm test:e2e
pnpm test:e2e:api
pnpm test:python
```

Hệ thống kiểm thử tự động hiện hành chia thành 4 tầng chính (khớp với phân tầng L1–L4 trong [RTM](../traceability/requirements-traceability-matrix.md)) cùng bộ kiểm thử công cụ báo cáo:

- **L1 — Backend Unit, Architecture & PostgreSQL Integration (`pnpm test:api`)**: Chạy xUnit `.NET 10` (`tests/api/Pumo.Api.Tests.csproj`) kiểm tra luật miền, ranh giới kiến trúc (`ArchitectureFitnessTests`), tính toàn vẹn mô hình EF Core – migration trên 6 schema (`EfCoreModelIntegrityTests`), hợp đồng HTTP toàn ngăn xếp qua `WebApplicationFactory<Program>` (`FullStackRtmCoverageTests`, `LinkedWalletApiTests`, `FinancialWorkflowTests`, `SePayRedirectAllowlistHostTests`) và luồng tích hợp PostgreSQL 18. Đặt biến môi trường `PUMO_TEST_POSTGRES` để chạy đầy đủ các ca `[PostgresFact]` ở máy cục bộ; trên CI không cho phép bất kỳ test nào bị skip (`notExecuted = 0`).
- **L2 — Frontend Unit & Adapter Integration (`pnpm test`)**: Chạy Vitest kiểm tra domain, trần hạn mức, HTTP/Sandbox adapters, xử lý ảnh đại diện và logic giao diện trong `apps/web`.
- **L3 — Browser E2E chế độ Sandbox (`pnpm test:e2e`)**: Bộ đầy đủ gồm `21` tệp / `191` lượt chạy trên 4 project khung nhìn desktop, mobile Pixel 7 và ổn định bố cục theo `playwright.config.ts` (`2 workers` khớp runner 2 vCPU, không chạy đúp khung hình). Trên GitHub Actions (`ci.yml`), E2E Sandbox vận hành theo **2 chế độ**: PR và `push` thông thường có thay đổi frontend chạy **Fast CI** (`91` test chức năng trên `desktop-chromium` từ `20` tệp nghiệp vụ, tách riêng `layout-stability.spec.ts`), còn ma trận đầy đủ `191` lượt chạy desktop + mobile được kích hoạt khi chạy thủ công `workflow_dispatch` (`full_e2e: true`) hoặc cổng phát hành Production (`deploy-prod.yml`).
- **L4 — Browser E2E chế độ API (`pnpm test:e2e:api`)**: Chạy Playwright tuần tự 1 worker (`tests/e2e-api/`, `10` tệp / `54` lượt chạy theo `playwright.api.config.ts`) qua Vite proxy tới mock HTTP server cục bộ (`scripts/mock-api/server.mjs`).
- **Công cụ tài liệu & nộp bài (`pnpm test:python`)**: Chạy `unittest` kiểm tra bộ script xuất báo cáo, kiểm tra liên kết, AI Log và lịch sử đóng góp (`scripts/tests/`).

Dependencies, trình duyệt Playwright và dịch vụ cần thiết phải có trước; chỉ cài khi được cho phép. Ghi lệnh, môi trường, dữ liệu, actual result và bằng chứng sau khi chạy. Chưa chạy thì giữ trạng thái chưa thực hiện, không điền PASS/FAILED.

### Phạm vi chạy trên CI

Số lượt Playwright tại `a231238` được đếm bằng `pnpm test:e2e --list` và `pnpm test:e2e:api --list`. Đây là số lượt được cấu hình, gồm các lần lặp theo trình duyệt. Xem kết quả thực thi trong log của từng job.

```mermaid
flowchart LR
  W["Web changes"] --> F{"Full matrix?"}
  F -->|No| D["Desktop functional · 91"]
  F -->|Yes| M["Sandbox · 191 across 4 projects"]
  D --> A["API mode · 54"]
  M --> A
  A --> H["Vite → local HTTP mock"]
  B["Backend changes"] --> P[".NET tests → PostgreSQL 18"]
```

## Kiểm thử Pumi (U501–U506)

Chạy trực tiếp từ `main` với Aspire (`VITE_PUMO_API_MODE=true`, `Pumi__GeminiKey`, `Pumi__GeminiModel`) hoặc chạy riêng các bộ kiểm thử tự động:

```bash
# Kiểm thử unit/loop phía .NET 10
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~PumiAgentLoopTests"

# Kiểm thử hợp đồng nội bộ v1
python -B -m unittest discover -s apps/pumi-agent/contracts -v

# Kiểm thử Python Agent (ruff + pytest)
uv run --project apps/pumi-agent --frozen ruff check apps/pumi-agent
uv run --project apps/pumi-agent --frozen pytest apps/pumi-agent/tests -q

# Kiểm thử Pumi live (cần biến môi trường Pumo/Gemini test)
pnpm exec playwright test --config playwright.pumi-live.config.ts
```

Dữ liệu mẫu 12 tháng cho tài khoản kiểm thử cục bộ nằm ở [sample-data.sql](../../scripts/pumi-test/sample-data.sql) (chỉ chạy trên DB dev cục bộ, tuyệt đối không chạy trên staging hoặc production). Chi tiết kiến trúc 16 công cụ nằm tại [Hướng dẫn Pumi Agent](pumi-agent-guide.md).

Dùng [mẫu test case](../template3-testing/test-cases/test-case.template.md). Template 3 yêu cầu đặc tả ít nhất 5 chức năng, mỗi chức năng ít nhất 5 cases theo DOCX. Liên kết Requirement ID, Use Case và test trong [RTM](../traceability/requirements-traceability-matrix.md).
