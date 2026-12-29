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

- **L1 — Backend Unit, Architecture & PostgreSQL Integration (`pnpm test:api`)**: Chạy xUnit `.NET 10` (`tests/api/Pumo.Api.Tests.csproj`, `27` tệp / `168` test) kiểm tra luật miền, ranh giới kiến trúc (`ArchitectureFitnessTests`), tính toàn vẹn mô hình EF Core – migration trên 6 schema (`EfCoreModelIntegrityTests`), hợp đồng HTTP toàn ngăn xếp qua `WebApplicationFactory<Program>` (`FullStackRtmCoverageTests`, `LinkedWalletApiTests`, `FinancialWorkflowTests`, `SePayRedirectAllowlistHostTests`) và luồng tích hợp PostgreSQL 18. Đặt biến môi trường `PUMO_TEST_POSTGRES` để chạy đầy đủ các ca `[PostgresFact]` ở máy cục bộ; trên CI không cho phép bất kỳ test nào bị skip (`notExecuted = 0`).
- **L2 — Frontend Unit & Adapter Integration (`pnpm test`)**: Chạy Vitest (`36` tệp / `191` test) kiểm tra domain, trần hạn mức, HTTP/Sandbox adapters, xử lý ảnh đại diện và logic giao diện trong `apps/web`.
- **L3 — Browser E2E chế độ Sandbox (`pnpm test:e2e`)**: Bộ đầy đủ gồm `21` tệp / `154` lượt chạy trên 4 project khung nhìn desktop, mobile Pixel 7 và ổn định bố cục theo `playwright.config.ts` (`2 workers` khớp runner 2 vCPU, không chạy đúp khung hình). Trên GitHub Actions (`ci.yml`), E2E Sandbox vận hành theo **2 chế độ**: PR và `push` thông thường có thay đổi frontend chạy **Fast CI** (`73` test chức năng trên `desktop-chromium` từ `20` tệp nghiệp vụ, tách riêng `layout-stability.spec.ts`), còn ma trận đầy đủ `154` lượt chạy desktop + mobile được kích hoạt khi chạy thủ công `workflow_dispatch` (`full_e2e: true`) hoặc cổng phát hành Production (`deploy-prod.yml`).
- **L4 — Browser E2E chế độ API (`pnpm test:e2e:api`)**: Chạy Playwright tuần tự 1 worker (`tests/e2e-api/`, `3` tệp / `13` test theo `playwright.api.config.ts`) qua Vite proxy tới mock HTTP server cục bộ (`scripts/mock-api/server.mjs`).
- **Công cụ tài liệu & nộp bài (`pnpm test:python`)**: Chạy `unittest` (`5` tệp / `94` test) kiểm tra bộ script xuất báo cáo, kiểm tra liên kết, AI Log và lịch sử đóng góp (`scripts/tests/`).

Dependencies, trình duyệt Playwright và dịch vụ cần thiết phải có trước; chỉ cài khi được cho phép. Ghi lệnh, môi trường, dữ liệu, actual result và bằng chứng sau khi chạy. Chưa chạy thì giữ trạng thái chưa thực hiện, không điền PASS/FAILED.

## Kiểm thử Pumi (U501–U506)

Chạy trực tiếp từ `main` với Aspire (`VITE_PUMO_API_MODE=true`, `Pumi__GeminiKey`, `Pumi__GeminiModel`) hoặc chạy riêng các bộ kiểm thử tự động:

```bash
# Kiểm thử unit/loop phía .NET 10
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~PumiAgentLoopTests"

# Kiểm thử hợp đồng nội bộ v1
python -B -m unittest discover -s apps/pumi-agent/contracts -v

# Kiểm thử Python Agent (ruff + pytest)
cd apps/pumi-agent && uv run --frozen ruff check . && uv run --frozen pytest -q

# Kiểm thử Pumi live (cần biến môi trường Pumo/Gemini test)
pnpm playwright test --config playwright.pumi-live.config.ts
```

Dữ liệu mẫu 12 tháng cho tài khoản kiểm thử cục bộ nằm ở [sample-data.sql](../../scripts/pumi-test/sample-data.sql) (chỉ chạy trên DB dev cục bộ, tuyệt đối không chạy trên staging hoặc production). Chi tiết kiến trúc 15 công cụ nằm tại [Hướng dẫn Pumi Agent](pumi-agent-guide.md).

Dùng [mẫu test case](../template3-testing/test-cases/test-case.template.md). Template 3 yêu cầu đặc tả ít nhất 5 chức năng, mỗi chức năng ít nhất 5 cases theo DOCX. Liên kết Requirement ID, Use Case và test trong [RTM](../traceability/requirements-traceability-matrix.md).
