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
- **L3 — Browser E2E chế độ Sandbox (`pnpm test:e2e`)**: Bộ đầy đủ gồm `22` tệp trên 4 project (`desktop-chromium`, `mobile-chromium`, `stability-desktop`, `stability-mobile`) theo `playwright.config.ts`. Trên GitHub Actions (`ci.yml`), E2E Sandbox chạy **song song 2 shard** trong container MCR (`mcr.microsoft.com/playwright:v<pkg>-noble` lấy trực tiếp từ `package.json`, không cài lại Chromium): PR và `push` thông thường chạy **Fast CI** (`desktop-chromium`, `93` ca), còn ma trận đầy đủ desktop + mobile chạy khi `workflow_dispatch` (`full_e2e: true`) hoặc cổng phát hành Production (`deploy-prod.yml` truyền tường minh `full_e2e: true`).
- **L4 — Browser E2E chế độ API (`pnpm test:e2e:api`)**: Chạy Playwright **song song 2 shard** (`tests/e2e-api/`, `10` tệp / `54` lượt chạy theo `playwright.api.config.ts`) đồng thời với Sandbox E2E qua Vite proxy tới mock HTTP server cục bộ (`scripts/mock-api/server.mjs`). Mỗi job ghi bảng thời gian & cấu hình vào `$GITHUB_STEP_SUMMARY`.
- **Công cụ tài liệu & nộp bài (`pnpm test:python`)**: Chạy `unittest` kiểm tra bộ script xuất báo cáo, kiểm tra liên kết, AI Log và lịch sử đóng góp (`scripts/tests/`).

Dependencies, trình duyệt Playwright và dịch vụ cần thiết phải có trước; chỉ cài khi được cho phép. Ghi lệnh, môi trường, dữ liệu, actual result và bằng chứng sau khi chạy. Chưa chạy thì giữ trạng thái chưa thực hiện, không điền PASS/FAILED.

### Phạm vi chạy trên CI

Trên GitHub Actions (`ci.yml`), hai bộ Playwright Sandbox và API chạy **song song** (mỗi bộ chia 2 shard). Xem số ca thực thi trong `$GITHUB_STEP_SUMMARY` của từng job.

```mermaid
flowchart LR
  W["Web changes"] --> F{"Full matrix?"}
  F -->|No| D["Sandbox · Desktop 93 (2 shards)"]
  F -->|Yes| M["Sandbox · Full 4 projects (2 shards)"]
  W --> A["API mode · 54 (2 shards)"]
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

## Pumo Lab (Sandbox tương tác)

Dùng Lab trực tuyến tại [lab.pumo.uk](https://lab.pumo.uk) (hoặc chạy cục bộ bên dưới) để đối chiếu hợp đồng API với thao tác trên dữ liệu mẫu. [Danh mục](../../apps/web/src/lab/api-catalog.ts) mô tả 138 thao tác Core và 5 thao tác nội bộ của Pumi. Chỉ các thao tác được cho phép mới có **Try it**.

### Chạy Lab trên máy

Từ thư mục gốc đã cài phụ thuộc, mở PowerShell và chạy trong một phiên riêng.

```powershell
$env:VITE_LAB_MODE = 'true'
$env:VITE_PUMO_API_MODE = 'false'
$env:VITE_BASE_PATH = '/'
pnpm --filter @pumo/web dev --port 5280 --strictPort
```

Mở [Lab cục bộ](http://127.0.0.1:5280/). Cổng 5280 chỉ áp dụng cho lệnh trên. Không nhập thông tin đăng nhập thật hoặc dữ liệu tài chính cá nhân.

```mermaid
flowchart TD
  R["API Reference"] --> E{"Cho phép thử?"}
  E -->|Không| D["Xem hợp đồng và ví dụ"]
  E -->|Có| T["Try it"]
  T --> V{"Phiên, đường dẫn và JSON hợp lệ?"}
  V -->|Không| F["Xem lỗi, sửa đầu vào"]
  V -->|Có| S["Xử lý trong trình duyệt"]
  S --> O["Xem phản hồi và kiểm tra sổ mẫu"]
```

### Thử một lần ghi và một lần lỗi

1. Chọn **Ghi giao dịch** trong API Reference rồi mở **Try it**. Kiểm tra các mã ví trong mẫu và số tiền trước khi gửi.
2. Gửi vào sandbox. So sánh phản hồi với số dư trong ứng dụng. Với thao tác tạo giao dịch có `requestId`, gửi lại cùng yêu cầu có thể vẫn trả `200`. Kiểm tra xem số dư có đổi lần thứ hai hay không.
3. Thay nội dung JSON bằng một dấu `{` và gửi. Sandbox trả `400` khi không phân tích được JSON. Dùng **Nạp mẫu** để khôi phục đầu vào và **Đổi requestId** khi thực sự muốn tạo giao dịch mới.

[Trình xử lý sandbox](../../apps/web/src/lab/sandbox-api.ts) dùng dữ liệu cục bộ. Kết quả này không xác nhận rằng máy chủ, cookie, giới hạn tần suất hoặc PostgreSQL đang hoạt động. Để kiểm tra HTTP, xem [hợp đồng API](api-contract-guide.md).

### Xem lại request mà không gửi lại

Mở rộng **Lịch sử request** trong **Try it**. Tìm kiếm hoặc lọc theo phương thức HTTP và mã trạng thái, rồi chọn một request để xem lại JSON, phản hồi và luồng xử lý. Trình duyệt lưu tối đa 100 mục trong [IndexedDB](../../apps/web/src/lab/request-archive.ts). Chỉ dùng dữ liệu mẫu.

Dùng **Time Travel** để đi qua từng bước đã ghi. Ở bước cuối, **Database Inspector** so sánh dữ liệu sandbox trước và sau thao tác. Nếu gửi trùng request, hãy kiểm tra xem sổ có giữ nguyên hay không. Xóa lịch sử vẫn giữ nguyên sổ sandbox.
