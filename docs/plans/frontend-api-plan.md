# Kế hoạch triển khai hoàn thiện Frontend API Mode

**Mục tiêu:** Hoàn thiện và kiểm chứng toàn bộ các luồng API mode của frontend `apps/web` bằng local mock HTTP server chạy Node.js đi qua HTTP client (`api-client.ts`) và Vite proxy (`PUMO_API_TARGET`), bảo toàn chế độ sandbox cùng các thay đổi giao diện và thời gian UTC+7 hiện có, sẵn sàng chuyển thẳng proxy sang `Pumo.Api` (ASP.NET Core + Supabase PostgreSQL).

**Kiến trúc:** Một tiến trình mock HTTP server Node.js thuần (zero dependency ngoài) đặt tại `scripts/mock-api/` mô phỏng stateful các module `Identity/Mod`, `Ledger/XePay`, `Planning`, `Recurring`, `Notifications`, `Pumi` theo đúng [Hợp đồng dữ liệu Frontend ↔ Backend](../guides/api-contract-guide.md), kèm nhóm endpoint điều khiển riêng `/__mock/*` cho reset kịch bản và tiêm lỗi trong test. Frontend giữ nguyên đường gọi tương đối `/api/v1/...`, sửa các điểm thiếu nhất quán trong API mode (xử lý `401`/`403`, thứ tự giao dịch gần đây, lỗi sau ghi thành công, ẩn thao tác sandbox trên màn hình lỗi) và bổ sung hai tầng kiểm thử tách biệt: unit/contract test (Vitest) và kiểm thử trình duyệt qua Vite proxy tới mock server (Playwright).

**Công nghệ:** Node.js 24 (`node:http`, `node:crypto`), React 19, TypeScript 6, Vite 8, Vitest 5, Playwright 1.64 (Chromium).

**Tài liệu đặc tả:** [frontend-api-spec.md](frontend-api-spec.md)

## Ràng buộc toàn cục

- Không tự rơi về dữ liệu sandbox khi `VITE_PUMO_API_MODE=true` gặp lỗi mạng hoặc lỗi HTTP.
- Giữ nguyên chế độ sandbox (`LocalSandboxGateway`), bộ E2E sandbox (`playwright.config.ts` đặt `VITE_PUMO_API_MODE=false`), giao diện & dark mode (`VN-47`) và đồng bộ thời gian hiện tại UTC+7.
- Không coi route/DTO đề xuất ở Đợt 3 là hợp đồng đã được backend đồng ý; chỉ triển khai Đợt 3 sau khi nhóm chốt contract và cập nhật `docs/guides/api-contract-guide.md`.
- Mọi file `.ts`/`.tsx`/`.mjs` mới hoặc sửa phải tuân thủ `scripts/check-documentation.mjs` (JSDoc header trách nhiệm file + `@param` và `@returns` cho mọi hàm/component/callback) và vượt qua `eslint` + `prettier --check`.
- Không tự cài đặt dependency mới hoặc chạy `pnpm install` khi chưa có sự đồng ý rõ ràng; không thực hiện thao tác ghi Git (commit/push/branch) nếu chưa được yêu cầu.

---

## Hiện trạng công cụ kiểm thử trên máy

Kết quả kiểm tra trực tiếp môi trường tại `/data/Projects/Pumo`:

| Công cụ                                                               | Hiện trạng thực tế                                                                                  | Ghi chú sử dụng / Xin phép cài đặt                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js `v24.22.3` (`/usr/bin/node`)                                  | **Đã có sẵn**                                                                                       | Đủ chạy local mock server (`node scripts/mock-api/server.mjs`) không cần cài thêm package                                                                                                                                                                                  |
| pnpm `12.14.0` (`.tools/node/node_modules/.bin/pnpm`)                 | **Đã có sẵn cục bộ** (chưa có trong `PATH` mặc định)                                                | Thêm `$PWD/.tools/node/node_modules/.bin` vào `PATH` khi gọi lệnh `pnpm`                                                                                                                                                                                                   |
| Vitest `5.0.5` (`node_modules/.bin/vitest`)                           | **Đã có sẵn và chạy được**                                                                          | Đã xác minh chạy `http-adapters.test.ts` + `workspace-assembler.test.ts` thành công (6/6 test)                                                                                                                                                                             |
| Vite `8.3.5`, TypeScript `6.0.3`, ESLint `10.13.0`, Prettier `3.9.10` | **Đã có sẵn**                                                                                       | Dùng trực tiếp qua `node_modules/.bin/*` hoặc `pnpm`                                                                                                                                                                                                                       |
| Chromium Playwright (`.tools/ms-playwright/chromium-1248/`)           | **Binary trình duyệt đã có sẵn**                                                                    | Có cả `chrome` và `chrome-headless-shell`                                                                                                                                                                                                                                  |
| Package `@playwright/test` (`1.64.1`)                                 | **Đã khai báo trong `package.json` & `pnpm-lock.yaml`, nhưng CHƯA được link trong `node_modules/`** | **Cần xin phép người dùng trước khi thực hiện** bước khôi phục link package từ lockfile (`pnpm install --frozen-lockfile`) để chạy kiểm thử trình duyệt Playwright ở Đợt 1/2/4; không cần tải lại trình duyệt nếu trỏ `PLAYWRIGHT_BROWSERS_PATH=$PWD/.tools/ms-playwright` |

---

## Phân biệt hai tầng kiểm thử

Mọi đợt đều tách bạch rõ hai tầng kiểm thử để tránh nhầm lẫn độ phủ:

1. **Unit / Contract test (Vitest — giả lập `fetch`):**
   - Chạy trong Node bằng `vitest run` (`apps/web/src/app/adapters/http/*.test.ts` và test unit riêng cho mock server nếu cần).
   - Xác minh payload gửi đi, header `Authorization`, chuẩn hóa lỗi `ApiError` (`401`/`403`/`422`/`501`/`502`), ánh xạ DTO ↔ `LedgerState` (`workspace-assembler`), và trạng thái `http-workspace-gateway` (kể cả ca ghi thành công nhưng đọc lại lỗi).
   - **Không** chứng minh được cấu hình proxy Vite, lưu `localStorage`/`sessionStorage`, điều hướng hash router hay hành vi render thực tế trên trình duyệt.
