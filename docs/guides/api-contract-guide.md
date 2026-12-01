# Hợp đồng dữ liệu Frontend ↔ Backend của Pumo

> Xem [README của scaffold](../../README.md) để chạy môi trường hiện tại và kiểm tra phạm vi các use case còn TODO.

Các bảng dưới đây ghi hợp đồng HTTP để nhóm triển khai từng module. Phản hồi thành công và quy tắc nghiệp vụ mô tả hành vi của prototype. Trên scaffold, request hợp lệ đi tới use case còn TODO nhận HTTP 501. Tên trường trong bảng là tên **JSON trên đường truyền**. Adapter TypeScript có thể đổi tên hoặc ghép nhiều phản hồi trước khi giao diện sử dụng.

## 1. Kết nối và quy ước chung

| Môi trường                | Cách frontend gọi                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web khi bật API mode      | Vite nhận đường dẫn tương đối `/api/v1/…` rồi proxy `/api` sang `PUMO_API_TARGET`. Mặc định trỏ đến `http://127.0.0.1:3001`.                        |
| Android/iOS qua Capacitor | `VITE_PUMO_API_BASE_URL` có thể đặt địa chỉ API lúc build. Mặc định Android dùng `http://10.0.2.2:3001`, iOS dùng `http://127.0.0.1:3001`.          |
| Sandbox trong trình duyệt | Mặc định khi chạy `pnpm dev`, hoặc khi `VITE_PUMO_API_MODE` khác `true`, gateway đọc/ghi kho cục bộ. Các bảng HTTP dưới đây áp dụng cho chế độ API. |

