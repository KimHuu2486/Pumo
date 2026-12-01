# Hướng dẫn tích hợp và kiểm thử Frontend API Mode

Tài liệu này mô tả cách chạy ứng dụng web Pumo ở chế độ API (`VITE_PUMO_API_MODE=true`) với máy chủ mock HTTP cục bộ bằng Node.js và cách chuyển proxy sang backend ASP.NET Core (`Pumo.Api`) kết nối PostgreSQL trên Supabase.

## 1. Kiến trúc đường gọi `/api/v1/...`

Ở chế độ API, frontend luôn gọi các đường dẫn tương đối `/api/v1/...` thông qua HTTP client dùng chung ([api-client.ts](../../apps/web/src/app/data/api-client.ts)). Vite dev server ([vite.config.ts](../../apps/web/vite.config.ts)) chuyển tiếp mọi request `/api/*` tới biến môi trường `PUMO_API_TARGET` (mặc định `http://127.0.0.1:3001`):

- **Phát triển và kiểm thử frontend độc lập**: `PUMO_API_TARGET=http://127.0.0.1:3101` (Node.js mock HTTP server cục bộ tại [server.mjs](../../scripts/mock-api/server.mjs)).
- **Tích hợp backend thật**: `PUMO_API_TARGET=http://127.0.0.1:3001` (`Pumo.Api` ASP.NET Core kết nối database PostgreSQL do Supabase lưu trữ).

Frontend không bao giờ kết nối trực tiếp tới Supabase hay tự rơi về dữ liệu sandbox khi request HTTP lỗi.

## 2. Chạy Web với Mock HTTP Server cục bộ

Mock server chỉ dùng thư viện chuẩn của Node.js (`node:http`, `node:crypto`, `node:url`), không cần cài thêm package.

### Khởi chạy bằng hai terminal

Terminal 1 — chạy mock HTTP server trên cổng `3101`:

```bash
MOCK_API_PORT=3101 node scripts/mock-api/server.mjs
```

Terminal 2 — chạy web ở chế độ API trỏ proxy sang mock server:

```bash
VITE_PUMO_API_MODE=true PUMO_API_TARGET=http://127.0.0.1:3101 pnpm --filter @pumo/web dev --port 4174
```

Mở trình duyệt tại `http://127.0.0.1:4174/Pumo/`.

### Tài khoản hạt giống mặc định (`seeded`)

| Vai trò | Cổng đăng nhập | Email                | Mật khẩu        | Ghi chú                                                                                               |
| ------- | -------------- | -------------------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| `User`  | `#/login`      | `kimhuu@example.com` | `PumoDemo!2026` | Có sẵn ví nguồn, ví mục đích, 5 giao dịch, kỳ & kế hoạch ngân sách, mục tiêu, lịch định kỳ, thông báo |
| `User`  | `#/login`      | `empty@example.com`  | `PumoDemo!2026` | Tài khoản rỗng hoàn toàn để kiểm tra trạng thái dữ liệu trống                                         |
| `User`  | `#/login`      | `locked@example.com` | `PumoDemo!2026` | Tài khoản đang bị khóa (đăng nhập nhận `401`)                                                         |
| `Mod`   | `#/mod-portal` | `mod@example.com`    | `PumoMod!2026`  | Quản trị viên có quyền khóa/mở khóa `User` và xem lịch sử kiểm duyệt                                  |

### Các biến môi trường của mock server

- `MOCK_API_HOST`: địa chỉ lắng nghe, mặc định `127.0.0.1`.
- `MOCK_API_PORT`: cổng lắng nghe, mặc định `3101`.
- `MOCK_API_SCENARIO`: kịch bản hạt giống khởi tạo (`seeded`, `empty`, `shortfall`, `pending-sync`, `pumi-limit`).
- `MOCK_API_NOW`: cố định đồng hồ nghiệp vụ UTC+7 dạng ISO-8601 (ví dụ `2026-11-23T10:00:00+07:00`). Để trống để dùng thời gian hệ thống hiện tại.
- `XEPAY_WEBHOOK_KEY`: khóa HMAC-SHA256 dùng để xác thực header `X-XePay-Signature` trên `POST /api/v1/xepay/webhook`.

### Điều khiển state khi kiểm thử tự động (`/__mock/*`)

Các route `/__mock/*` nằm ngoài `/api/v1/*`, không đi qua Vite proxy và chỉ dành cho test runner gọi trực tiếp tới `http://127.0.0.1:3101`:

- `POST /__mock/reset`: đặt lại toàn bộ kho dữ liệu với `{ "scenario": "seeded" | "empty" | "shortfall" | "pending-sync" | "pumi-limit", "now": "..." }`.
- `POST /__mock/faults`: tiêm lỗi có kiểm soát (`401`, `403`, `422`, `500`, `501`, `502`, ngắt kết nối hoặc thu hồi phiên đang hoạt động).
- `POST /__mock/xepay/movement`: phát biến động ngân hàng cho một tài khoản XePay (đẩy qua webhook hoặc xếp hàng chờ `POST /api/v1/xepay/links/{id}/sync`).
- `GET /__mock/state`: đọc ảnh chụp trạng thái hiện tại và nhật ký request để kiểm chứng độc lập với giao diện.