2. **Kiểm thử trình duyệt qua Vite proxy tới Mock HTTP Server (Playwright API mode / `agent-browser`):**
   - Dùng một cấu hình riêng (`playwright.api.config.ts`) khởi chạy đồng thời local mock server (`127.0.0.1:3101`) và Vite dev server (`VITE_PUMO_API_MODE=true`, `PUMO_API_TARGET=http://127.0.0.1:3101`, cổng `4174`), tách biệt hoàn toàn với `playwright.config.ts` của sandbox (`4173`, `VITE_PUMO_API_MODE=false`).
   - **Cô lập state và đồng bộ đồng hồ:** Cấu hình `workers: 1` và `fullyParallel: false` khi các test dùng chung 1 tiến trình mock server; trước mỗi test gọi `POST http://127.0.0.1:3101/__mock/reset` để nạp kịch bản sạch (`seeded`, `empty`, `shortfall`, `pending-sync`, `pumi-limit`). Với các ca cố định ngày giờ, truyền cùng mốc ISO UTC+7 vào trường `now` của `/__mock/reset` và đồng bộ đồng hồ trình duyệt về đúng mốc đó.
   - Khi chưa có quyền cài đặt `@playwright/test` vào `node_modules/`, sử dụng `agent-browser` chạy trực tiếp trên Chromium qua cùng đường truyền `Vite proxy → Mock Server` để kiểm chứng thực tế trên trình duyệt và ghi rõ trạng thái bộ Playwright chưa chạy.
   - Kiểm chứng luồng đầy đủ trên trình duyệt thật: thao tác UI → request thật đi qua `/api/v1/...` → kiểm tra UI cập nhật → reload kiểm tra bền vững từ mock server (và đối chiếu `/__mock/state` khi cần).

---

## Bản đồ cấu trúc file dự kiến

### Tạo mới

- `scripts/mock-api/server.mjs` — Điểm khởi chạy HTTP server, bộ định tuyến `/health`, `/api/v1/*` và `/__mock/*`.
- `scripts/mock-api/http-helpers.mjs` — Đọc/ghi JSON, kiểm tra UUID/Date/Timestamp, sinh `ProblemDetails` / `ValidationProblemDetails`, lớp tiêm lỗi fault injection.
- `scripts/mock-api/state.mjs` — Kho dữ liệu trong RAM tách theo `userId`, bộ hạt giống theo kịch bản (`seeded`, `empty`, `shortfall`, `pending-sync`, `pumi-limit`) dùng ngày giờ hiện tại UTC+7, quản lý idempotency (`requestId`).
- `scripts/mock-api/auth.mjs` — Ký/kiểm tra token, quản lý danh sách phiên hoạt động/thu hồi, xử lý cookie `pumo-device`.
- `scripts/mock-api/routes/identity-mod.mjs` — Route `/api/v1/identity/*` và `/api/v1/mod/*`.
- `scripts/mock-api/routes/ledger-xepay.mjs` — Route `/api/v1/ledger/*` và `/api/v1/xepay/*` (kèm xác thực HMAC-SHA256 webhook).
- `scripts/mock-api/routes/planning.mjs` — Route `/api/v1/planning/*`.
- `scripts/mock-api/routes/recurring.mjs` — Route `/api/v1/recurring/*`.
- `scripts/mock-api/routes/notifications.mjs` — Route `/api/v1/notifications/*` và route tương thích `/api/v1/recurring/notifications/*`.
- `scripts/mock-api/routes/pumi.mjs` — Route `/api/v1/pumi/*` kèm parser văn bản tiếng Việt tương đương `TransactionTextParser`.
- `apps/web/src/app/adapters/http/http-workspace-gateway.test.ts` — Unit test cho gateway HTTP (đăng nhập, hydrate, `401`/`403`, ghi thành công nhưng reload lỗi, các nhánh command).
- `playwright.api.config.ts` — Cấu hình Playwright riêng cho kiểm thử API mode qua Vite proxy tới mock server (không đụng `playwright.config.ts` của sandbox).
- `tests/e2e-api/` — Bộ kiểm thử trình duyệt API mode tách riêng khỏi `tests/e2e/` (sandbox):
  - `helpers.ts` (reset mock, tiêm lỗi, đăng nhập API mode, kiểm tra trạng thái server)
  - `wave1-auth-dashboard.spec.ts`
  - `wave2-ledger.spec.ts`
  - `wave2-planning.spec.ts`
  - `wave2-recurring-notifications.spec.ts`
  - `wave2-xepay-pumi-mod.spec.ts`
- `docs/guides/frontend-api-integration-guide.md` (ở Đợt 4) — Hướng dẫn chạy mock server cục bộ, chuyển `PUMO_API_TARGET` sang ASP.NET Core nối Supabase, và xử lý `501` theo từng module backend.

### Sửa đổi có kiểm soát (chỉ khi vào triển khai từng đợt)