Có thể tra schema đang chạy tại [OpenAPI JSON](http://127.0.0.1:3001/openapi/v1.json) và thử gọi tại [Scalar](http://127.0.0.1:3001/scalar/v1) trong Development. `GET /health` trả `200 {"status":"ok"}` công khai. Các nhóm nghiệp vụ thông thường được đăng ký khi có kết nối database Pumo và khóa ký Identity. XePay có điều kiện riêng ở mục 5.

### Dữ liệu trên đường truyền

- JSON dùng `camelCase`. Gửi `Content-Type: application/json` khi gửi body. Trong bảng, **—** nghĩa là endpoint không đọc tham số hoặc body ở cột tương ứng. **`{}`** là một object JSON rỗng. Với endpoint yêu cầu body, gửi object JSON kể cả khi mọi trường đều tùy chọn.
- `UUID` là chuỗi GUID. Các tham số đường dẫn `{id}`, `{entryId}` và `{walletId}` là UUID. ID tài khoản và ID biến động của XePay là chuỗi của nhà cung cấp. Tên `providerAccountId` và `providerEventId` biểu thị các ID ngoài đó trong DTO Ledger.
- `VND` là số nguyên JSON, đơn vị đồng. Backend dùng `long` (int64) và web dùng `number`. Giữ các giá trị cần tính chính xác trên web trong khoảng số nguyên an toàn của JavaScript. Trường tiền có thể nhận số âm khi nghiệp vụ quy định đó là bút toán điều chỉnh hoặc rút tiền.
- `Date` là ngày `YYYY-MM-DD` theo lịch nghiệp vụ UTC+7. `Timestamp` là ISO-8601 có offset, ví dụ `2026-11-21T10:30:00+07:00` và `2026-11-21T03:30:00Z` là cùng thời điểm. Frontend chuẩn hóa hiển thị tài chính sang UTC+7. Các cặp `startOn` và `endOnExclusive` tính ngày bắt đầu và loại ngày kết thúc.
- Ở phần **kiểu phản hồi**, dấu `?` sau kiểu nghĩa là giá trị có thể là `null`, chẳng hạn `targetId: UUID?`. Với **body**, `name`, `email`, `password`, `code`, `note`, `color` và `icon` là chuỗi. Các cờ `isExpense`, `moderator`, `allDevices`, `locked`, `completed`, `isActive` và `emailEnabled` là boolean JSON. Trường được ghi là “tùy chọn” có thể bỏ qua theo quy tắc tại dòng tương ứng. Hai cách truyền `null` và bỏ trường chỉ tương đương khi endpoint xử lý chúng giống nhau.

### Xác thực và mã lỗi

Gửi `Authorization: Bearer <accessToken>` cho các API được bảo vệ. JWT có `sub` (mã tài khoản), `sid` (mã phiên) và `role` (`User` hoặc `Mod`). API lấy chủ sở hữu từ phiên đã xác thực. Frontend gọi profile để khôi phục người dùng từ token đã lưu.

| Mã                          | Ý nghĩa đối với client                                                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200 OK`                    | Trả JSON theo kiểu ở cột phản hồi. Một số endpoint có thể trả `null`.                                                                                                                     |
| `201 Created`               | Tạo thành công và trả JSON. Các endpoint tạo của Pumo có thể không gửi header `Location`.                                                                                                 |
| `204 No Content`            | Thành công với body rỗng. `api-client.ts` trả `undefined` mà không gọi `response.json()`.                                                                                                 |
| `400 Bad Request`           | JSON sai cú pháp (`ProblemDetails`), query không bind được hoặc webhook có JSON không hợp lệ.                                                                                             |
| `401 Unauthorized`          | Thiếu token, token hết hạn, phiên bị thu hồi hoặc không hợp lệ. Cũng dùng cho đăng nhập thất bại và webhook sai chữ ký. Body có thể rỗng.                                                 |
| `403 Forbidden`             | Phiên hợp lệ nhưng thiếu vai trò được yêu cầu, chẳng hạn `User` gọi endpoint kiểm duyệt. Body có thể rỗng.                                                                                |
| `404 Not Found`             | Ví dụ URL không khớp route hoặc nhóm endpoint chưa được đăng ký. Lỗi “không tìm thấy” do use case chủ động ném thường là `422`.                                                           |
| `413 Payload Too Large`     | Kích thước request vượt giới hạn cho phép (ví dụ ảnh hóa đơn quá giới hạn). Trả `ProblemDetails`.                                                                                         |
| `422`                       | FluentValidation trả `ValidationProblemDetails` có `detail` và `errors`. Vi phạm nghiệp vụ trả `ProblemDetails` có `detail`.                                                              |
| `429 Too Many Requests`     | Vượt giới hạn tần suất (`"auth"` theo IP trên xác thực/đổi mật khẩu hoặc theo người dùng với `"pumi-ai"` trên các route AI của Pumi, `"avatar-read"`/`"avatar-write"` trên ảnh đại diện). |
| `499 Client Closed Request` | Client hủy kết nối trước khi máy chủ xử lý xong (`OperationCanceledException` theo `HttpContext.RequestAborted`).                                                                         |
| `501 Not Implemented`       | Use case còn TODO trả Problem Details. Trong Development, trường `detail` cho biết hàm cần triển khai.                                                                                    |
| `502 Bad Gateway`           | Lời gọi dịch vụ ngoài (XePay hoặc Gemini) gặp lỗi mạng, HTTP lỗi hoặc quá thời gian chờ. Trả `ProblemDetails` có thông báo thử lại.                                                       |
| `503 Service Unavailable`   | Tính năng phụ thuộc cấu hình ngoài chưa sẵn sàng hoặc tạm lỗi (chưa cấu hình Brevo HTTPS gửi OTP, Google Client ID, Gemini OCR hoặc SePay OAuth 2.0).                                     |
| `500 Internal Server Error` | Bộ xử lý lỗi chung ghi JSON `{"error":"Internal server error"}`.                                                                                                                          |

Frontend đọc `detail` nếu có. Khi phản hồi rỗng hoặc không có `detail`, frontend dùng thông báo dự phòng theo HTTP status. Ví dụ validation `422` có thể có `errors: {"amountVnd":["…"]}`. Lỗi nghiệp vụ “Số dư sau giao dịch không hợp lệ” có thể chỉ có `detail` cùng các trường chuẩn của Problem Details. [Xử lý lỗi ở API](../../apps/building-blocks/Pumo.BuildingBlocks.Web/RequestOwner.cs) · [HTTP client](../../apps/web/src/app/data/api-client.ts)

### Retry và tránh ghi trùng

- Với thao tác có `requestId`, tạo UUID cho **lần thao tác logic** và giữ nguyên cả UUID lẫn payload nếu gửi lại. Đổi mã khi đổi nội dung hoặc khi người dùng muốn ghi một giao dịch mới. Một số thao tác như ghi giao dịch thủ công, phân bổ và tạo nháp kiểm tra lại nội dung đã xử lý và trả `422` nếu tái sử dụng mã với dữ liệu khác.
- Phạm vi kiểm tra tùy tài nguyên. Ledger tra theo chủ sổ và mã yêu cầu. Pumi tra theo chủ nháp và mã yêu cầu. Planning tra mã trong kỳ phân bổ hoặc mục tiêu tương ứng. Kết quả gửi lại có thể là trạng thái đọc được lúc retry, chẳng hạn bản tổng hợp ngân sách hiện tại.
- Pumi xác nhận theo ID bản nháp. Bản nháp đã xác nhận trả lại dữ liệu nháp hiện có với `transactionId`. Bản nháp đã hủy bị từ chối. XePay nhận diện biến động qua ID nhà cung cấp trên ví liên kết.
- Lệnh ghi và lượt tải lại của frontend là hai lần gọi độc lập. Nếu máy chủ đã ghi nhưng client mất kết nối trước khi nhận phản hồi, lần đọc lại có thể thấy dữ liệu đã đổi. Các endpoint ghi thiếu cơ chế chống trùng theo mã cần được kiểm tra trạng thái trước khi gửi lại.

## 2. Identity và Moderation

| Method và path                                 | Quyền        | Body hoặc query                                                              | Phản hồi                                                                                                                                                  |
| ---------------------------------------------- | ------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/identity/google/config`           | Công khai    | —                                                                            | `200 {clientId: string?}`. `null` nếu máy chủ chưa cấu hình `Identity:GoogleClientId`.                                                                    |
| `POST /api/v1/identity/registration/request`   | Công khai    | `email`, `name`, `password`                                                  | `204` khi gửi mã OTP qua Brevo HTTPS thành công, hoặc `503` khi chưa cấu hình / gửi lỗi.                                                                  |
| `POST /api/v1/identity/registration/confirm`   | Công khai    | `email`, `code`                                                              | `200 AccountSummary`                                                                                                                                      |
| `POST /api/v1/identity/password/reset/request` | Công khai    | `email`                                                                      | `204` (kể cả khi email không tồn tại để tránh lộ tài khoản), hoặc `503` khi chưa cấu hình / gửi lỗi.                                                      |
| `POST /api/v1/identity/password/reset/confirm` | Công khai    | `email`, `code`, `newPassword`                                               | `200 AccountSummary`                                                                                                                                      |
| `POST /api/v1/identity/login`                  | Công khai    | `email`, `password`, `moderator` tùy chọn, mặc định `false`                  | `200 {accessToken, expiresAt}`, `401`, `422` (đang bị khóa tạm 15 phút sau 5 lần sai), hoặc `429` (vượt rate limit).                                      |
| `POST /api/v1/identity/google`                 | Công khai    | `credential` (Google ID token)                                               | `200 {accessToken, expiresAt}`, `401` (token không hợp lệ / tài khoản bị khóa), `422` (email non-Gmail chưa liên kết), `429`, hoặc `503` (chưa cấu hình). |
| `POST /api/v1/identity/logout`                 | Phiên hợp lệ | `allDevices` tùy chọn, mặc định `false`. Gửi `{}` để thu hồi phiên hiện tại. | `204`                                                                                                                                                     |
| `GET /api/v1/identity/sessions`                | Phiên hợp lệ | —                                                                            | `200 ActiveSessionSummary[]` (liệt kê các phiên đang hoạt động kèm `deviceLabel`, `createdAt` và cờ `isCurrent`).                                         |
| `DELETE /api/v1/identity/sessions/{id}`        | Phiên hợp lệ | —                                                                            | `204` (đã thu hồi phiên thuộc người gọi) hoặc `404`.                                                                                                      |
| `DELETE /api/v1/identity/sessions`             | Phiên hợp lệ | Query `keepCurrent=true` tùy chọn                                            | `204` (thu hồi mọi thiết bị khác khi `keepCurrent=true`, hoặc thu hồi toàn bộ phiên trên mọi thiết bị).                                                   |
| `GET /api/v1/identity/profile`                 | Phiên hợp lệ | —                                                                            | `200 AccountSummary`                                                                                                                                      |
| `PUT /api/v1/identity/profile`                 | Phiên hợp lệ | `name` hợp lệ                                                                | `200 AccountSummary`                                                                                                                                      |
| `PUT /api/v1/identity/password`                | Phiên hợp lệ | `currentPassword`, `newPassword`                                             | `204` (hoặc `429` khi vượt rate limit `"auth"`). Đổi mật khẩu thu hồi mọi phiên, gồm phiên hiện tại; đăng nhập lại.                                       |
| `GET /api/v1/mod/accounts`                     | `Mod`        | Query `query` tùy chọn                                                       | `200 AccountSummary[]`                                                                                                                                    |
| `GET /api/v1/mod/history`                      | `Mod`        | —                                                                            | `200 ModerationEntry[]`                                                                                                                                   |
| `PUT /api/v1/mod/accounts/{id}/lock`           | `Mod`        | `locked`, `reason`                                                           | `200 AccountSummary`. Tài khoản đích phải là `User`.                                                                                                      |

| Kiểu phản hồi          | Trường JSON                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `AccountSummary`       | `id: UUID`, `email: string`, `name: string`, `role: "User" hoặc "Mod"`, `locked: boolean`, `google: boolean`, `hasPassword: boolean` |
| `ActiveSessionSummary` | `id: UUID`, `deviceLabel: string`, `createdAt: Timestamp`, `expiresAt: Timestamp`, `isCurrent: boolean`                              |
| `ModerationEntry`      | `modId: UUID`, `userId: UUID`, `locked: boolean`, `reason: string`, `createdAt: Timestamp`                                           |

OTP được gửi trực tiếp qua `IEmailSender` (`BrevoEmailSender` qua Brevo HTTPS API cổng 443) và **không** trả mã trong HTTP response. OTP là chuỗi sáu chữ số, có thể bắt đầu bằng số 0. Giữ dưới dạng chuỗi khi gửi xác nhận. Nó có hiệu lực 5 phút và giới hạn 3 yêu cầu mỗi email trong 15 phút. Các endpoint xác thực công khai (`/registration/*`, `/password/reset/*`, `/login`, `/google`) cùng `PUT /api/v1/identity/password` áp dụng Rate Limiting `"auth"` theo IP thật (`X-Forwarded-For`, mặc định 10 lượt/phút trên Production, trả `429 Too Many Requests`); nhập sai mật khẩu 5 lần liên tiếp sẽ kích hoạt khóa tạm tài khoản 15 phút (`Account.RecordFailedLogin`). Đăng nhập Google xác thực Google ID token bằng `Identity:GoogleClientId`, tự liên kết hoặc tạo tài khoản `User` cho email `@gmail.com`, `@googlemail.com` hoặc Google Workspace (`hd`); tài khoản chỉ đăng nhập Google có `hasPassword: false` cho đến khi đặt mật khẩu qua luồng quên mật khẩu OTP. Tùy chọn `moderator: true` chọn cổng đăng nhập điều hành. Login trả token và thời điểm hết hạn, sau đó frontend lấy riêng hồ sơ. Máy chủ dùng cookie `pumo-device` để nhận diện thiết bị trong các lần đăng nhập tiếp theo. [IdentityEndpoints.cs](../../apps/modules/Identity/Identity.API/IdentityEndpoints.cs) · [identity-api.ts](../../apps/web/src/app/adapters/http/identity-api.ts)

## 3. Ledger

Tất cả đường dẫn trong phần này yêu cầu vai trò `User`.

### Ví nguồn và ví mục đích

| Method và path                                    | Body                                                                 | Phản hồi               |
| ------------------------------------------------- | -------------------------------------------------------------------- | ---------------------- |
| `GET /api/v1/ledger/source-wallets`               | —                                                                    | `200 WalletSummary[]`  |
| `POST /api/v1/ledger/source-wallets`              | `name`, `openingBalanceVnd`, tùy chọn `sourceType`, `color`, `icon`  | `201 WalletSummary`    |
| `PUT /api/v1/ledger/source-wallets/{id}`          | Các trường muốn cập nhật trong `name`, `sourceType`, `color`, `icon` | `200 WalletSummary`    |
| `POST /api/v1/ledger/source-wallets/{id}/archive` | —                                                                    | `200 WalletSummary`    |
| `POST /api/v1/ledger/source-wallets/{id}/restore` | `{}` để giữ tên, hoặc `{name}` nếu muốn đổi khi khôi phục            | `200 WalletSummary`    |
| `POST /api/v1/ledger/source-wallets/{id}/unlink`  | `accountId` của XePay, `balanceVnd` đã xác nhận                      | `200 WalletSummary`    |
| `GET /api/v1/ledger/purpose-wallets`              | —                                                                    | `200 PurposeSummary[]` |
| `POST /api/v1/ledger/purpose-wallets`             | `name`, tùy chọn `color`, `icon`                                     | `201 PurposeSummary`   |
| `PUT /api/v1/ledger/purpose-wallets/{id}`         | Các trường muốn cập nhật trong `name`, `isActive`, `color`, `icon`   | `200 PurposeSummary`   |
| `PUT /api/v1/ledger/purpose-wallets/{id}/status`  | `isActive: boolean`                                                  | `200 PurposeSummary`   |

Ví nguồn thủ công phải có số dư không âm. `sourceType` nhận `cash`, `bank` hoặc `ewallet`. Tên ví nguồn được giữ cho đến khi ví bị xóa, kể cả trong thời gian lưu trữ. Ví mục đích có phạm vi kiểm tra tên riêng theo tài khoản. API dùng `archive` để quản lý vòng đời. Ví số dư 0 và chưa có lịch sử có thể được đánh dấu đã xóa ngay. Các ví đã lưu trữ thông thường có hạn khôi phục 30 ngày. Với ví liên kết, sau khi khôi phục API thử đồng bộ với XePay. Khi lần đồng bộ này gặp lỗi được xử lý, API vẫn có thể trả ví đang chờ đối soát và ghi cảnh báo đồng bộ.

### Giao dịch và chuyển nội bộ

| Method và path                                              | Body hoặc query                                                                                                | Phản hồi                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `GET /api/v1/ledger/transactions`                           | Query `limit` mặc định 50, giới hạn 1–200. `offset` mặc định 0, tối thiểu 0.                                   | `200 EntrySummary[]`, sắp giảm dần theo `occurredAt`, sau đó theo `id`. |
| `GET /api/v1/ledger/report`                                 | Query bắt buộc `startOn`, `endOnExclusive`                                                                     | `200 SpendingGroup[]`. Tổng nhóm thu/chi loại trừ chuyển nội bộ.        |
| `POST /api/v1/ledger/transactions`                          | `requestId`, `sourceWalletId`, `isExpense`, `amountVnd`, `occurredAt`, `purposeWalletId` và `note` có thể null | `200 EntrySummary`                                                      |
| `PUT /api/v1/ledger/transactions/{id}/classification`       | `purposeWalletId: UUID?`                                                                                       | `200 EntrySummary`. Phân loại biến động đồng bộ.                        |
| `PUT /api/v1/ledger/transactions/{id}`                      | `amountVnd`, `occurredAt`, `purposeWalletId`, `note`, tùy chọn `sourceWalletId` nếu đổi ví nguồn               | `200 EntrySummary`. Phạm vi sửa là giao dịch thủ công đủ điều kiện.     |
| `DELETE /api/v1/ledger/transactions/{id}`                   | —                                                                                                              | `204`. Xóa mềm giao dịch thủ công đủ điều kiện.                         |
| `POST /api/v1/ledger/internal-transfers/manual`             | `requestId`, `fromWalletId`, `toWalletId`, `amountVnd`, `occurredAt`, `note: string?`                          | `200 {transferId: UUID}`                                                |
| `POST /api/v1/ledger/internal-transfers/pair`               | `outgoingId`, `incomingId`                                                                                     | `200 {transferId: UUID}`                                                |
| `POST /api/v1/ledger/internal-transfers/manual-counterpart` | `linkedEntryId`, `manualWalletId`                                                                              | `200 {transferId: UUID}`                                                |

- Chi thủ công cần **đúng một** đích. Route Ledger nhận ví mục đích đang hoạt động qua `purposeWalletId`. Với chi cho mục tiêu, gọi `POST /api/v1/planning/goals/{id}/expenses`. Khoản thu đặt `purposeWalletId: null`. Chuyển nội bộ dùng nhóm endpoint riêng và tạo hoặc ghép hai vế cùng `transferId`.
- `amountVnd` của giao dịch thu/chi là số dương. Dấu thu/chi do `isExpense` điều khiển. Với biến động ngân hàng, `providerEventId` chỉ ra ID biến động ngoài. `isClassified: false` nghĩa là đang chờ phân loại.
- Khi xóa mềm giao dịch đang gắn kỳ định kỳ, hệ thống gỡ liên kết để kỳ có thể được xử lý lại. Báo cáo trên màn hình web ưu tiên tính từ giao dịch đã tải, và tự gọi bổ sung endpoint `/report` phía server theo khoảng ngày khi số lượng giao dịch đã tải chạm ngưỡng phân trang (5.000 dòng).

```json
{
  "requestId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "sourceWalletId": "c1a2b3c4-1111-2222-3333-444455556666",
  "purposeWalletId": "d4e5f6a7-7777-8888-9999-000011112222",
  "isExpense": true,
  "amountVnd": 50000,
  "occurredAt": "2026-11-21T10:30:00+07:00",
  "note": "Cà phê sáng"
}
```

| Kiểu phản hồi    | Trường JSON                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WalletSummary`  | `id: UUID`, `name: string`, `balanceVnd: VND`, `provider: string?`, `awaitingReconciliation: boolean`, `providerAccountId: string?`, `sourceType: string`, `color: string`, `icon: string`, `balanceConfirmedAt: Timestamp?`, `archivedAt: Timestamp?`, `deletedAt: Timestamp?`, `excludeBalanceUntil: Timestamp?` |
| `PurposeSummary` | `id: UUID`, `name: string`, `isActive: boolean`, `color: string`, `icon: string`                                                                                                                                                                                                                                   |
| `EntrySummary`   | `id: UUID`, `sourceWalletId: UUID`, `purposeWalletId: UUID?`, `amountVnd: VND`, `isExpense: boolean`, `occurredAt: Timestamp`, `note: string?`, `providerEventId: string?`, `isClassified: boolean`, `transferId: UUID?`, `goalId: UUID?`                                                                          |
| `SpendingGroup`  | `purposeWalletId: UUID?`, `goalId: UUID?`, `isExpense: boolean`, `totalVnd: VND`                                                                                                                                                                                                                                   |

[LedgerEndpoints.cs](../../apps/modules/Ledger/Ledger.API/LedgerEndpoints.cs) · [LedgerContracts.cs](../../apps/modules/Ledger/Ledger.Contracts/LedgerContracts.cs) · [ledger-api.ts](../../apps/web/src/app/adapters/http/ledger-api.ts)

## 4. Planning

Tất cả đường dẫn trong phần này yêu cầu vai trò `User`.

| Method và path                                              | Body                                                                         | Phản hồi                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /api/v1/planning/plan`                                 | —                                                                            | `200 {plan: BudgetPlan?}`                                             |
| `PUT /api/v1/planning/plan`                                 | `BudgetPlan` ở gốc body                                                      | `200 BudgetPlan`                                                      |
| `POST /api/v1/planning/periods/process`                     | —. Adapter gửi `{}`.                                                         | `200 {period: PeriodSummary?}`                                        |
| `GET /api/v1/planning/periods`                              | —                                                                            | `200 PeriodSummary[]`                                                 |
| `GET /api/v1/planning/period-bundles`                       | —                                                                            | `200 PeriodBundle[]`                                                  |
| `POST /api/v1/planning/periods`                             | `startOn`, `cycle: "weekly" hoặc "monthly"`                                  | `201 PeriodSummary`                                                   |
| `GET /api/v1/planning/periods/{id}`                         | —                                                                            | `200 BudgetSummary`                                                   |
| `GET /api/v1/planning/periods/{id}/allocations`             | —                                                                            | `200 AllocationSummary[]`                                             |
| `GET /api/v1/planning/periods/{id}/automatic-grants`        | —                                                                            | `200 AutomaticGrantSummary[]`                                         |
| `POST /api/v1/planning/periods/{id}/allocations`            | `requestId`, `fromPurposeId: UUID?`, `toPurposeId: UUID?`, `amountVnd` dương | `200 BudgetSummary`                                                   |
| `GET /api/v1/planning/goals`                                | —                                                                            | `200 GoalSummary[]`                                                   |
| `POST /api/v1/planning/goals`                               | `name`, `targetVnd`, tùy chọn `color`, `icon`                                | `201 GoalSummary`                                                     |
| `PUT /api/v1/planning/goals/{id}`                           | Các trường muốn cập nhật trong `name`, `targetVnd`, `color`, `icon`          | `200 GoalSummary`                                                     |
| `POST /api/v1/planning/goals/{id}/savings`                  | `requestId`, `amountVnd` dương để nạp hoặc âm để rút                         | `200 GoalSummary`                                                     |
| `POST /api/v1/planning/goals/{id}/expenses`                 | `requestId`, `sourceWalletId`, `amountVnd`, `occurredAt`, `note: string?`    | `200 GoalExpenseSummary`                                              |
| `POST /api/v1/planning/goals/{id}/close`                    | `completed: boolean`. `true` là hoàn thành, `false` là hủy.                  | `200 GoalSummary`                                                     |
| `PUT /api/v1/planning/goals/{id}/linked-expenses/{entryId}` | —                                                                            | `200 GoalExpenseSummary`. Gắn biến động ngân hàng đã có với mục tiêu. |
| `PUT /api/v1/planning/goals/{id}/expenses/{entryId}`        | `amountVnd`, tùy chọn `sourceWalletId`, `occurredAt`, `note`                 | `200 GoalExpenseSummary`                                              |
| `DELETE /api/v1/planning/goals/{id}/expenses/{entryId}`     | —                                                                            | `204`                                                                 |

**Phân bổ** dùng `fromPurposeId: null` và `toPurposeId: UUID` để cấp thêm, chiều ngược lại để thu hồi, hoặc hai UUID khác nhau để chuyển giữa hai ví mục đích. `amountVnd` trong request luôn dương. Khi đọc lịch sử, mỗi dòng có số tiền mang dấu theo chiều thêm hoặc lấy khỏi ví mục đích.

**Kỳ ngân sách** dùng khoảng `[startOn, endOnExclusive)`, không chồng lấn. Kỳ tự động có thể kết thúc sớm tại mốc chuyển kế hoạch hoặc đầu kỳ thủ công. Lưu ý hai bộ giá trị khác nhau. `BudgetPlan.cadence` dùng `week/month`, còn body tạo kỳ thủ công dùng `weekly/monthly`.

**Chi mục tiêu** ghi toàn bộ khoản chi vào ví nguồn. `fromSavedVnd` là phần trừ vào số đã dành và `topupVnd` là phần chi vượt số đã dành. Khi sửa giảm số tiền giao dịch, hệ thống giảm `topupVnd` trước rồi hoàn phần giảm còn lại vào số đã dành.

| Kiểu                    | Trường JSON                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BudgetPlan`            | `effectiveFrom: Date`, `cadence: "week" hoặc "month"`, `items: BudgetPlanRule[]`                                                                                  |
| `BudgetPlanRule`        | `targetId: UUID`, `targetType: "purpose" hoặc "goal"`, `amount: VND`, `priority: number`, `auto: boolean`                                                         |
| `PeriodSummary`         | `id: UUID`, `startOn: Date`, `endOnExclusive: Date`                                                                                                               |
| `BudgetSummary`         | `periodId: UUID`, `startOn: Date`, `endOnExclusive: Date`, `confirmedBalanceVnd: VND`, `availableVnd: VND`, `shortfallVnd: VND`, `lines: BudgetLine[]`            |
| `BudgetLine`            | `purposeId: UUID`, `allocatedVnd: VND`, `spentVnd: VND`, `remainingVnd: VND`                                                                                      |
| `PeriodBundle`          | `periodId: UUID`, `allocations: AllocationSummary[]`, `automaticGrants: AutomaticGrantSummary[]`                                                                  |
| `AllocationSummary`     | `requestId: UUID`, `purposeId: UUID`, `amountVnd: VND`, `createdAt: Timestamp`                                                                                    |
| `AutomaticGrantSummary` | `id: UUID`, `targetId: UUID`, `targetType: string`, `plannedVnd: VND`, `grantedVnd: VND`, `createdAt: Timestamp`                                                  |
| `GoalSummary`           | `id: UUID`, `name: string`, `targetVnd: VND`, `savedVnd: VND`, `spentVnd: VND`, `status: "active", "completed" hoặc "cancelled"`, `color: string`, `icon: string` |
| `GoalExpenseSummary`    | `transactionId: UUID`, `goalId: UUID`, `fromSavedVnd: VND`, `topupVnd: VND`                                                                                       |

[PlanningEndpoints.cs](../../apps/modules/Planning/Planning.API/PlanningEndpoints.cs) · [PlanningContracts.cs](../../apps/modules/Planning/Planning.Contracts/PlanningContracts.cs) · [planning-api.ts](../../apps/web/src/app/adapters/http/planning-api.ts)

## 5. XePay & SePay OAuth 2.0

Các route dưới đây thuộc **Pumo.Api**, thường ở cổng 3001. Web dùng các route quản lý để giao tiếp với Pumo. AppHost của scaffold chưa cấp khóa webhook hoặc chạy simulator. Ở prototype, dịch vụ mô phỏng **Pumo.XePay** chạy riêng, thường ở cổng 3002, và gọi webhook ngược lại. Webhook XePay được đăng ký trong Development khi có `ConnectionStrings__Pumo` và `XePay__WebhookKey`. Các route quản lý còn cần `Identity__SigningKey`.

### 5.1. XePay (giả lập Development)

| Method và path                             | Quyền        | Body                                                                                                                                           | Phản hồi                                                                                                                         |
| ------------------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/xepay/accounts`               | `User`       | —                                                                                                                                              | `200 LinkedAccount[]`. Danh sách tài khoản có thể liên kết và chưa được liên kết.                                                |
| `POST /api/v1/xepay/accounts`              | `User`       | `institution`, `name`, `openingBalanceVnd`                                                                                                     | `200 LinkedAccount`. Tạo tài khoản giả lập.                                                                                      |
| `POST /api/v1/xepay/links`                 | `User`       | `accountId: string`, tùy chọn `existingWalletId: UUID?`, `name: string?`, `expectedManualBalanceVnd: VND?`, `expectedProviderBalanceVnd: VND?` | `200 WalletSummary`. Liên kết ví mới hoặc ví thủ công có sẵn.                                                                    |
| `POST /api/v1/xepay/links/{walletId}/sync` | `User`       | —                                                                                                                                              | `200 WalletSummary` hoặc `502` khi gặp lỗi kết nối được xử lý.                                                                   |
| `POST /api/v1/xepay/webhook`               | Chữ ký XePay | `BankMovement`                                                                                                                                 | `204` khi đã xử lý hoặc bỏ qua biến động hợp lệ. `401` khi chữ ký sai. `400` khi JSON không hợp lệ hoặc giá trị giải mã là null. |

| Kiểu            | Trường JSON                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `LinkedAccount` | `id: string`, `name: string`, `balanceVnd: VND`, `asOf: Timestamp`                                                                          |
| `BankMovement`  | `id: string`, `accountId: string`, `amountVnd: VND`, `isExpense: boolean`, `balanceAfterVnd: VND`, `occurredAt: Timestamp`, `note: string?` |

Khi liên kết ví thủ công có sẵn, gửi `existingWalletId` và `expectedManualBalanceVnd` để xác nhận số dư hiện tại của ví. Khi có `expectedProviderBalanceVnd`, API so nó với số dư XePay vừa đọc. Nếu một số dư đã thay đổi, frontend cần lấy lại dữ liệu và cho người dùng xác nhận lại.

XePay ký nội dung JSON UTF-8 bằng HMAC-SHA256, chuyển sang chuỗi hex viết hoa dài 64 ký tự và gửi đúng một header `X-XePay-Signature`. `204` bao gồm cả biến động đã nhập, biến động trước hoặc đúng mốc liên kết và trường hợp không tìm được ví liên kết đang hoạt động. Lần đồng bộ chủ động đọc biến động và ảnh chụp số dư rồi đối soát. Biến động mới có thể vẫn chờ người dùng phân loại. [XePay endpoints phía Pumo](../../apps/modules/Ledger/Ledger.API/LedgerEndpoints.cs) · [WebhookDispatcher.cs](https://github.com/KimHuu2486/Pumo/blob/0218245a9576b8e763c5f3cfd7d52437c44b970d/apps/xepay/WebhookDispatcher.cs)

### 5.2. SePay OAuth 2.0 (ngân hàng thật đa người dùng)

Mỗi người dùng Pumo tự đăng nhập tài khoản SePay cá nhân của mình qua cửa sổ popup OAuth 2.0 (`apps/web/public/sepay-callback.html` và `sepay-callback.js`, tách script riêng tuân thủ CSP `script-src 'self'` và bàn giao về tab chính qua `BroadcastChannel` + `localStorage`). Token `access_token` và `refresh_token` được mã hóa AES-256-GCM và lưu cô lập theo `(UserId, Provider)` tại bảng `ledger.bank_connections`. Khi server cấu hình `SePay:ClientId` và `SePay:ClientSecret`, hệ thống tự đăng ký hoặc khôi phục webhook trên SePay (hỗ trợ cả chế độ toàn bộ và fallback theo từng `bank_account_id`); khi chưa cấu hình, các route khởi tạo/đọc trả `503`.

| Method và path                             | Quyền                   | Body / Query                                                                                                                                             | Phản hồi                                                                                                                                                                                               |
| ------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/sepay/status`                 | `User`                  | —                                                                                                                                                        | `200 SePayConnectionStatus` (`oAuthEnabled`, `xePayEnabled`, `connected`, `connectedAt`, `webhookRegistered`).                                                                                         |
| `POST /api/v1/sepay/oauth/start`           | `User`                  | `redirectUri: string` (`http`/`https`)                                                                                                                   | `200 {authorizeUrl, state}` (`state` ký HMAC-SHA256 gắn `userId` + `redirectUri`, hiệu lực 10 phút), hoặc `503` nếu chưa cấu hình SePay OAuth.                                                         |
| `POST /api/v1/sepay/oauth/complete`        | `User`                  | `code: string`, `state: string`, `redirectUri: string`                                                                                                   | `200 SePayConnectionStatus`, `422` nếu `state` sai/hết hạn/khác user, `502` nếu SePay lỗi, `503` nếu chưa cấu hình.                                                                                    |
| `GET /api/v1/sepay/oauth/mobile-callback`  | Công khai               | Query `code`, `state`, `error`, `error_description`                                                                                                      | `200 text/html` (`Referrer-Policy: no-referrer`, `Cache-Control: no-store`) chuyển hướng về deep link `vn.pumo.finance://oauth/sepay` trên ứng dụng di động Capacitor.                                 |
| `DELETE /api/v1/sepay/connection`          | `User`                  | —                                                                                                                                                        | `204`. Ngắt kết nối OAuth SePay của người dùng hiện tại.                                                                                                                                               |
| `GET /api/v1/sepay/accounts`               | `User`                  | —                                                                                                                                                        | `200 LinkedAccount[]` (`id`, `name`, `balanceVnd: 0`, `asOf`, `hasAuthoritativeBalance: false`). API SePay không cung cấp số dư tài khoản ngân hàng thực nên trường `accumulated` bị bỏ qua hoàn toàn. |
| `POST /api/v1/sepay/links`                 | `User`                  | `accountId: string`, tùy chọn `existingWalletId: UUID?`, `name: string?`, `expectedManualBalanceVnd: VND?`, `initialBalanceVnd: VND?`                    | `200 WalletSummary` với `provider = "sepay"`. Khi tạo ví liên kết mới bắt buộc truyền `initialBalanceVnd >= 0`; khi nâng cấp ví thủ công có thể truyền hoặc kế thừa số dư hiện tại.                    |
| `POST /api/v1/sepay/links/{walletId}/sync` | `User`                  | —                                                                                                                                                        | `200 WalletSummary` hoặc `502` khi SePay không phản hồi.                                                                                                                                               |
| `POST /api/v1/sepay/webhook/{userId}`      | `Authorization: Apikey` | Payload JSON giao dịch SePay (`id`, `accountNumber`, `subAccount`, `transferType`, `transferAmount`, `transactionDate`, `content`; bỏ qua `accumulated`) | `200 {"success":true}` (cô lập đúng ví của `{userId}`, khớp cả số tài khoản chính lẫn tài khoản ảo `subAccount`), `401` nếu thiếu/sai API key riêng, `400` nếu JSON không hợp lệ.                      |

[SePay endpoints phía Pumo](../../apps/modules/Ledger/Ledger.API/LedgerEndpoints.cs) · [SePayOAuthClient.cs](../../apps/modules/Ledger/Ledger.Infrastructure/SePayOAuthClient.cs) · [sepay-callback.html](../../apps/web/public/sepay-callback.html)

## 6. Recurring

Tất cả đường dẫn trong phần này yêu cầu vai trò `User`.

| Method và path                                               | Body                                                          | Phản hồi                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /api/v1/recurring/schedules`                            | —                                                             | `200 ScheduleSummary[]`                                                        |
| `POST /api/v1/recurring/schedules`                           | `ScheduleInput`                                               | `201 {id: UUID}`                                                               |
| `PUT /api/v1/recurring/schedules/{id}`                       | `ScheduleInput`                                               | `204`                                                                          |
| `PUT /api/v1/recurring/schedules/{id}/status`                | `status: "active", "paused" hoặc "deleted"`                   | `204`. Xóa lịch là đổi sang trạng thái cuối `deleted`.                         |
| `POST /api/v1/recurring/occurrences/generate`                | —                                                             | `204`                                                                          |
| `GET /api/v1/recurring/occurrences`                          | —                                                             | `200 OccurrenceSummary[]`                                                      |
| `POST /api/v1/recurring/occurrences/{id}/skip`               | —                                                             | `204`                                                                          |
| `PUT /api/v1/recurring/occurrences/{id}/confirmation`        | `transactionId`, tùy chọn `assignGoalId: UUID?`               | `200 OccurrenceSummary`. Dùng giao dịch đã có.                                 |
| `DELETE /api/v1/recurring/occurrences/{id}/confirmation`     | —                                                             | `204`. Gỡ xác nhận, giao dịch vẫn ở Ledger.                                    |
| `POST /api/v1/recurring/occurrences/{id}/record-and-confirm` | `requestId` cùng các trường trong `TransactionInput` bên dưới | `200 OccurrenceSummary`. Ghi giao dịch mới và xác nhận trong cùng transaction. |

| Kiểu                | Trường JSON                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ScheduleInput`     | `name: string`, `expectedAmountVnd: VND`, `isExpense: boolean`, `frequency: "daily", "weekly", "monthly" hoặc "yearly"`, `firstDueOn: Date`, `interval: number` mặc định 1, các trường tùy chọn `expectedSourceId: UUID?`, `suggestedPurposeId: UUID?`, `requiredGoalId: UUID?` |
| `ScheduleSummary`   | Các trường của `ScheduleInput`, thêm `id: UUID`, `nextDueOn: Date`, `status: string`                                                                                                                                                                                            |
| `OccurrenceSummary` | `id: UUID`, `scheduleId: UUID`, `dueOn: Date`, `isExpense: boolean`, `expectedAmountVnd: VND`, `suggestedPurposeId: UUID?`, `requiredGoalId: UUID?`, `transactionId: UUID?`, `isSkipped: boolean`, `expectedSourceId: UUID?`, `name: string`                                    |
| `TransactionInput`  | `sourceWalletId: UUID`, `purposeWalletId: UUID?`, `goalId: UUID?`, `isExpense: boolean`, `amountVnd: VND`, `occurredAt: Timestamp`, `note: string?`                                                                                                                             |

Lịch chi có thể để trống đích gợi ý hoặc chọn một trong hai đích. Giao dịch chi được ghi khi xác nhận kỳ vẫn phải thỏa quy tắc chọn đúng một đích của Ledger. Giao dịch dùng để xác nhận phải phù hợp với chiều thu/chi và mục tiêu bắt buộc của kỳ, nếu có. Mỗi giao dịch chỉ xác nhận tối đa một kỳ. Giao diện suy ra trạng thái từ `isSkipped` và `transactionId`. [RecurringEndpoints.cs](../../apps/modules/Recurring/Recurring.API/RecurringEndpoints.cs) · [RecurringContracts.cs](../../apps/modules/Recurring/Recurring.Contracts/RecurringContracts.cs) · [recurring-api.ts](../../apps/web/src/app/adapters/http/recurring-api.ts)

## 7. Notifications

Email thông báo gửi qua Brevo HTTPS API (`Notifications__Email__ApiKey`, `Notifications__Email__From`). Worker gửi thư của scaffold đang tắt cho đến khi triển khai processor. Xem [luồng gửi email](architecture-guide.md).

Nhóm API chính yêu cầu phiên hợp lệ. Nhóm tương thích cũ thuộc Recurring yêu cầu vai trò `User`.

| Method và path                                 | Body hoặc query                                                                              | Phản hồi                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `GET /api/v1/notifications`                    | Query `limit` mặc định 100, giới hạn 1–200. `offset` mặc định 0, tối thiểu 0.                | `200 NotificationSummary[]`                                         |
| `PUT /api/v1/notifications/read`               | `{notificationId: UUID?}`. UUID để đánh dấu một thông báo đã đọc. `null` để đánh dấu tất cả. | `204`                                                               |
| `GET /api/v1/notifications/preferences`        | —                                                                                            | `200 NotificationPreference[]`                                      |
| `PUT /api/v1/notifications/preferences/{kind}` | `{emailEnabled: boolean}`                                                                    | `204`                                                               |
| `GET /api/v1/notifications/email-deliveries`   | —                                                                                            | `200 EmailDeliverySummary[]`, tối đa 200 bản ghi.                   |
| `GET /api/v1/recurring/notifications`          | —                                                                                            | `200 LegacyOccurrenceNotice[]`. Route tương thích, ẩn khỏi OpenAPI. |
| `PUT /api/v1/recurring/notifications/read`     | `{notificationId: UUID?}`                                                                    | `204`. Chỉ tác động thông báo kỳ định kỳ.                           |

| Kiểu                     | Trường JSON                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NotificationSummary`    | `id: UUID`, `kind: string`, `title: string`, `message: string`, `targetType: string`, `targetId: UUID?`, `conditionActive: boolean`, `createdAt: Timestamp`, `readAt: Timestamp?`                 |
| `NotificationPreference` | `kind: string`, `emailEnabled: boolean`                                                                                                                                                           |
| `EmailDeliverySummary`   | `id: UUID`, `notificationId: UUID`, `status: "pending", "sending", "sent", "failed" hoặc "cancelled"`, `attempts: number`, `nextAttemptAt: Timestamp`, `sentAt: Timestamp?`, `lastError: string?` |
| `LegacyOccurrenceNotice` | `id: UUID`, `occurrenceId: UUID?`, `kind: string`, `createdAt: Timestamp`, `readAt: Timestamp?`                                                                                                   |

Các giá trị `kind` hiện có gồm `upcoming`, `due`, `overdue`, `budget-near`, `budget-exceeded`, `allocation-shortfall`, `funds-shortfall`, `sync-error`, `unclassified`, `password-changed`, `new-device`. `kind` là loại nghiệp vụ. `targetType` chỉ loại đối tượng đích. Adapter web dùng `targetType` để gom thành nhóm hiển thị như `due`, `security` hoặc `budget`.

`readAt: null` nghĩa là chưa đọc. `conditionActive: false` nghĩa là điều kiện tạo thông báo đã được giải quyết. Đây là hai trạng thái độc lập. Email mặc định tắt theo loại. Mỗi thông báo có tối đa một bản ghi gửi email và `attempts` tăng trên cùng bản ghi khi thử gửi lại. [NotificationsEndpoints.cs](../../apps/modules/Notifications/Notifications.API/NotificationsEndpoints.cs) · [NotificationContracts.cs](../../apps/modules/Notifications/Notifications.Contracts/NotificationContracts.cs) · [notifications-api.ts](../../apps/web/src/app/adapters/http/notifications-api.ts)

## 8. Pumi

Tất cả đường dẫn trong phần này yêu cầu vai trò `User`.

| Method và path                              | Body                                                                                                                                                    | Phản hồi                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/v1/pumi/drafts/text`             | `requestId: UUID`, `text: string`                                                                                                                       | `200 DraftSummary`, `429` (vượt rate limit `"pumi-ai"`), hoặc `502` nếu Gemini lỗi mạng/HTTP/timeout.                    |
| `POST /api/v1/pumi/drafts/receipt`          | `requestId: UUID`, `mimeType: "image/jpeg" \| "image/png"`, `image` (base64, ≤ 5 MB)                                                                    | `200 DraftSummary`, `400`/`413` (ảnh sai định dạng/vượt dung lượng), `429`, `502` (Gemini lỗi), hoặc `503` (chưa bật).   |
| `POST /api/v1/pumi/assistant/query`         | `requestId: UUID`, `text: string`                                                                                                                       | `200 PumiAssistantResponse` (`kind`: `"draft"`, `"clarify"`, `"answer"`, `"compare"` hoặc `"suggestion"`), `429`, `502`. |
| `POST /api/v1/pumi/assistant/compare`       | `requestId: UUID`, `firstFrom: Date`, `firstTo: Date`, `secondFrom: Date`, `secondTo: Date`, tùy chọn `sourceWalletId: UUID?`, `purposeWalletId: UUID?` | `200 PumiAssistantResponse` (`kind = "compare"`), `422` (khoảng ngày không hợp lệ), `429`, `502`.                        |
| `GET /api/v1/pumi/drafts/{id}`              | —                                                                                                                                                       | `200 DraftSummary`                                                                                                       |
| `GET /api/v1/pumi/usage/today`              | —                                                                                                                                                       | `200 number`. Body là một số nguyên JSON, ví dụ `3`.                                                                     |
| `PUT /api/v1/pumi/drafts/{id}/confirmation` | `TransactionInput` như mục Recurring                                                                                                                    | `200 DraftSummary`, có `transactionId` sau khi ghi sổ.                                                                   |
| `POST /api/v1/pumi/drafts/{id}/cancel`      | —                                                                                                                                                       | `204`                                                                                                                    |

`DraftSummary` gồm `id: UUID`, `amountVnd: VND?`, `isExpense: boolean?`, `cancelled: boolean`, `transactionId: UUID?`, `receiptDate: Date?`, `merchant: string?`, `expiresAt: Timestamp?`, cùng các trường gợi ý cho luồng trợ lý (`note: string?`, `occurredDate: Date?`, `sourceWalletId: UUID?`, `purposeWalletId: UUID?`, `goalId: UUID?`, `missingFields: string[]?`, `candidateSourceWallets`, `candidatePurposeWallets`, `candidateGoals`). `PumiAssistantResponse` bọc `{kind, message, usageToday, draft?, clarify?, answer?, compare?, suggestion?}` với số liệu số dư/thu chi/so sánh/trần gợi ý do backend tính trực tiếp. Khi người dùng xác nhận nháp, giao diện gửi các trường giao dịch đã được kiểm tra và bổ sung.

Các route AI của Pumi áp dụng Rate Limiting `"pumi-ai"` (mặc định 12 lượt/phút trên mỗi tài khoản người dùng ở Production). Tạo nháp văn bản/hóa đơn cần có ví nguồn thủ công và chấp nhận văn bản tối đa 500 ký tự sau khi trim, hoặc ảnh hóa đơn PNG/JPEG tối đa 5 MB khi bật `Pumi:GeminiKey` + `Pumi:GeminiModel`. Nháp từ ảnh hóa đơn có hạn xác nhận 24 giờ (`expiresAt`) và ảnh gốc không lưu lâu dài trên server. Quota dùng chung là 15 lượt/ngày nghiệp vụ UTC+7 trên mỗi người dùng (tính gộp bản nháp và lượt hỏi đáp/so sánh hợp lệ tại `pumi.interactions`). Nháp đã hủy vẫn tính lượt. Cùng `requestId` và cùng nội dung (văn bản hoặc hash SHA-256 ảnh) trả kết quả đã có; tái sử dụng `requestId` khác nội dung trả `422`.

```json
{
  "requestId": "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  "text": "Chi ăn trưa cơm tấm 45k"
}
```

[PumiEndpoints.cs](../../apps/modules/Pumi/Pumi.API/PumiEndpoints.cs) · [PumiContracts.cs](../../apps/modules/Pumi/Pumi.Contracts/PumiContracts.cs) · [pumi-api.ts](../../apps/web/src/app/adapters/http/pumi-api.ts)

## 9. Frontend lắp ráp và làm mới dữ liệu ra sao

1. **Khôi phục phiên.** HTTP gateway đọc token, gọi `GET /api/v1/identity/profile`, sau đó chọn luồng theo vai trò. Khi nạp phiên gặp `401`, gateway xóa token đã lưu. Luồng `Mod` tải danh bạ và lịch sử kiểm duyệt.
2. **Nạp sổ người dùng.** `workspace-assembler.ts` khởi động song song các truy vấn ví nguồn, ví mục đích, giao dịch, mục tiêu, kỳ ngân sách, `period-bundles`, kế hoạch, lịch định kỳ, kỳ phát sinh và thông báo. Mỗi trang giao dịch tải 200 dòng qua `limit` và `offset`, tối đa 25 trang. Web dùng dữ liệu đã tải cho lịch sử và báo cáo trên giao diện. Nhóm thông báo dùng 200 dòng đầu.
3. **Đổi DTO sang mô hình UI.** Ví dụ `dueOn` thành `dueDate`, `monthly` thành `month`, và `readAt` thành cờ `read`. Tên ở các bảng trên mới là tên cần dùng khi gọi HTTP. `LedgerState` của web còn chứa ngân sách, mục tiêu, định kỳ và thông báo.
4. **Làm mới sau khi ghi.** Lệnh tài chính và định kỳ đi qua `WorkspaceProvider` và HTTP gateway. Gateway gọi endpoint ghi tương ứng rồi lắp lại sổ sau khi thành công. Mỗi lời gọi đọc là một HTTP request riêng, nên bản lắp ráp có thể quan sát cập nhật từ thao tác khác giữa các lượt đọc.
5. **Pumi, đồng bộ trực tiếp và thông báo.** Trang Pumi gọi adapter trực tiếp rồi tải lại workspace sau khi chốt nháp. Ở chế độ API cho phiên `User`, `WorkspaceProvider` kiểm tra sức khỏe đăng ký webhook SePay khi khởi động, kiểm tra nhẹ đầu sổ cái mỗi 8 giây (`pollLiveLedger`) để tự nạp lại khi có biến động ngân hàng mới mà không cần tải lại trang, đồng thời lấy thông báo mỗi 15 giây và ngay khi người dùng quay lại tab (`focus` / `visibilitychange`). Poll tự tạm dừng khi tab bị ẩn hoặc đang có lượt đọc dở dang.

[HTTP workspace gateway](../../apps/web/src/app/adapters/http/http-workspace-gateway.ts) · [Workspace assembler](../../apps/web/src/app/adapters/http/workspace-assembler.ts) · [WorkspaceProvider](../../apps/web/src/app/WorkspaceProvider.tsx)