Khi chạy kiểm thử trình duyệt dùng chung một tiến trình mock, chạy tuần tự với **1 worker** (`workers: 1`, `fullyParallel: false`) và gọi `POST /__mock/reset` trước mỗi kịch bản.

Các yêu cầu OTP trả `204` với body rỗng. Test tích hợp đọc mã mẫu từ bộ nhớ của tiến trình mock. Mock báo Google chưa cấu hình và trả dữ liệu hóa đơn mẫu để kiểm tra bước sửa nháp trước khi ghi sổ.

## 3. Chuyển proxy sang ASP.NET Core và Supabase

Không cần sửa mã nguồn frontend khi chuyển từ mock sang ASP.NET thật:

1. Cấu hình `Pumo.Api` kết nối PostgreSQL trên Supabase (qua chuỗi kết nối `ConnectionStrings__Pumo` và khóa ký `Identity__SigningKey` trong User Secrets hoặc biến môi trường máy chủ — không lưu bí mật trong mã nguồn hoặc kho lưu trữ).
2. Khởi chạy `Pumo.Api` (ví dụ tại `http://127.0.0.1:3001`) và kiểm tra `GET http://127.0.0.1:3001/health` trả `200 {"status":"ok"}`.
3. Chạy frontend với:

```bash
VITE_PUMO_API_MODE=true PUMO_API_TARGET=http://127.0.0.1:3001 pnpm --filter @pumo/web dev --port 5173
```

### Điều kiện tối thiểu để mở Dashboard (`#/overview`)

Trước khi người dùng vào được màn hình Tổng quan trên ASP.NET thật, backend phải triển khai hoàn chỉnh (không trả `501`) tối thiểu các endpoint sau:

1. `POST /api/v1/identity/login` (cấp JWT có `sub`, `sid`, `role: "User"`).
2. `GET /api/v1/identity/profile`.
3. Toàn bộ **10 endpoint đọc song song** của `workspace-assembler.ts`:
   - `GET /api/v1/ledger/source-wallets`
   - `GET /api/v1/ledger/purpose-wallets`
   - `GET /api/v1/ledger/transactions?limit=200&offset=0`
   - `GET /api/v1/planning/goals`
   - `GET /api/v1/planning/periods`
   - `GET /api/v1/planning/period-bundles`
   - `GET /api/v1/planning/plan`
   - `GET /api/v1/recurring/schedules`
   - `GET /api/v1/recurring/occurrences`
   - `GET /api/v1/notifications?limit=200`

### Hành vi khi một phần endpoint ASP.NET còn trả `501`

- Nếu một trong 10 endpoint đọc dashboard trả `501` sau khi `POST /api/v1/identity/login` đã thành công, giao diện giữ phiên hợp lệ và hiển thị màn hình lỗi rõ ràng. Nút **Thử lại** chỉ tải lại dữ liệu bằng token hiện có, không gửi lại `POST /api/v1/identity/login`.
- Nếu một thao tác ghi (ví dụ tạo ví hoặc xác nhận nháp Pumi) trả `501`, thông báo lỗi Tiếng Việt chuẩn được hiển thị ngay trong biểu mẫu và giữ nguyên trạng thái hiện tại.
- Nếu thao tác ghi trả `200`/`201` nhưng lượt đọc làm mới ngay sau đó gặp lỗi (`500`/`501`/mất mạng), giao diện gắn cờ `stale`, khóa ghi tiếp để tránh thao tác chồng chéo, và hiển thị thanh cảnh báo kèm nút **Tải lại dữ liệu**.

## 4. Trạng thái tích hợp hợp đồng backend và khóa công cụ Demo

Đăng nhập Google (`U102`), OTP qua Brevo HTTPS API, tải lên / cắt tròn / hiển thị / gỡ ảnh đại diện hồ sơ (`U106`: `PUT/GET/DELETE /api/v1/identity/profile/avatar`), kết nối ngân hàng thật SePay OAuth 2.0 (`/api/v1/sepay/*`), nhận diện ảnh hóa đơn (`U501`, `U506`) và truy vấn số dư, báo cáo, so sánh kỳ cùng gợi ý ngân sách qua Pumi (`U503`–`U505`) đều đã có hợp đồng chính thức trong [Hợp đồng dữ liệu](api-contract-guide.md) và hoạt động đầy đủ ở chế độ API. Kiểm thử với backend thật cần cấu hình khóa dịch vụ ngoài tương ứng.

Ở chế độ API (`VITE_PUMO_API_MODE=true`), hàm [resolveDemoTools](../../apps/web/src/app/platform/demo-tools.ts) khóa cứng cờ `?demoTools=1` để các công cụ nạp fixture và giả lập lỗi của Sandbox không bao giờ xuất hiện.

Phạm vi sau mới mô phỏng ở chế độ Sandbox, chưa mở endpoint backend chính thức trong đợt hiện tại:

- Nhật ký hoạt động người dùng và cảnh báo hành vi bất thường trên Mod Portal (`U109`, `U110`).