- `apps/web/src/app/data/api-client.ts` — Bổ sung thông báo dự phòng rõ cho `403`, phân biệt `PostWriteRefreshError` hoặc giữ nguyên chuẩn `ApiError`.
- `apps/web/src/app/adapters/http/http-workspace-gateway.ts` — Sửa lỗi `snapshot.account!` sau login, lưu hạn phiên, dọn token khi `401` (gồm cả `logout`, `dispatchFinance`, `dispatchRecurring`), tách lỗi ghi và lỗi làm mới sau ghi.
- `apps/web/src/app/adapters/http/ledger-api.ts` — Đưa `fetchXePayAccounts` và `createXePayAccount` vào adapter thay vì gọi trực tiếp từ component.
- `apps/web/src/app/adapters/http/http-adapters.test.ts` — Bổ sung unit test cho `ledger-api`, `planning-api`, `recurring-api`, `notifications-api`, `identity-api` (Mod + profile + password).
- `apps/web/src/app/WorkspaceProvider.tsx` — Nhận diện `401` khi poll/dispatch để đăng xuất sạch phiên hết hạn; hỗ trợ đánh dấu trạng thái cần tải lại (`stale`) khi ghi thành công nhưng đọc lại lỗi.
- `apps/web/src/app/shell/PumoRouter.tsx` — Ẩn nút khôi phục sandbox trên màn hình lỗi khi `apiMode === true`, bổ sung lối thoát xóa phiên cục bộ nếu cần.
- `apps/web/src/features/overview/OverviewPage.tsx` — Sắp giao dịch gần đây theo `occurredAt` giảm dần + `sequence` giảm dần thay vì `.reverse()` phụ thuộc thứ tự mảng.
- `apps/web/src/features/wallets/WalletManager.tsx` — Dùng helper XePay từ `ledger-api.ts`, bỏ nhãn `"MÔ PHỎNG CỤC BỘ"` ở `ImpactPreview` khi `apiMode === true`, giữ ổn định `operationId` theo nội dung form khi retry.
- `apps/web/src/features/pumi/PumiPage.tsx` — Xử lý tách biệt lỗi xác nhận nháp và lỗi `reload()` sau xác nhận; bổ sung đối chiếu trạng thái nháp nếu cần.
- `apps/web/src/features/mod/ModShell.tsx` — Đồng bộ ẩn 2 liên kết `Nhật ký` và `Cảnh báo` khi `apiMode === true` (nhất quán với `ModWorkspace.tsx`).
- `package.json` — Tùy chọn thêm script tiện ích (`mock:api`, `dev:api`, `test:e2e:api`) sau khi người dùng duyệt.

---

## Đợt 1 — Mock server nền tảng và luồng Đăng nhập → Profile → Mở Dashboard

### Mục tiêu đợt

Chứng minh luồng cốt lõi đầu tiên hoạt động trọn vẹn qua mạng thật (`Browser → Vite proxy /api → Node Mock Server`): đăng nhập, lưu phiên, khôi phục phiên sau reload, tải đủ dữ liệu của 10 endpoint trong `workspace-assembler`, hiển thị đúng Dashboard (`#/overview`), xử lý tài khoản rỗng, sai thông tin đăng nhập, hết phiên `401` và lỗi tải trang mà không rơi về sandbox.

### File dự kiến tạo / sửa

- **Tạo:**
  - `scripts/mock-api/server.mjs`
  - `scripts/mock-api/http-helpers.mjs`
  - `scripts/mock-api/state.mjs`
  - `scripts/mock-api/auth.mjs`
  - `scripts/mock-api/routes/identity-mod.mjs` (phần login, logout, profile, registration, password reset/change)
  - Các nhánh `GET` tối thiểu trong `routes/ledger-xepay.mjs`, `routes/planning.mjs`, `routes/recurring.mjs`, `routes/notifications.mjs` để `loadAssembledLedger` hoàn tất đủ 10 yêu cầu
  - `apps/web/src/app/adapters/http/http-workspace-gateway.test.ts`
  - `playwright.api.config.ts`
  - `tests/e2e-api/helpers.ts`
  - `tests/e2e-api/wave1-auth-dashboard.spec.ts`
- **Sửa:**
  - `apps/web/src/app/data/api-client.ts` (thông báo chuẩn cho `403`, kiểm tra phản hồi rỗng/JSON)
  - `apps/web/src/app/adapters/http/http-workspace-gateway.ts` (an toàn khi `hydrateSession` trả `account: null`, gắn `expiresAt` vào `sessions`, dọn token khi `logout`/`hydrate` nhận `401`)
  - `apps/web/src/app/shell/PumoRouter.tsx` (ẩn nút khôi phục sandbox trên màn hình lỗi tải khi `apiMode === true`)
  - `apps/web/src/features/overview/OverviewPage.tsx` (sắp xếp 4 giao dịch gần đây theo `occurredAt` + `sequence` giảm dần)

### Endpoint được bao phủ

- `GET /health`
- `POST /api/v1/identity/login`
- `POST /api/v1/identity/logout`
- `GET /api/v1/identity/profile`
- `PUT /api/v1/identity/profile`
- `PUT /api/v1/identity/password`
- `POST /api/v1/identity/registration/request` & `/confirm`
- `POST /api/v1/identity/password/reset/request` & `/confirm`
- 10 endpoint đọc của `workspace-assembler.ts`:
  - `GET /api/v1/ledger/source-wallets`
  - `GET /api/v1/ledger/purpose-wallets`
  - `GET /api/v1/ledger/transactions?limit=200&offset=...`
  - `GET /api/v1/planning/goals`
  - `GET /api/v1/planning/periods`
  - `GET /api/v1/planning/period-bundles`
  - `GET /api/v1/planning/plan`
  - `GET /api/v1/recurring/schedules`
  - `GET /api/v1/recurring/occurrences`
  - `GET /api/v1/notifications?limit=200`
- Control mock nội bộ: `POST /__mock/reset`, `POST /__mock/faults`, `GET /__mock/state`

### Kịch bản thành công và lỗi

- **Thành công:**
  1. Đăng nhập tài khoản `seeded` tại `#/login` → nhận `accessToken` → gọi `GET /profile` + 10 `GET` qua `/api/v1/...` → mở `#/overview` hiển thị đúng tên, tổng tài sản, ngân sách, ví nguồn, ví mục đích, **4 giao dịch mới nhất** (không bị đảo thành cũ nhất), mục tiêu, số kỳ định kỳ chờ & thông báo chưa đọc → reload trang vẫn giữ nguyên phiên và số liệu.
  2. Đăng nhập tài khoản kịch bản `empty` → mở `#/overview` hiển thị trạng thái rỗng (`0 ₫`, `Chưa có giao dịch nào`), không crash và không hiện dữ liệu sandbox.
  3. Đăng ký mới qua OTP → xác nhận → đăng nhập được và mở dashboard rỗng.
  4. Cập nhật tên hồ sơ (`PUT /identity/profile`) → reload giữ tên mới; đổi mật khẩu (`PUT /identity/password`) → tự đăng xuất, mật khẩu mới đăng nhập lại thành công; khôi phục mật khẩu bằng OTP; đăng xuất phiên hiện tại & mọi thiết bị.
- **Lỗi:**
  1. Sai email hoặc sai mật khẩu → `401`, hiển thị thông báo chung không tiết lộ trường sai, không lưu token.
  2. Tài khoản bị khóa → `401`, không tạo phiên.
  3. Token hết hạn hoặc bị thu hồi trước khi reload → `GET /profile` trả `401` → xóa `pumo.api.token` và chuyển về `#/login`.
  4. `POST /identity/login` thành công (`200`, đã lưu token) nhưng `GET /profile` hoặc 1 trong 10 `GET` của `workspace-assembler` trả `500` (qua `/__mock/faults`) → hiển thị màn hình lỗi phân biệt rõ với lỗi reload, **không** hiện nút `Khôi phục dữ liệu` của sandbox và **không** rơi về dữ liệu sandbox; bấm `Thử lại` chỉ gọi `GET /profile` + 10 `GET` bằng phiên đã lưu (**không gửi lại `POST /identity/login`**) và mở được `#/overview` khi lỗi đọc hết.
  5. Reload trang với phiên đã đăng nhập khi 1 trong 10 `GET` trả `500` → hiển thị màn hình lỗi tải lại dữ liệu, bấm `Thử lại` chỉ tải lại bằng phiên còn hợp lệ.
  6. Nút `Tiếp tục với Google` bị disabled trong API mode, không mở dialog mô phỏng sandbox.

### Cách test

- **Unit/Contract test (Vitest — giả lập `fetch`):**
  - Chạy `vitest run apps/web/src/app/adapters/http/http-adapters.test.ts apps/web/src/app/adapters/http/workspace-assembler.test.ts apps/web/src/app/adapters/http/http-workspace-gateway.test.ts`
  - Kiểm tra thêm unit test cho logic sắp xếp giao dịch gần đây của `OverviewPage` hoặc selector tương ứng.
- **Kiểm thử trình duyệt qua Vite proxy tới mock server (Playwright):**
  - _Điều kiện trước:_ Xin phép người dùng khôi phục link `@playwright/test` (`pnpm install --frozen-lockfile`) nếu chưa có `node_modules/@playwright/test`.
  - Chạy `PLAYWRIGHT_BROWSERS_PATH=$PWD/.tools/ms-playwright playwright test -c playwright.api.config.ts tests/e2e-api/wave1-auth-dashboard.spec.ts`
- **Kiểm tra tĩnh & hồi quy:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm docs:check`.

### Điều kiện kết thúc (Exit Criteria)

- Toàn bộ 10 `GET` lắp ráp dashboard + luồng Identity hoạt động ổn định qua `/api/v1/...` với cả kịch bản `seeded` và `empty`.
- Không còn lỗi hiển thị sai thứ tự giao dịch gần đây trên `OverviewPage` và không còn nút khôi phục sandbox trên màn hình lỗi API mode.
- Unit test (Vitest) và E2E trình duyệt Đợt 1 (Playwright qua proxy) đều PASS; toàn bộ unit test hiện có (`pnpm test`) không hồi quy.

---

## Đợt 2 — Các luồng đọc/ghi chính theo module

Để dễ review và chạy kiểm thử độc lập, Đợt 2 chia thành 4 tiểu-đợt kế tiếp nhau theo đúng thứ tự ưu tiên nghiệp vụ.

### Tiểu-đợt 2A — Ledger (Ví nguồn, Ví mục đích, Giao dịch thủ công, Chuyển nội bộ, Lịch sử & Báo cáo) + Cơ chế Partial Success & Mid-Session 401

- **File dự kiến tạo / sửa:**
  - _Hoàn thiện mock:_ `scripts/mock-api/routes/ledger-xepay.mjs` (đầy đủ route `/api/v1/ledger/*`, gồm cả `GET /report`, phân trang `limit`/`offset`, idempotency `requestId`, các quy tắc số dư/tên/lưu trữ/khôi phục/gỡ liên kết).
  - _Sửa frontend:_
    - `apps/web/src/app/adapters/http/http-workspace-gateway.ts` & `WorkspaceProvider.tsx`: chuẩn hóa bắt `401` giữa phiên (xóa token + thoát về login) và tách **lỗi ghi** với **lỗi làm mới sau ghi** (đánh dấu cần tải lại, thông báo rõ thao tác đã ghi nhận trên server, không gây bấm gửi trùng).
    - `apps/web/src/features/wallets/WalletManager.tsx`: giữ ổn định `operationId` theo nội dung form khi retry cho các form ghi giao dịch/chuyển ví/sửa giao dịch.
  - _Test:_ Mở rộng `http-adapters.test.ts`, `http-workspace-gateway.test.ts`; tạo `tests/e2e-api/wave2-ledger.spec.ts`.
- **Endpoint được bao phủ:**
  - `GET/POST /api/v1/ledger/source-wallets`, `PUT /source-wallets/{id}`, `POST /source-wallets/{id}/archive`, `POST /source-wallets/{id}/restore`
  - `GET/POST /api/v1/ledger/purpose-wallets`, `PUT /purpose-wallets/{id}`, `PUT /purpose-wallets/{id}/status`
  - `GET/POST /api/v1/ledger/transactions`, `PUT/DELETE /api/v1/ledger/transactions/{id}`, `GET /api/v1/ledger/report`
  - `POST /api/v1/ledger/internal-transfers/manual`
- **Kịch bản thành công / lỗi:**
  - _Thành công:_ Tạo/sửa/tùy chỉnh màu-icon ví nguồn và ví mục đích; tạm ngưng/kích hoạt ví mục đích; lưu trữ ví nguồn rỗng (xóa hẳn) và ví nguồn có lịch sử (lưu trữ 30 ngày) rồi khôi phục (có đổi tên khi trùng); ghi thu, ghi chi, chuyển nội bộ giữa hai ví thủ công; sửa/xóa giao dịch thủ công; lọc & tìm kiếm lịch sử qua URL hash; xem Báo cáo và So sánh 2 khoảng ngày; kiểm tra reload sau mỗi thao tác ghi.
  - _Lỗi:_ Chi/chuyển vượt số dư ví nguồn (`422`); tên ví trùng (`422`); gửi trùng `requestId` khác payload (`422`) vs cùng payload (idempotent, không nhân đôi); **ghi khoản chi `200` nhưng lượt `GET` làm mới trả `500`** (UI báo đã ghi nhưng chưa tải được dữ liệu mới, reload thấy đúng 1 giao dịch); token bị thu hồi giữa phiên trả `401` tự đưa về `#/login`.
- **Cách test:** Vitest (`http-adapters.test.ts` + `http-workspace-gateway.test.ts`) + Playwright API mode (`tests/e2e-api/wave2-ledger.spec.ts`).
- **Điều kiện kết thúc:** Mọi thao tác đọc/ghi Ledger bền vững qua reload, kiểm chứng đạt cả ca lỗi `422`, `401` giữa phiên và ca ghi thành công nhưng lượt đọc lại lỗi.

### Tiểu-đợt 2B — Planning (Ngân sách theo kỳ & Mục tiêu tiết kiệm)

- **File dự kiến tạo / sửa:**
  - _Hoàn thiện mock:_ `scripts/mock-api/routes/planning.mjs` (đầy đủ `/plan`, `/periods/process`, `/periods`, `/period-bundles`, `/periods/{id}`, `/allocations`, `/automatic-grants`, `/goals*`, nguyên tử xuyên module với `ledger` khi ghi/sửa/xóa chi mục tiêu và giải phóng tiền khi đóng mục tiêu).
  - _Sửa frontend (nếu phát hiện lệch khi test):_ Kiểm tra tạo kỳ tự động đầu tiên khi `periods` rỗng và `cadence === 'week'` trong `planning-api.ts` / `workspace-assembler.ts`.
  - _Test:_ Mở rộng `http-adapters.test.ts` cho toàn bộ nhánh `planning-api.ts`; tạo `tests/e2e-api/wave2-planning.spec.ts`.
- **Endpoint được bao phủ:**
  - `GET/PUT /api/v1/planning/plan`
  - `POST /api/v1/planning/periods/process`
  - `GET/POST /api/v1/planning/periods`, `GET /api/v1/planning/period-bundles`, `GET /api/v1/planning/periods/{id}`, `/allocations`, `/automatic-grants`
  - `POST /api/v1/planning/periods/{id}/allocations`
  - `GET/POST /api/v1/planning/goals`, `PUT /goals/{id}`, `POST /goals/{id}/savings`, `POST /goals/{id}/close`
  - `POST/PUT/DELETE /api/v1/planning/goals/{id}/expenses` và `.../expenses/{entryId}`
- **Kịch bản thành công / lỗi:**
  - _Thành công:_ Lưu kế hoạch tuần/tháng với thứ tự ưu tiên và cờ `auto`; xử lý đầu kỳ đến hạn (có cả ca đủ tiền và ca thiếu tiền sinh `AutomaticGrantSummary` thiếu một phần); phân bổ thêm, điều chuyển giữa 2 mục đích, thu hồi về chưa phân bổ; kiểm tra `Lịch sử phân bổ`; tạo/sửa mục tiêu; nạp/rút tiền mục tiêu; ghi chi từ mục tiêu (trong mức `saved` và vượt `saved` tạo `topupVnd`), sửa giảm số tiền (hoàn `topupVnd` trước rồi mới hoàn `savedVnd`), xóa chi mục tiêu; hoàn thành và hủy mục tiêu; kiểm tra reload.
  - _Lỗi:_ Phân bổ vượt `Chưa phân bổ` (`422`); rút vượt `savedVnd` (`422`); chi/sửa mục tiêu đã đóng (`422`); kịch bản `shortfall` hiển thị banner thiếu hụt và cho phép thu hồi về chưa phân bổ; ghi phân bổ thành công nhưng lượt đọc lại trả `500`.
- **Cách test:** Vitest (`http-adapters.test.ts` + `workspace-assembler.test.ts`) + Playwright API mode (`tests/e2e-api/wave2-planning.spec.ts`).
- **Điều kiện kết thúc:** Toàn bộ luồng ngân sách và mục tiêu khớp công thức số dư/`Chưa phân bổ`/`savedVnd`/`spentVnd` trước và sau reload.

### Tiểu-đợt 2C — Recurring & Notifications

- **File dự kiến tạo / sửa:**
  - _Hoàn thiện mock:_ `scripts/mock-api/routes/recurring.mjs`, `scripts/mock-api/routes/notifications.mjs` (gồm 11 `NotificationKinds`, tự sinh thông báo từ sự kiện đến hạn/ngân sách/thiếu tiền/đồng bộ/bảo mật, chống trùng theo `DeduplicationKey`, và route tương thích `/api/v1/recurring/notifications*`).
  - _Sửa frontend:_ `WorkspaceProvider.tsx` (xử lý `401` khi `pollNotifications` gặp phiên bị thu hồi thay vì nuốt lỗi); kiểm tra thứ tự cập nhật nếu `saveSchedule` thành công bước 1 nhưng lỗi bước `/occurrences/generate`.
  - _Test:_ Bổ sung unit test cho `recurring-api.ts` và `notifications-api.ts` trong `http-adapters.test.ts`; tạo `tests/e2e-api/wave2-recurring-notifications.spec.ts`.
- **Endpoint được bao phủ:**
  - `GET/POST /api/v1/recurring/schedules`, `PUT /schedules/{id}`, `PUT /schedules/{id}/status`
  - `POST /api/v1/recurring/occurrences/generate`, `GET /api/v1/recurring/occurrences`
  - `POST /occurrences/{id}/skip`, `PUT/DELETE /occurrences/{id}/confirmation`, `POST /occurrences/{id}/record-and-confirm`
  - `GET /api/v1/notifications`, `PUT /api/v1/notifications/read`
  - `GET /api/v1/notifications/preferences`, `PUT /api/v1/notifications/preferences/{kind}`, `GET /api/v1/notifications/email-deliveries`
- **Kịch bản thành công / lỗi:**
  - _Thành công:_ Tạo/sửa/tạm dừng/tiếp tục/xóa lịch định kỳ; lọc kỳ quá hạn/hôm nay/7 ngày tới; xác nhận kỳ bằng giao dịch có sẵn; xác nhận kỳ bằng ghi giao dịch mới nguyên tử (kèm kiểm tra ví nguồn giảm 1 lần); bỏ qua kỳ; hủy xác nhận kỳ (giao dịch vẫn giữ trong Ledger); xóa giao dịch thủ công đang gắn kỳ làm kỳ tự về `Chờ xử lý`; xem thông báo, điều hướng `Mở chi tiết` theo từng `targetType`, đánh dấu đọc 1 mục và đọc tất cả; bật/tắt tùy chọn nhận email theo loại và reload kiểm chứng bền vững; poll 15s/focus nhận thông báo mới từ server.
  - _Lỗi:_ Xác nhận kỳ bằng giao dịch sai chiều thu/chi hoặc đã gắn kỳ khác (`422`); bỏ qua kỳ đã xác nhận (`422`); lỗi lưu tùy chọn email hiển thị alert và giữ nguyên checkbox cũ; `401` khi poll thông báo đưa người dùng về `#/login`.
- **Cách test:** Vitest (`http-adapters.test.ts` + `http-workspace-gateway.test.ts`) + Playwright API mode (`tests/e2e-api/wave2-recurring-notifications.spec.ts`).
- **Điều kiện kết thúc:** Toàn bộ luồng định kỳ và thông báo đạt tiêu chí bền vững qua reload và có đủ unit test + E2E trình duyệt.

### Tiểu-đợt 2D — XePay, Pumi (nháp văn bản) và Mod Portal

- **File dự kiến tạo / sửa:**
  - _Hoàn thiện mock:_
    - `scripts/mock-api/routes/ledger-xepay.mjs` (đầy đủ `/api/v1/xepay/*`, gồm lọc `IsVisible`, xác thực chữ ký HMAC-SHA256 của `/webhook`, chống trùng `providerEventId`, trạng thái `awaitingReconciliation`, bắn `502` + thông báo `sync-error`).
    - `scripts/mock-api/routes/pumi.mjs` (parser tiếng Việt theo `TransactionTextParser`, quota 15/ngày UTC+7, `requestId` idempotency, xác nhận nguyên tử với Ledger/Goal, hủy nháp, `GET /drafts/{id}`).
    - `scripts/mock-api/routes/identity-mod.mjs` (đầy đủ `/api/v1/mod/accounts`, `/mod/history`, `/mod/accounts/{id}/lock` thu hồi phiên User ngay lập tức).
  - _Sửa frontend:_
    - `apps/web/src/app/adapters/http/ledger-api.ts` & `WalletManager.tsx`: đưa `fetchXePayAccounts` / `createXePayAccount` vào `ledger-api.ts`, bỏ nhãn `"MÔ PHỎNG CỤC BỘ"` ở `ImpactPreview` khi `apiMode === true`.
    - `apps/web/src/features/pumi/PumiPage.tsx`: tách xử lý lỗi `confirmPumiDraft` với lỗi `reload()` sau xác nhận để không đánh dấu sai hay khóa người dùng ở màn hình lỗi mà không hiểu giao dịch đã ghi.
    - `apps/web/src/features/mod/ModShell.tsx`: đồng bộ điều hướng `apiMode` với `ModWorkspace.tsx`.
  - _Test:_ Mở rộng `http-adapters.test.ts` (XePay + Mod); tạo `tests/e2e-api/wave2-xepay-pumi-mod.spec.ts`.
- **Endpoint được bao phủ:**
  - `GET/POST /api/v1/xepay/accounts`, `POST /api/v1/xepay/links`, `POST /api/v1/xepay/links/{walletId}/sync`, `POST /api/v1/xepay/webhook`
  - `PUT /api/v1/ledger/transactions/{id}/classification`, `POST /api/v1/ledger/internal-transfers/pair`, `POST /api/v1/ledger/internal-transfers/manual-counterpart`, `POST /api/v1/ledger/source-wallets/{id}/unlink`, `PUT /api/v1/planning/goals/{id}/linked-expenses/{entryId}`
  - `GET /api/v1/pumi/usage/today`, `POST /api/v1/pumi/drafts/text`, `GET /api/v1/pumi/drafts/{id}`, `PUT /api/v1/pumi/drafts/{id}/confirmation`, `POST /api/v1/pumi/drafts/{id}/cancel`
  - `GET /api/v1/mod/accounts`, `GET /api/v1/mod/history`, `PUT /api/v1/mod/accounts/{id}/lock`
- **Kịch bản thành công / lỗi:**
  - _Thành công:_ Mở tài khoản mẫu XePay → liên kết ví mới và liên kết ví thủ công có sẵn → bắn biến động qua webhook có chữ ký HMAC-SHA256 hợp lệ & bấm `Đồng bộ XePay` → phân loại chi vào mục đích, gắn vào mục tiêu, xác nhận khoản thu, tạo đối ứng thủ công, ghép 2 biến động nội bộ, đối chiếu với kỳ định kỳ → ngắt liên kết về ví thủ công; Pumi tạo nháp đầy đủ và nháp thiếu số tiền/loại → sửa & xác nhận nháp (cả chi mục đích lẫn chi mục tiêu) → hủy nháp → kiểm tra số lượt `N/15` sau reload; Mod đăng nhập `#/mod-portal` → khóa User kèm lý do → xác nhận User cũ bị `401` và không login được → xem chi tiết ở `#/mod/actions` → mở khóa User → User đăng nhập lại được.
  - _Lỗi:_ Webhook sai chữ ký (`401`) / JSON lỗi (`400`); XePay sync trả `502` giữ nguyên số dư và tạo thông báo `sync-error`; liên kết lệch số dư dự kiến (`422`); phân loại lại biến động đã phân loại (`422`); Pumi hết 15 lượt chặn tạo nháp mới (`422`) nhưng vẫn xác nhận được nháp còn hiệu lực; xác nhận nháp đã hủy (`422`); xác nhận nháp thành công (`200`) nhưng `reload()` sau đó lỗi (`500`); User truy cập `/api/v1/mod/*` (`403`) và Mod truy cập `/api/v1/ledger/*` (`403`); Mod khóa chính mình hoặc bỏ trống lý do (`422`).
- **Cách test:** Vitest (`http-adapters.test.ts` + `http-workspace-gateway.test.ts`) + Playwright API mode (`tests/e2e-api/wave2-xepay-pumi-mod.spec.ts`).
- **Điều kiện kết thúc:** Toàn bộ luồng đã có hợp đồng ở cả 8 phân hệ đều chạy qua proxy tới mock server, có kiểm chứng reload, lỗi quyền, lỗi validation và partial success.

---

## Đợt 3 — Các luồng cần hợp đồng mới (Thực hiện sau khi nhóm chốt contract)

> **Cổng điều kiện bắt buộc:** Không triển khai từng hạng mục trong Đợt 3 cho tới khi nhóm thống nhất route, request/response DTO, mã lỗi với backend và cập nhật chính thức vào `docs/guides/api-contract-guide.md`.

Mỗi tiểu-đợt dưới đây có thể thực hiện và review độc lập ngay khi contract tương ứng được chốt:

| Tiểu-đợt                                       | Use Case                                                                                                                                                                     | File dự kiến cập nhật sau khi chốt contract                                                                                                                                                                                                          | Kịch bản chính & lỗi cần kiểm chứng                                                                                                                                                                                                                         | Điều kiện kết thúc                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **3A. Google OAuth**                           | `U102` (`FR-1-03`)                                                                                                                                                           | `identity-api.ts`, `http-workspace-gateway.ts`, `Phase2LoginPage.tsx`, `AccountPage.tsx`, `scripts/mock-api/routes/identity-mod.mjs`, unit + E2E test                                                                                                | Đăng nhập Google tạo mới User (`VND`/`vi`), gộp tài khoản trùng email, Google-only đặt mật khẩu qua OTP `U104`, từ chối cấp quyền quay về login, tài khoản bị khóa bị chặn                                                                                  | Pass unit test + E2E OAuth qua mock; `AccountPage` hiển thị đúng phương thức đăng nhập theo `AccountSummary` |
| **3B. Ảnh đại diện hồ sơ**                     | `U106` (`FR-1-07`)                                                                                                                                                           | `identity-api.ts`, `http-workspace-gateway.ts`, `AccountPage.tsx`, `scripts/mock-api/routes/identity-mod.mjs`, unit + E2E test                                                                                                                       | Tải ảnh JPG/PNG ≤ 5 MB, hiển thị trên `AccountPage` + `AppShell`, giữ nguyên sau reload, gỡ ảnh; từ chối sai định dạng hoặc quá 5 MB (`422`)                                                                                                                | Pass unit test multipart/URL + E2E tải/xóa avatar bền vững sau reload                                        |
| **3C. Nhật ký & Cảnh báo Mod**                 | `U109`, `U110` (`FR-1-12`, `FR-1-13`)                                                                                                                                        | `identity-api.ts`, `http-workspace-gateway.ts`, `prototype-accounts.ts` (bỏ literal mô phỏng ở `device`/`address`, thêm loại cảnh báo `rate-limit`), `ModShell.tsx`, `ModWorkspace.tsx`, `scripts/mock-api/routes/identity-mod.mjs`, unit + E2E test | Lọc nhật ký theo user/loại sự kiện (không lộ dữ liệu tài chính); xem cảnh báo đăng nhập sai ≥5 lần/10 phút và vượt rate-limit ≥3 lần/10 phút; khóa tài khoản hoặc bỏ qua kèm lý do; xác nhận xuất hiện trong `#/mod/actions` sau reload                     | Pass unit test + E2E Mod Portal đủ 4 tab (`Tài khoản`, `Nhật ký`, `Cảnh báo`, `Lịch sử Mod`)                 |
| **3D. Ảnh hóa đơn Pumi (Upload & Camera OCR)** | `U501`, `U506` (`FR-5-01`, `FR-5-08`)                                                                                                                                        | `pumi-api.ts`, `PumiPage.tsx`, `ReceiptInput.tsx` (đồng bộ giới hạn 5 MB theo FR-5-01), `CapturePreview.tsx`, `scripts/mock-api/routes/pumi.mjs`, unit + E2E test                                                                                    | Tải ảnh / chụp ảnh → nhận nháp có số tiền/ngày/nơi bán/trường thiếu → sửa & xác nhận ghi sổ; từ chối ảnh sai định dạng/quá 5 MB/nhiều hóa đơn không tính lượt; nháp quá hạn 24h không cho xác nhận (`422`); lỗi dịch vụ OCR cho thử lại không nhân đôi lượt | Pass unit test + E2E upload & camera OCR qua mock server                                                     |
| **3E. Truy vấn, phân tích & gợi ý Pumi**       | `U503`, `U504`, `U505` (`FR-5-04`–`FR-5-07`)                                                                                                                                 | `pumi-api.ts`, `PumiPage.tsx`, `PumiComparison.tsx`, `scripts/mock-api/routes/pumi.mjs`, unit + E2E test                                                                                                                                             | Hỏi số dư ví & tổng thu/chi (khớp số liệu backend, không biến dữ liệu thiếu thành 0); so sánh 2 kỳ (kỳ gốc = 0 không chia 0); nhận gợi ý ngân sách và mở `AllocationDialog` không tự áp dụng; dùng chung quota 15 lượt/ngày                                 | Pass unit test + E2E đủ 3 luồng hỏi đáp, so sánh, gợi ý Pumi                                                 |
| **3F. Đồng bộ các lệch hợp đồng phụ**          | `U204`/`U205` (ví mục đích), `U211` (sửa/xóa chuyển nội bộ), `U305` (hạ mốc mục tiêu), `U401` (bỏ yêu cầu mục tiêu đã đóng), `U302` (`rebalance`), `U309` (`/ledger/report`) | Adapter & màn hình tương ứng theo quyết định cuối cùng của nhóm                                                                                                                                                                                      | Kiểm chứng từng quy tắc nghiệp vụ đã được backend cập nhật khớp Template 1                                                                                                                                                                                  | Không còn mục lệch chưa giải quyết giữa Template 1, backend và frontend                                      |

---

## Đợt 4 — Kiểm thử tích hợp toàn luồng và hướng dẫn chuyển proxy sang ASP.NET

### Mục tiêu đợt

Xác nhận toàn bộ ứng dụng chạy ổn định trên cả desktop lẫn mobile viewport ở API mode, không gây hồi quy cho sandbox, và cung cấp tài liệu thao tác rõ ràng để chuyển `PUMO_API_TARGET` sang `Pumo.Api` (ASP.NET Core + Supabase PostgreSQL) khi backend triển khai từng module.

### File dự kiến tạo / sửa

- **Tạo:**
  - `docs/guides/frontend-api-integration-guide.md` — Hướng dẫn:
    1. Khởi chạy local mock server và Vite API mode (`PUMO_API_TARGET` trỏ mock).
    2. Chuyển `PUMO_API_TARGET` sang ASP.NET Core thật (`http://127.0.0.1:3001`) chạy với Supabase PostgreSQL (`ConnectionStrings__Pumo` trỏ pooler/direct Postgres của Supabase, `Identity__SigningKey`, `Database__MigrateOnStartup`, `XePay__WebhookKey` khi cần).
    3. Quy trình nghiệm thu từng module khi chuyển từ `501 Not Implemented` trên scaffold ASP.NET sang triển khai thật (checklist smoke test từng module).
    4. Ranh giới bảo mật: giữ toàn bộ connection string Supabase, JWT signing key, webhook key và SMTP/AI key ở phía backend ASP.NET (tuyệt đối không dùng tiền tố `VITE_`).
- **Sửa (nếu cần):**
  - `package.json`: bổ sung script `mock:api`, `dev:api`, `test:e2e:api` (giữ nguyên `dev`, `test`, `test:e2e` cho sandbox).
  - `README.md` / `docs/guides/README.md`: thêm liên kết tới hướng dẫn mới (nếu được duyệt).

### Kịch bản kiểm thử tích hợp tổng hợp

1. **Chạy trọn bộ Unit/Contract test (Vitest):**
   - `pnpm test` — xác nhận toàn bộ unit test domain, sandbox, UI preferences, HTTP adapters, `workspace-assembler` và `http-workspace-gateway` đều PASS.
2. **Chạy trọn bộ E2E API mode qua Vite proxy → Mock server (Playwright):**
   - `PLAYWRIGHT_BROWSERS_PATH=$PWD/.tools/ms-playwright playwright test -c playwright.api.config.ts` trên cả 2 project `desktop-chromium` và `mobile-chromium` (kiểm tra thêm responsive và dark mode ở API mode).
3. **Chạy hồi quy Sandbox E2E (Playwright):**
   - `PLAYWRIGHT_BROWSERS_PATH=$PWD/.tools/ms-playwright playwright test` (dùng nguyên `playwright.config.ts` với `VITE_PUMO_API_MODE=false`) — xác nhận 100% test sandbox hiện có vẫn PASS.
4. **Kiểm tra chuyển proxy sang ASP.NET thật (Smoke Test):**
   - Khởi động `Pumo.Api` (`dotnet run --project apps/Pumo.Api.csproj` với `ConnectionStrings__Pumo` Supabase + `Identity__SigningKey`), đặt `VITE_PUMO_API_MODE=true` và `PUMO_API_TARGET=http://127.0.0.1:3001`.
   - Điều kiện tối thiểu để mở dashboard với ASP.NET thật: `POST /api/v1/identity/login`, `GET /api/v1/identity/profile` và đủ cả **10 endpoint đọc** khi mở dashboard (`source-wallets`, `purpose-wallets`, `transactions`, `goals`, `periods`, `period-bundles`, `plan`, `schedules`, `occurrences`, `notifications`) đều đã triển khai thay cho stub `501`.
   - Xác nhận `GET /api/v1/...` đi đúng qua Vite proxy tới `Pumo.Api`; các endpoint còn TODO trả `501` được frontend hiển thị đúng thông báo tiếng Việt thân thiện mà không rơi về sandbox; các module backend đã xong pass đúng các kịch bản AC tương ứng.
5. **Kiểm tra chất lượng mã và tài liệu:**
   - `pnpm lint`, `pnpm typecheck`, `pnpm --filter @pumo/web build`, `pnpm format:check`, `pnpm docs:check`.

### Điều kiện kết thúc (Exit Criteria)

- Toàn bộ suite Vitest (`pnpm test`), Playwright API mode (desktop + mobile) và Playwright sandbox đều PASS sau đợt chỉnh sửa cuối cùng.
- `pnpm lint`, `pnpm typecheck`, `pnpm --filter @pumo/web build`, `pnpm format:check` và `pnpm docs:check` đều đạt không lỗi.
- Tài liệu hướng dẫn chuyển `PUMO_API_TARGET` sang ASP.NET Core + Supabase đầy đủ, đã đối chiếu đường dẫn và biến môi trường thực tế trong `apps/Program.cs`, `apps/web/vite.config.ts` và `apphost.cs`.
