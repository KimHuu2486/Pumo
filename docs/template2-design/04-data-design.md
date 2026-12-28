# Thiết kế dữ liệu

## Sơ đồ dữ liệu

Pumo lưu dữ liệu trong PostgreSQL 18, cơ sở dữ liệu `pumo`. Mỗi module của API sở hữu một schema riêng và quản lý bảng của mình bằng migration EF Core, nên cơ sở dữ liệu gồm 6 schema với 23 bảng. Sơ đồ dưới đây được lập từ các migration EF Core của nhóm và thể hiện mọi bảng, cột, khóa chính, khóa ngoại cùng các tham chiếu giữa module.

![Sơ đồ dữ liệu tổng thể của Pumo](assets/vn-45-data-erd.png)

Cách đọc sơ đồ:

- Mỗi khung nét đứt là một schema, ứng với một module nghiệp vụ. Trong mỗi bảng, cột đầu ghi khóa (`PK` là khóa chính, `FK` là khóa ngoại), dấu `?` sau tên cột cho biết cột cho phép Null.
- Đường nối có ký hiệu chân chim là khóa ngoại thật trong cơ sở dữ liệu (10 khóa ngoại), luôn nằm trong cùng một schema: vạch đôi ở bảng cha (một), chân chim ở bảng con (nhiều), vòng tròn khi khóa ngoại cho phép Null.
- Cột ghi `⇢ schema.bảng` là tham chiếu logic sang bảng của module khác. Các module không tạo khóa ngoại sang schema của nhau để mỗi module chỉ đọc ghi bảng của mình; tầng ứng dụng kiểm tra tính hợp lệ của tham chiếu trong cùng một giao dịch PostgreSQL dùng chung kết nối.
- Mọi cột `UserId` đều tham chiếu logic tới `identity.accounts.Id` (tài khoản sở hữu dữ liệu); sơ đồ không vẽ các đường này để giữ hình dễ đọc.

Danh sách bảng theo schema:

| Schema          | Bảng                       | Dữ liệu lưu trữ                                                                                                   |
| --------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `identity`      | `accounts`                 | Lưu tài khoản người dùng (`User`) và kiểm duyệt viên (`Mod`) của Pumo.                                            |
| `identity`      | `sessions`                 | Lưu phiên đăng nhập kèm nhãn thiết bị và thời điểm tạo để liệt kê, thu hồi từng thiết bị hoặc toàn bộ phiên.      |
| `identity`      | `known_devices`            | Ghi nhận trình duyệt đã từng đăng nhập để cảnh báo thiết bị mới và đếm riêng số lần nhập sai mật khẩu.            |
| `identity`      | `otp_challenges`           | Lưu mã OTP xác minh khi đăng ký tài khoản hoặc đặt lại mật khẩu.                                                  |
| `identity`      | `mod_actions`              | Nhật ký bất biến các lần kiểm duyệt viên khóa hoặc mở khóa tài khoản người dùng.                                  |
| `ledger`        | `source_wallets`           | Lưu ví nguồn, nơi giữ tiền thật: ví thủ công hoặc tài khoản ngân hàng, ví điện tử đã liên kết.                    |
| `ledger`        | `purpose_wallets`          | Lưu ví mục đích, dùng phân loại khoản chi và nhận hạn mức ngân sách; không giữ tiền thật.                         |
| `ledger`        | `transactions`             | Sổ cái giao dịch: mỗi dòng là một khoản thu, một khoản chi hoặc một vế của chuyển khoản nội bộ trên một ví nguồn. |
| `ledger`        | `bank_connections`         | Lưu kết nối OAuth 2.0 của từng người dùng với cổng ngân hàng SePay Open Banking.                                  |
| `planning`      | `budget_plan_versions`     | Lưu các phiên bản kế hoạch phân bổ ngân sách định kỳ, mỗi phiên bản có một ngày hiệu lực.                         |
| `planning`      | `budget_periods`           | Lưu các kỳ ngân sách không chồng lấn của người dùng.                                                              |
| `planning`      | `allocation_entries`       | Ghi từng lần cấp hoặc thu hồi hạn mức cho ví mục đích trong một kỳ ngân sách.                                     |
| `planning`      | `automatic_grants`         | Nhật ký các lần hệ thống tự cấp hạn mức hoặc tiền tiết kiệm đầu kỳ theo kế hoạch.                                 |
| `planning`      | `goals`                    | Lưu mục tiêu tiết kiệm cùng số tiền đang dành và số tiền đã chi.                                                  |
| `planning`      | `goal_movements`           | Ghi từng lần nạp thêm hoặc rút bớt tiền đang dành của mục tiêu.                                                   |
| `planning`      | `goal_expenses`            | Tách mỗi khoản chi gắn mục tiêu thành phần trừ vào tiền đã dành và phần chi vượt.                                 |
| `recurring`     | `schedules`                | Lưu lịch thu hoặc chi lặp lại của người dùng.                                                                     |
| `recurring`     | `occurrences`              | Lưu từng kỳ đến hạn sinh ra từ lịch, chờ xác nhận bằng giao dịch hoặc bỏ qua.                                     |
| `notifications` | `notifications`            | Lưu thông báo trong ứng dụng đã khử trùng lặp.                                                                    |
| `notifications` | `email_deliveries`         | Theo dõi việc gửi email ra ngoài cho một thông báo.                                                               |
| `notifications` | `notification_preferences` | Lưu lựa chọn bật, tắt email theo từng loại thông báo.                                                             |
| `pumi`          | `drafts`                   | Lưu bản nháp giao dịch Pumi nhận diện từ văn bản hoặc ảnh hóa đơn, chờ người dùng xác nhận.                       |
| `pumi`          | `interactions`             | Lưu lịch sử tương tác trợ lý Pumi không tạo bản nháp (hỏi đáp số dư, thu chi, so sánh kỳ, gợi ý ngân sách).       |
| `pumi`          | `preferences`              | Lưu tùy chọn cách trả lời của Pumi cho từng tài khoản.                                                            |

## Đặc tả dữ liệu

Quy ước chung cho mọi bảng:

- Tên bảng và schema viết `snake_case`; tên cột giữ nguyên tên thuộc tính trong mã nguồn (`PascalCase`).
- Khóa chính dùng kiểu `uuid`. Bảng không có khóa riêng dùng khóa chính ghép, ví dụ `budget_plan_versions` (`UserId`, `EffectiveFrom`).
- Số tiền lưu kiểu `bigint` theo đơn vị đồng (VND), không có phần thập phân; tên cột kết thúc bằng `Vnd`.
- Thời điểm lưu kiểu `timestamptz` (`timestamp with time zone`) theo giờ UTC; ngày nghiệp vụ lưu kiểu `date`.
- Giá trị liệt kê (vai trò, trạng thái, tần suất…) lưu kiểu chuỗi; tập mã hợp lệ ghi trong cột _Ràng buộc và giá trị_ và do tầng ứng dụng kiểm tra. Giá trị mặc định cũng do ứng dụng gán khi tạo bản ghi, trừ `recurring.schedules.Status` có giá trị mặc định ở CSDL.
- Cột `RequestId` là khóa idempotency: cùng một yêu cầu gửi lại nhiều lần chỉ tạo một bản ghi nhờ ràng buộc Unique.
- Ràng buộc ghi _kiểm tra ở tầng nghiệp vụ_ hoặc _kiểm tra ở tầng ứng dụng_ do domain hoặc bộ kiểm tra đầu vào bảo đảm. Not Null, Unique, CHECK, khóa chính và khóa ngoại do cơ sở dữ liệu bảo đảm.

### Phân hệ identity (Epic 1 — Tài khoản, Bảo mật & Kiểm duyệt)

#### Bảng accounts

`identity.accounts` — Lưu tài khoản người dùng (`User`) và kiểm duyệt viên (`Mod`) của Pumo.

| STT | Tên thuộc tính        | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị        | Diễn giải                                                                                         |
| --- | --------------------- | ------------- | ---- | --------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | `Id`                  | `uuid`        | PK   | Not Null                    | Mã định danh tài khoản.                                                                           |
| 2   | `Email`               | `text`        |      | Not Null; Unique            | Email đăng nhập; mỗi email chỉ thuộc một tài khoản.                                               |
| 3   | `Name`                | `text`        |      | Not Null                    | Họ tên hiển thị.                                                                                  |
| 4   | `GoogleSubject`       | `text`        |      | Nullable; Unique            | Mã định danh tài khoản Google (claim `sub`) khi đăng nhập bằng Google; Null nếu chưa dùng Google. |
| 5   | `PasswordHash`        | `text`        |      | Not Null                    | Mật khẩu đã băm bằng PBKDF2; không lưu mật khẩu gốc.                                              |
| 6   | `Role`                | `text`        |      | Not Null; `User` hoặc `Mod` | Vai trò của tài khoản.                                                                            |
| 7   | `Locked`              | `boolean`     |      | Not Null                    | True khi kiểm duyệt viên khóa tài khoản; chỉ áp dụng cho `User`.                                  |
| 8   | `FailedLoginAttempts` | `integer`     |      | Not Null; mặc định `0`      | Số lần nhập sai mật khẩu liên tiếp; đạt 5 lần sẽ kích hoạt khóa tạm thời 15 phút.                 |
| 9   | `LockoutUntil`        | `timestamptz` |      | Nullable                    | Mốc thời điểm hết hạn khóa tạm đăng nhập do nhập sai quá 5 lần; Null nếu không bị khóa tạm.       |

#### Bảng sessions

`identity.sessions` — Lưu phiên đăng nhập kèm tên thiết bị để liệt kê và thu hồi từng phiên hoặc toàn bộ thiết bị.

| STT | Tên thuộc tính | Kiểu dữ liệu   | Khóa | Ràng buộc và giá trị                                                   | Diễn giải                                                             |
| --- | -------------- | -------------- | ---- | ---------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | `Id`           | `uuid`         | PK   | Not Null                                                               | Mã phiên, trùng claim `sid` trong JWT.                                |
| 2   | `AccountId`    | `uuid`         | FK   | Not Null; FK → `accounts.Id`, xóa theo tài khoản (Cascade); có chỉ mục | Tài khoản sở hữu phiên.                                               |
| 3   | `DeviceLabel`  | `varchar(120)` |      | Not Null; mặc định `'Trình duyệt Web'`                                 | Nhãn trình duyệt và hệ điều hành (ví dụ `Brave trên Windows`, `iOS`). |
| 4   | `CreatedAt`    | `timestamptz`  |      | Not Null                                                               | Thời điểm tạo phiên đăng nhập.                                        |
| 5   | `ExpiresAt`    | `timestamptz`  |      | Not Null                                                               | Thời điểm phiên hết hạn: 30 ngày với `User`, 1 ngày với `Mod`.        |
| 6   | `RevokedAt`    | `timestamptz`  |      | Nullable                                                               | Thời điểm phiên bị thu hồi; Null nếu phiên còn hiệu lực.              |

#### Bảng known_devices

`identity.known_devices` — Ghi nhận trình duyệt đã từng đăng nhập để cảnh báo đăng nhập từ thiết bị mới và đếm riêng số lần nhập sai mật khẩu.

| STT | Tên thuộc tính        | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                       | Diễn giải                                                                                 |
| --- | --------------------- | ------------- | ---- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | `Id`                  | `uuid`        | PK   | Not Null                                                                   | Mã bản ghi thiết bị.                                                                      |
| 2   | `AccountId`           | `uuid`        | FK   | Not Null; FK → `accounts.Id` (Cascade); Unique (`AccountId`, `DeviceHash`) | Tài khoản đã đăng nhập từ thiết bị.                                                       |
| 3   | `DeviceHash`          | `varchar(64)` |      | Not Null; Tối đa 64 ký tự                                                  | Dấu vân tay trình duyệt đã băm.                                                           |
| 4   | `FirstSeenAt`         | `timestamptz` |      | Not Null                                                                   | Lần đầu thấy thiết bị.                                                                    |
| 5   | `LastSeenAt`          | `timestamptz` |      | Not Null                                                                   | Lần gần nhất thấy thiết bị.                                                               |
| 6   | `FailedLoginAttempts` | `integer`     |      | Not Null; mặc định `0`                                                     | Số lần nhập sai mật khẩu liên tiếp trên thiết bị; đạt 5 lần sẽ khóa tạm thiết bị 15 phút. |
| 7   | `LockoutUntil`        | `timestamptz` |      | Nullable                                                                   | Thời điểm hết khóa tạm của thiết bị; Null nếu không bị khóa.                              |

#### Bảng otp_challenges

`identity.otp_challenges` — Lưu mã OTP xác minh khi đăng ký tài khoản hoặc đặt lại mật khẩu.

| STT | Tên thuộc tính        | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                         | Diễn giải                                                                                                   |
| --- | --------------------- | ------------- | ---- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 1   | `Id`                  | `uuid`        | PK   | Not Null                                                     | Mã thử thách OTP.                                                                                           |
| 2   | `Email`               | `text`        |      | Not Null; Chỉ mục (`Email`, `Purpose`, `CreatedAt`)          | Email nhận mã.                                                                                              |
| 3   | `Purpose`             | `text`        |      | Not Null; `register` hoặc `reset` (kiểm tra ở tầng ứng dụng) | Mục đích của mã: đăng ký tài khoản hoặc đặt lại mật khẩu.                                                   |
| 4   | `CodeHash`            | `text`        |      | Not Null                                                     | Mã OTP 6 chữ số đã băm.                                                                                     |
| 5   | `PendingPasswordHash` | `text`        |      | Nullable                                                     | Mật khẩu đã băm chờ áp dụng sau khi xác minh; xóa khi mã được dùng.                                         |
| 6   | `PendingName`         | `text`        |      | Nullable                                                     | Họ tên chờ tạo tài khoản khi đăng ký.                                                                       |
| 7   | `CreatedAt`           | `timestamptz` |      | Not Null                                                     | Thời điểm phát hành mã.                                                                                     |
| 8   | `ExpiresAt`           | `timestamptz` |      | Not Null                                                     | Thời điểm mã hết hiệu lực, 5 phút sau khi phát hành.                                                        |
| 9   | `Attempts`            | `integer`     |      | Not Null                                                     | Số lần nhập sai mã.                                                                                         |
| 10  | `Consumed`            | `boolean`     |      | Not Null                                                     | True khi mã đã dùng hoặc đã nhập sai 3 lần.                                                                 |
| 11  | `ClientKeyHash`       | `varchar(64)` |      | Nullable                                                     | Bản băm của email và nhóm địa chỉ IP yêu cầu đăng ký, dùng để giới hạn tần suất; Null với đặt lại mật khẩu. |
| 12  | `DeviceHash`          | `varchar(64)` |      | Nullable                                                     | Bản băm của email và trình duyệt yêu cầu đăng ký; mã chỉ dùng được trên trình duyệt này.                    |

#### Bảng mod_actions

`identity.mod_actions` — Nhật ký bất biến các lần kiểm duyệt viên khóa hoặc mở khóa tài khoản người dùng.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                       | Diễn giải                       |
| --- | -------------- | ------------- | ---- | ---------------------------------------------------------- | ------------------------------- |
| 1   | `Id`           | `uuid`        | PK   | Not Null                                                   | Mã lượt kiểm duyệt.             |
| 2   | `ModId`        | `uuid`        |      | Not Null; Tham chiếu logic `accounts.Id` có vai trò `Mod`  | Kiểm duyệt viên thực hiện.      |
| 3   | `UserId`       | `uuid`        |      | Not Null; Tham chiếu logic `accounts.Id` có vai trò `User` | Tài khoản bị khóa hoặc mở khóa. |
| 4   | `Locked`       | `boolean`     |      | Not Null                                                   | True là khóa, False là mở khóa. |
| 5   | `Reason`       | `text`        |      | Not Null                                                   | Lý do kiểm duyệt.               |
| 6   | `CreatedAt`    | `timestamptz` |      | Not Null; Có chỉ mục                                       | Thời điểm thực hiện.            |

### Phân hệ ledger (Epic 2 — Ví & Giao dịch)

#### Bảng source_wallets

`ledger.source_wallets` — Lưu ví nguồn, nơi giữ tiền thật: ví thủ công hoặc tài khoản ngân hàng, ví điện tử đã liên kết.

| STT | Tên thuộc tính           | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                                                     | Diễn giải                                                                                                                                                                                                                                        |
| --- | ------------------------ | ------------- | ---- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `Id`                     | `uuid`        | PK   | Not Null; Unique (`UserId`, `Id`) làm khóa đích cho khóa ngoại ghép                                                      | Mã ví nguồn.                                                                                                                                                                                                                                     |
| 2   | `UserId`                 | `uuid`        |      | Not Null; Tham chiếu logic `identity.accounts.Id`                                                                        | Tài khoản sở hữu ví.                                                                                                                                                                                                                             |
| 3   | `Name`                   | `text`        |      | Not Null                                                                                                                 | Tên ví; đổi thành "Ví đã xóa" khi ví bị xóa.                                                                                                                                                                                                     |
| 4   | `NormalizedName`         | `text`        |      | Not Null; Unique (`UserId`, `NormalizedName`) với các ví có `DeletedAt` Null                                             | Tên đã chuẩn hóa để kiểm tra trùng tên trong các ví chưa xóa, kể cả ví đang lưu trữ.                                                                                                                                                             |
| 5   | `SourceType`             | `text`        |      | Not Null; `cash`, `bank` hoặc `ewallet`; mặc định `cash`                                                                 | Loại nguồn tiền: tiền mặt, ngân hàng, ví điện tử.                                                                                                                                                                                                |
| 6   | `BalanceVnd`             | `bigint`      |      | Not Null; CHECK `nonnegative_manual_balance`: ví thủ công (`ProviderAccountId` Null) phải ≥ 0                            | Số dư hiện tại (VND).                                                                                                                                                                                                                            |
| 7   | `Provider`               | `text`        |      | Nullable                                                                                                                 | Mã cổng ngân hàng đã liên kết: `sepay` (SePay Open Banking) hoặc `xepay` (cổng giả lập trong môi trường phát triển); Null là ví thủ công.                                                                                                        |
| 8   | `ProviderAccountId`      | `text`        |      | Nullable; Unique (`Provider`, `ProviderAccountId`)                                                                       | Mã tài khoản phía cổng ngân hàng; một tài khoản chỉ gắn với một ví.                                                                                                                                                                              |
| 9   | `LinkedAt`               | `timestamptz` |      | Nullable                                                                                                                 | Thời điểm liên kết; biến động trước mốc này bị bỏ qua.                                                                                                                                                                                           |
| 10  | `UnlinkedAt`             | `timestamptz` |      | Nullable                                                                                                                 | Thời điểm ngắt liên kết gần nhất.                                                                                                                                                                                                                |
| 11  | `BalanceConfirmedAt`     | `timestamptz` |      | Nullable                                                                                                                 | Mốc số dư được ngân hàng xác nhận gần nhất.                                                                                                                                                                                                      |
| 12  | `AwaitingReconciliation` | `boolean`     |      | Not Null                                                                                                                 | True khi phát hiện lệch số dư, ví cần đối soát lại.                                                                                                                                                                                              |
| 13  | `ExcludeBalanceUntil`    | `timestamptz` |      | Nullable                                                                                                                 | Số dư ví chưa tính vào tổng số dư khả dụng cho đến thời điểm này. Khi khôi phục một ví liên kết đang lưu trữ, giá trị là ngày kết thúc kỳ ngân sách hiện tại (hoặc vô thời hạn nếu chưa có kỳ) và được xóa khi đối soát xong; Null là luôn tính. |
| 14  | `ArchivedAt`             | `timestamptz` |      | Nullable; Có chỉ mục                                                                                                     | Thời điểm lưu trữ ví; Null là ví đang hoạt động. Ví lưu trữ khôi phục được trong 30 ngày, quá hạn hệ thống tự xóa mềm.                                                                                                                           |
| 15  | `DeletedAt`              | `timestamptz` |      | Nullable                                                                                                                 | Thời điểm xóa mềm ví.                                                                                                                                                                                                                            |
| 16  | `Color`                  | `text`        |      | Not Null; Dạng `#RRGGBB`; mặc định `#00583B`                                                                             | Màu hiển thị của ví.                                                                                                                                                                                                                             |
| 17  | `Icon`                   | `text`        |      | Not Null; Một trong `wallet`, `cash`, `bank`, `ewallet`, `food`, `shopping`, `home`, `travel`, `target`; mặc định `cash` | Biểu tượng của ví.                                                                                                                                                                                                                               |

Ví thủ công được thêm, sửa, xóa và ghi giao dịch tay. Ví liên kết nhận biến động từ ngân hàng và người dùng không tự sửa số dư; với tài khoản ngân hàng kết nối qua SePay (bỏ qua hoàn toàn trường `accumulated` vì API ngân hàng không trả số dư gốc), người dùng chỉ nhập hoặc xác nhận số dư ban đầu một lần lúc khởi tạo liên kết để hệ thống tự cộng, trừ theo các giao dịch phát sinh sau mốc `LinkedAt`.

#### Bảng purpose_wallets

`ledger.purpose_wallets` — Lưu ví mục đích, dùng phân loại khoản chi và nhận hạn mức ngân sách; không giữ tiền thật.

| STT | Tên thuộc tính   | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                                                                       | Diễn giải                                                                |
| --- | ---------------- | ------------ | ---- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | `Id`             | `uuid`       | PK   | Not Null; Unique (`UserId`, `Id`) làm khóa đích cho khóa ngoại ghép                                                        | Mã ví mục đích.                                                          |
| 2   | `UserId`         | `uuid`       |      | Not Null; Tham chiếu logic `identity.accounts.Id`                                                                          | Tài khoản sở hữu ví.                                                     |
| 3   | `Name`           | `text`       |      | Not Null                                                                                                                   | Tên ví mục đích.                                                         |
| 4   | `NormalizedName` | `text`       |      | Not Null; Unique (`UserId`, `NormalizedName`)                                                                              | Tên đã chuẩn hóa; không trùng trong các ví mục đích của cùng tài khoản.  |
| 5   | `IsActive`       | `boolean`    |      | Not Null; Mặc định True                                                                                                    | False khi ví mục đích bị tạm dừng; ví tạm dừng không nhận phân loại mới. |
| 6   | `Color`          | `text`       |      | Not Null; Dạng `#RRGGBB`; mặc định `#00583B`                                                                               | Màu hiển thị.                                                            |
| 7   | `Icon`           | `text`       |      | Not Null; Một trong `wallet`, `cash`, `bank`, `ewallet`, `food`, `shopping`, `home`, `travel`, `target`; mặc định `wallet` | Biểu tượng.                                                              |

#### Bảng transactions

`ledger.transactions` — Sổ cái giao dịch: mỗi dòng là một khoản thu, một khoản chi hoặc một vế của chuyển khoản nội bộ trên một ví nguồn.

| STT | Tên thuộc tính    | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                                                                     | Diễn giải                                                                                 |
| --- | ----------------- | ------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | `Id`              | `uuid`        | PK   | Not Null                                                                                                                                 | Mã giao dịch.                                                                             |
| 2   | `UserId`          | `uuid`        |      | Not Null; Chỉ mục (`UserId`, `OccurredAt`, `Id`); Tham chiếu logic `identity.accounts.Id`                                                | Tài khoản sở hữu giao dịch; là một nửa của hai khóa ngoại ghép.                           |
| 3   | `SourceWalletId`  | `uuid`        | FK   | Not Null; FK (`UserId`, `SourceWalletId`) → `source_wallets` (`UserId`, `Id`), Restrict; chỉ mục (`UserId`, `SourceWalletId`)            | Ví nguồn phát sinh giao dịch; bảo đảm ví thuộc đúng chủ giao dịch.                        |
| 4   | `PurposeWalletId` | `uuid`        | FK   | Nullable; FK (`UserId`, `PurposeWalletId`) → `purpose_wallets` (`UserId`, `Id`), Restrict; chỉ mục (`UserId`, `PurposeWalletId`)         | Ví mục đích phân loại khoản chi.                                                          |
| 5   | `AmountVnd`       | `bigint`      |      | Not Null; CHECK `valid_entry`: > 0                                                                                                       | Số tiền giao dịch (VND), luôn dương; chiều tiền do `IsExpense` quyết định.                |
| 6   | `IsExpense`       | `boolean`     |      | Not Null; CHECK `valid_entry`: khoản thu không có `PurposeWalletId`                                                                      | True là khoản chi, False là khoản thu.                                                    |
| 7   | `OccurredAt`      | `timestamptz` |      | Not Null                                                                                                                                 | Thời điểm phát sinh thực tế.                                                              |
| 8   | `CreatedAt`       | `timestamptz` |      | Not Null; Chỉ mục (`UserId`, `CreatedAt`)                                                                                                | Thời điểm hệ thống ghi nhận (phục vụ kiểm tra hạn mức 200 giao dịch thủ công mỗi ngày).   |
| 9   | `Note`            | `text`        |      | Nullable; Tối đa 500 ký tự (kiểm tra ở tầng ứng dụng)                                                                                    | Ghi chú.                                                                                  |
| 10  | `ProviderEventId` | `text`        |      | Nullable; Unique (`SourceWalletId`, `ProviderEventId`)                                                                                   | Mã biến động từ ngân hàng; Null là giao dịch nhập tay. Ràng buộc chống ghi trùng webhook. |
| 11  | `RequestId`       | `uuid`        |      | Nullable; Unique (`UserId`, `RequestId`)                                                                                                 | Khóa idempotency của yêu cầu nhập tay, chống tạo trùng khi gửi lại.                       |
| 12  | `TransferId`      | `uuid`        |      | Nullable; Unique (`TransferId`, `IsExpense`)                                                                                             | Mã cặp chuyển nội bộ; mỗi cặp có đúng một vế chi và một vế thu.                           |
| 13  | `IsClassified`    | `boolean`     |      | Not Null                                                                                                                                 | True khi giao dịch đã được phân loại (ví mục đích, mục tiêu hoặc chuyển nội bộ).          |
| 14  | `GoalId`          | `uuid`        |      | Nullable; CHECK `valid_goal_link`: chỉ khoản chi, không đi cùng `PurposeWalletId` hay `TransferId`; Tham chiếu logic `planning.goals.Id` | Mục tiêu tiết kiệm mà khoản chi được tính vào.                                            |
| 15  | `IsDeleted`       | `boolean`     |      | Not Null                                                                                                                                 | Xóa mềm; giao dịch đồng bộ từ ngân hàng không được xóa.                                   |

Khoản chi chọn đúng một trong hai: ví mục đích hoặc mục tiêu. Khoản thu và giao dịch chuyển nội bộ không chọn cả hai.

#### Bảng bank_connections

`ledger.bank_connections` — Lưu kết nối OAuth 2.0 của từng người dùng với cổng ngân hàng SePay Open Banking.

| STT | Tên thuộc tính          | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                             | Diễn giải                                                                                                              |
| --- | ----------------------- | ------------- | ---- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | `Id`                    | `uuid`        | PK   | Not Null                                                                         | Mã kết nối.                                                                                                            |
| 2   | `UserId`                | `uuid`        |      | Not Null; Unique (`UserId`, `Provider`); Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu kết nối; mỗi người dùng một kết nối cho mỗi cổng.                                                     |
| 3   | `Provider`              | `text`        |      | Not Null; `sepay`                                                                | Mã cổng ngân hàng.                                                                                                     |
| 4   | `ProtectedAccessToken`  | `text`        |      | Not Null                                                                         | Access token đã mã hóa AES-256-GCM.                                                                                    |
| 5   | `ProtectedRefreshToken` | `text`        |      | Nullable                                                                         | Refresh token đã mã hóa AES-256-GCM.                                                                                   |
| 6   | `AccessTokenExpiresAt`  | `timestamptz` |      | Not Null                                                                         | Thời điểm access token hết hạn; hệ thống làm mới trước mốc này.                                                        |
| 7   | `WebhookSecret`         | `text`        |      | Not Null; Unique (`Provider`, `WebhookSecret`)                                   | Khóa API webhook riêng của người dùng, dùng xác thực biến động gửi về.                                                 |
| 8   | `RemoteWebhookId`       | `text`        |      | Nullable                                                                         | Mã webhook đã đăng ký phía cổng ngân hàng (hoặc danh sách mã phân tách bằng dấu phẩy khi đăng ký theo từng tài khoản). |
| 9   | `ConnectedAt`           | `timestamptz` |      | Not Null                                                                         | Thời điểm kết nối.                                                                                                     |
| 10  | `UpdatedAt`             | `timestamptz` |      | Not Null                                                                         | Thời điểm cập nhật token gần nhất.                                                                                     |

### Phân hệ planning (Epic 3 — Ngân sách & Mục tiêu tiết kiệm)

#### Bảng budget_plan_versions

`planning.budget_plan_versions` — Lưu các phiên bản kế hoạch phân bổ ngân sách định kỳ, mỗi phiên bản có một ngày hiệu lực.

| STT | Tên thuộc tính  | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                                           | Diễn giải                                              |
| --- | --------------- | ------------ | ---- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1   | `UserId`        | `uuid`       | PK   | Not Null; Khóa chính ghép (`UserId`, `EffectiveFrom`); Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu kế hoạch.                             |
| 2   | `EffectiveFrom` | `date`       | PK   | Not Null; Không sớm hơn ngày hiện tại khi tạo (kiểm tra ở tầng ứng dụng)                       | Ngày kế hoạch bắt đầu áp dụng.                         |
| 3   | `Cadence`       | `text`       |      | Not Null; `week` hoặc `month`                                                                  | Chu kỳ ngân sách: tuần hoặc tháng.                     |
| 4   | `ItemsJson`     | `jsonb`      |      | Not Null; Mặc định `[]`                                                                        | Danh sách quy tắc phân bổ (cấu trúc ở ví dụ bên dưới). |

Ví dụ giá trị `ItemsJson`; mỗi phần tử là một quy tắc phân bổ `BudgetPlanRule` gồm đích (`TargetId`, `TargetType` là `purpose` hoặc `goal`), số tiền mỗi kỳ (`Amount`, 0–10^15 VND ở API mode, 0–999.999.999 VND ở sandbox), độ ưu tiên (`Priority` ≥ 0, số nhỏ cấp trước) và chế độ cấp tự động đầu kỳ (`Auto`):

```json
[
  {
    "TargetId": "6f1c2a9e-3b7d-4c51-9a20-1d8e5b4f7c10",
    "TargetType": "purpose",
    "Amount": 3000000,
    "Priority": 0,
    "Auto": true
  },
  {
    "TargetId": "b2e47d03-8a6f-4e19-b5c2-7f0a9d3e6b21",
    "TargetType": "goal",
    "Amount": 500000,
    "Priority": 1,
    "Auto": false
  }
]
```

#### Bảng budget_periods

`planning.budget_periods` — Lưu các kỳ ngân sách không chồng lấn của người dùng.

| STT | Tên thuộc tính   | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                            | Diễn giải                              |
| --- | ---------------- | ------------ | ---- | ------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | `Id`             | `uuid`       | PK   | Not Null                                                                        | Mã kỳ ngân sách.                       |
| 2   | `UserId`         | `uuid`       |      | Not Null; Unique (`UserId`, `StartOn`); Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu kỳ.                   |
| 3   | `StartOn`        | `date`       |      | Not Null                                                                        | Ngày bắt đầu kỳ.                       |
| 4   | `EndOnExclusive` | `date`       |      | Not Null; > `StartOn` (kiểm tra ở tầng nghiệp vụ)                               | Ngày kết thúc kỳ, không tính ngày này. |

#### Bảng allocation_entries

`planning.allocation_entries` — Ghi từng lần cấp hoặc thu hồi hạn mức cho ví mục đích trong một kỳ ngân sách.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                    | Diễn giải                                        |
| --- | -------------- | ------------- | ---- | ------------------------------------------------------- | ------------------------------------------------ |
| 1   | `Id`           | `uuid`        | PK   | Not Null                                                | Mã bút toán phân bổ.                             |
| 2   | `PeriodId`     | `uuid`        | FK   | Not Null; FK → `budget_periods.Id` (Cascade)            | Kỳ ngân sách chứa bút toán.                      |
| 3   | `RequestId`    | `uuid`        |      | Not Null; Unique (`PeriodId`, `RequestId`, `PurposeId`) | Khóa idempotency của yêu cầu phân bổ.            |
| 4   | `PurposeId`    | `uuid`        |      | Not Null; Tham chiếu logic `ledger.purpose_wallets.Id`  | Ví mục đích được cấp hạn mức.                    |
| 5   | `AmountVnd`    | `bigint`      |      | Not Null; Có dấu                                        | Số tiền (VND): dương là cấp thêm, âm là thu hồi. |
| 6   | `CreatedAt`    | `timestamptz` |      | Not Null                                                | Thời điểm ghi nhận.                              |

#### Bảng automatic_grants

`planning.automatic_grants` — Nhật ký các lần hệ thống tự cấp hạn mức hoặc tiền tiết kiệm đầu kỳ theo kế hoạch.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                                                               | Diễn giải                                       |
| --- | -------------- | ------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | `Id`           | `uuid`        | PK   | Not Null                                                                                                                           | Mã lần cấp tự động.                             |
| 2   | `PeriodId`     | `uuid`        | FK   | Not Null; FK → `budget_periods.Id` (Cascade)                                                                                       | Kỳ ngân sách được cấp.                          |
| 3   | `TargetId`     | `uuid`        |      | Not Null; Unique (`PeriodId`, `TargetId`); Tham chiếu logic `ledger.purpose_wallets.Id` hoặc `planning.goals.Id` theo `TargetType` | Đích được cấp; bảng đích tùy `TargetType`.      |
| 4   | `TargetType`   | `text`        |      | Not Null; `purpose` hoặc `goal`                                                                                                    | Loại đích: ví mục đích hoặc mục tiêu tiết kiệm. |
| 5   | `PlannedVnd`   | `bigint`      |      | Not Null                                                                                                                           | Số tiền theo kế hoạch (VND).                    |
| 6   | `GrantedVnd`   | `bigint`      |      | Not Null                                                                                                                           | Số tiền thực cấp (VND).                         |
| 7   | `CreatedAt`    | `timestamptz` |      | Not Null                                                                                                                           | Thời điểm cấp.                                  |

#### Bảng goals

`planning.goals` — Lưu mục tiêu tiết kiệm cùng số tiền đang dành và số tiền đã chi.

| STT | Tên thuộc tính | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                                                                       | Diễn giải                                             |
| --- | -------------- | ------------ | ---- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | `Id`           | `uuid`       | PK   | Not Null                                                                                                                   | Mã mục tiêu.                                          |
| 2   | `UserId`       | `uuid`       |      | Not Null; Chỉ mục (`UserId`, `Status`); Tham chiếu logic `identity.accounts.Id`                                            | Tài khoản sở hữu mục tiêu.                            |
| 3   | `Name`         | `text`       |      | Not Null; 1–100 ký tự (kiểm tra ở tầng nghiệp vụ)                                                                          | Tên mục tiêu.                                         |
| 4   | `TargetVnd`    | `bigint`     |      | Not Null; CHECK `valid_goal`: > 0; không thấp hơn `SavedVnd` + `SpentVnd` khi sửa (kiểm tra ở tầng nghiệp vụ)              | Số tiền cần đạt (VND).                                |
| 5   | `SavedVnd`     | `bigint`     |      | Not Null; CHECK `valid_goal`: ≥ 0                                                                                          | Số tiền đang dành cho mục tiêu (VND).                 |
| 6   | `SpentVnd`     | `bigint`     |      | Not Null; CHECK `valid_goal`: ≥ 0                                                                                          | Tổng số tiền đã chi cho mục tiêu (VND).               |
| 7   | `Status`       | `text`       |      | Not Null; `active`, `completed` hoặc `cancelled`                                                                           | Trạng thái; mục tiêu đã đóng không nhận thao tác mới. |
| 8   | `Color`        | `text`       |      | Not Null; Dạng `#RRGGBB`; mặc định `#00583B`                                                                               | Màu hiển thị.                                         |
| 9   | `Icon`         | `text`       |      | Not Null; Một trong `wallet`, `cash`, `bank`, `ewallet`, `food`, `shopping`, `home`, `travel`, `target`; mặc định `target` | Biểu tượng.                                           |

#### Bảng goal_movements

`planning.goal_movements` — Ghi từng lần nạp thêm hoặc rút bớt tiền đang dành của mục tiêu.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                      | Diễn giải                               |
| --- | -------------- | ------------- | ---- | ----------------------------------------- | --------------------------------------- |
| 1   | `Id`           | `uuid`        | PK   | Not Null                                  | Mã biến động.                           |
| 2   | `GoalId`       | `uuid`        | FK   | Not Null; FK → `goals.Id` (Cascade)       | Mục tiêu có biến động.                  |
| 3   | `RequestId`    | `uuid`        |      | Not Null; Unique (`GoalId`, `RequestId`)  | Khóa idempotency của yêu cầu nạp, rút.  |
| 4   | `AmountVnd`    | `bigint`      |      | Not Null; ≠ 0 (kiểm tra ở tầng nghiệp vụ) | Số tiền (VND): dương là nạp, âm là rút. |
| 5   | `CreatedAt`    | `timestamptz` |      | Not Null                                  | Thời điểm ghi nhận.                     |

#### Bảng goal_expenses

`planning.goal_expenses` — Tách mỗi khoản chi gắn mục tiêu thành phần trừ vào tiền đã dành và phần chi vượt.

| STT | Tên thuộc tính  | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                | Diễn giải                                                      |
| --- | --------------- | ------------ | ---- | --------------------------------------------------- | -------------------------------------------------------------- |
| 1   | `TransactionId` | `uuid`       | PK   | Not Null; Tham chiếu logic `ledger.transactions.Id` | Khoản chi trong sổ cái; mỗi giao dịch có tối đa một dòng tách. |
| 2   | `GoalId`        | `uuid`       | FK   | Not Null; FK → `goals.Id` (Cascade); có chỉ mục     | Mục tiêu được chi.                                             |
| 3   | `FromSavedVnd`  | `bigint`     |      | Not Null; CHECK `valid_goal_expense`: ≥ 0           | Phần trừ vào số tiền đang dành (VND).                          |
| 4   | `TopupVnd`      | `bigint`     |      | Not Null; CHECK `valid_goal_expense`: ≥ 0           | Phần chi vượt số tiền đang dành (VND).                         |

### Phân hệ recurring (Epic 4 — Thu chi định kỳ)

#### Bảng schedules

`recurring.schedules` — Lưu lịch thu hoặc chi lặp lại của người dùng.

| STT | Tên thuộc tính       | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                                                                                   | Diễn giải                                     |
| --- | -------------------- | ------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1   | `Id`                 | `uuid`       | PK   | Not Null                                                                                                                               | Mã lịch.                                      |
| 2   | `UserId`             | `uuid`       |      | Not Null; Chỉ mục (`UserId`, `Status`); Tham chiếu logic `identity.accounts.Id`                                                        | Tài khoản sở hữu lịch.                        |
| 3   | `Name`               | `text`       |      | Not Null; 1–100 ký tự (kiểm tra ở tầng nghiệp vụ)                                                                                      | Tên khoản định kỳ.                            |
| 4   | `ExpectedAmountVnd`  | `bigint`     |      | Not Null; > 0 (kiểm tra ở tầng nghiệp vụ)                                                                                              | Số tiền dự kiến mỗi kỳ (VND).                 |
| 5   | `IsExpense`          | `boolean`    |      | Not Null                                                                                                                               | True là khoản chi, False là khoản thu.        |
| 6   | `Frequency`          | `text`       |      | Not Null; `daily`, `weekly`, `monthly` hoặc `yearly`                                                                                   | Đơn vị lặp.                                   |
| 7   | `Interval`           | `integer`    |      | Not Null; 1–365 (kiểm tra ở tầng nghiệp vụ)                                                                                            | Bước nhảy giữa hai kỳ, tính theo `Frequency`. |
| 8   | `FirstDueOn`         | `date`       |      | Not Null                                                                                                                               | Ngày đến hạn đầu tiên.                        |
| 9   | `NextDueOn`          | `date`       |      | Not Null                                                                                                                               | Ngày đến hạn kế tiếp.                         |
| 10  | `ExpectedSourceId`   | `uuid`       |      | Nullable; Tham chiếu logic `ledger.source_wallets.Id`                                                                                  | Ví nguồn gợi ý khi xác nhận.                  |
| 11  | `SuggestedPurposeId` | `uuid`       |      | Nullable; Chỉ dùng cho khoản chi (kiểm tra ở tầng nghiệp vụ); Tham chiếu logic `ledger.purpose_wallets.Id`                             | Ví mục đích gợi ý.                            |
| 12  | `RequiredGoalId`     | `uuid`       |      | Nullable; Chỉ dùng cho khoản chi; không đi cùng `SuggestedPurposeId` (kiểm tra ở tầng nghiệp vụ); Tham chiếu logic `planning.goals.Id` | Mục tiêu bắt buộc khi xác nhận.               |
| 13  | `Status`             | `text`       |      | Not Null; `active`, `paused` hoặc `deleted`; giá trị mặc định ở CSDL là `active`; chỉ mục (`Status`, `NextDueOn`)                      | Trạng thái lịch.                              |

#### Bảng occurrences

`recurring.occurrences` — Lưu từng kỳ đến hạn sinh ra từ lịch, chờ xác nhận bằng giao dịch hoặc bỏ qua.

| STT | Tên thuộc tính       | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị                                                           | Diễn giải                                                    |
| --- | -------------------- | ------------ | ---- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| 1   | `Id`                 | `uuid`       | PK   | Not Null                                                                       | Mã kỳ phát sinh.                                             |
| 2   | `ScheduleId`         | `uuid`       | FK   | Not Null; FK → `schedules.Id` (Cascade); Unique (`ScheduleId`, `DueOn`)        | Lịch sinh ra kỳ.                                             |
| 3   | `DueOn`              | `date`       |      | Not Null                                                                       | Ngày đến hạn.                                                |
| 4   | `UserId`             | `uuid`       |      | Not Null; Chỉ mục (`UserId`, `DueOn`); Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu.                                            |
| 5   | `Name`               | `text`       |      | Not Null                                                                       | Tên khoản định kỳ của kỳ này.                                |
| 6   | `ExpectedAmountVnd`  | `bigint`     |      | Not Null                                                                       | Số tiền dự kiến (VND).                                       |
| 7   | `IsExpense`          | `boolean`    |      | Not Null                                                                       | Loại thu hoặc chi.                                           |
| 8   | `ExpectedSourceId`   | `uuid`       |      | Nullable; Tham chiếu logic `ledger.source_wallets.Id`                          | Ví nguồn gợi ý.                                              |
| 9   | `SuggestedPurposeId` | `uuid`       |      | Nullable; Tham chiếu logic `ledger.purpose_wallets.Id`                         | Ví mục đích gợi ý.                                           |
| 10  | `RequiredGoalId`     | `uuid`       |      | Nullable; Tham chiếu logic `planning.goals.Id`                                 | Mục tiêu bắt buộc.                                           |
| 11  | `IsSkipped`          | `boolean`    |      | Not Null                                                                       | True khi người dùng bỏ qua kỳ này.                           |
| 12  | `TransactionId`      | `uuid`       |      | Nullable; Unique; Tham chiếu logic `ledger.transactions.Id`                    | Giao dịch xác nhận kỳ; mỗi giao dịch xác nhận tối đa một kỳ. |

### Phân hệ notifications (Epic 4 — Thông báo)

#### Bảng notifications

`notifications.notifications` — Lưu thông báo trong ứng dụng đã khử trùng lặp.

| STT | Tên thuộc tính     | Kiểu dữ liệu    | Khóa | Ràng buộc và giá trị                                                                                                                                                                                                            | Diễn giải                                                                                     |
| --- | ------------------ | --------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | `Id`               | `uuid`          | PK   | Not Null                                                                                                                                                                                                                        | Mã thông báo.                                                                                 |
| 2   | `UserId`           | `uuid`          |      | Not Null; Chỉ mục (`UserId`, `CreatedAt`); Tham chiếu logic `identity.accounts.Id`                                                                                                                                              | Tài khoản nhận thông báo.                                                                     |
| 3   | `Kind`             | `varchar(50)`   |      | Not Null; Một trong 11 mã (kiểm tra ở tầng ứng dụng): `upcoming`, `due`, `overdue`, `budget-near`, `budget-exceeded`, `allocation-shortfall`, `funds-shortfall`, `sync-error`, `unclassified`, `password-changed`, `new-device` | Loại thông báo.                                                                               |
| 4   | `DeduplicationKey` | `varchar(240)`  |      | Not Null; Unique (`UserId`, `DeduplicationKey`)                                                                                                                                                                                 | Khóa khử trùng lặp; cùng nguyên nhân chỉ tạo một thông báo.                                   |
| 5   | `Title`            | `varchar(200)`  |      | Not Null                                                                                                                                                                                                                        | Tiêu đề.                                                                                      |
| 6   | `Message`          | `varchar(2000)` |      | Not Null                                                                                                                                                                                                                        | Nội dung.                                                                                     |
| 7   | `TargetType`       | `varchar(50)`   |      | Not Null; `account`, `budget-period`, `occurrence`, `purpose`, `source` hoặc `unclassified`                                                                                                                                     | Loại đối tượng gây ra thông báo; khi đối tượng được xử lý, các thông báo của nó hết hiệu lực. |
| 8   | `TargetId`         | `uuid`          |      | Nullable                                                                                                                                                                                                                        | Mã đối tượng liên quan; bảng đích tùy `TargetType`.                                           |
| 9   | `ConditionActive`  | `boolean`       |      | Not Null; Mặc định True                                                                                                                                                                                                         | False khi nguyên nhân cảnh báo đã được xử lý.                                                 |
| 10  | `CreatedAt`        | `timestamptz`   |      | Not Null                                                                                                                                                                                                                        | Thời điểm tạo.                                                                                |
| 11  | `ReadAt`           | `timestamptz`   |      | Nullable                                                                                                                                                                                                                        | Thời điểm người dùng đọc; Null là chưa đọc.                                                   |

#### Bảng email_deliveries

`notifications.email_deliveries` — Theo dõi việc gửi email ra ngoài cho một thông báo.

| STT | Tên thuộc tính   | Kiểu dữ liệu   | Khóa | Ràng buộc và giá trị                                                                                   | Diễn giải                                                             |
| --- | ---------------- | -------------- | ---- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1   | `Id`             | `uuid`         | PK   | Not Null                                                                                               | Mã lượt gửi.                                                          |
| 2   | `NotificationId` | `uuid`         | FK   | Not Null; FK → `notifications.Id` (Restrict); Unique                                                   | Thông báo cần gửi; mỗi thông báo tối đa một lượt gửi.                 |
| 3   | `Status`         | `varchar(20)`  |      | Not Null; `pending`, `sending`, `sent`, `failed` hoặc `cancelled`; chỉ mục (`Status`, `NextAttemptAt`) | Trạng thái gửi.                                                       |
| 4   | `Attempts`       | `integer`      |      | Not Null                                                                                               | Số lần đã thử gửi.                                                    |
| 5   | `NextAttemptAt`  | `timestamptz`  |      | Not Null                                                                                               | Thời điểm được thử gửi tiếp.                                          |
| 6   | `LeaseToken`     | `uuid`         |      | Nullable                                                                                               | Mã của tiến trình đang giữ quyền gửi, tránh hai tiến trình gửi trùng. |
| 7   | `LeaseUntil`     | `timestamptz`  |      | Nullable                                                                                               | Hạn giữ quyền gửi.                                                    |
| 8   | `SentAt`         | `timestamptz`  |      | Nullable                                                                                               | Thời điểm gửi thành công.                                             |
| 9   | `LastError`      | `varchar(100)` |      | Nullable; Tối đa 100 ký tự                                                                             | Lỗi gần nhất.                                                         |

#### Bảng notification_preferences

`notifications.notification_preferences` — Lưu lựa chọn bật, tắt email theo từng loại thông báo.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                  | Diễn giải                              |
| --- | -------------- | ------------- | ---- | ------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | `UserId`       | `uuid`        | PK   | Not Null; Khóa chính ghép (`UserId`, `Kind`); Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu cài đặt.              |
| 2   | `Kind`         | `varchar(50)` | PK   | Not Null; Một trong 11 mã loại thông báo                                              | Loại thông báo.                        |
| 3   | `EmailEnabled` | `boolean`     |      | Not Null                                                                              | True khi nhận thêm email cho loại này. |

### Phân hệ pumi (Epic 5 — Trợ lý Pumi)

#### Bảng drafts

`pumi.drafts` — Lưu bản nháp giao dịch Pumi nhận diện từ văn bản hoặc ảnh hóa đơn, chờ người dùng xác nhận.

| STT | Tên thuộc tính    | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                  | Diễn giải                                                                                                         |
| --- | ----------------- | ------------- | ---- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | `Id`              | `uuid`        | PK   | Not Null                                                                              | Mã bản nháp.                                                                                                      |
| 2   | `UserId`          | `uuid`        |      | Not Null; Chỉ mục (`UserId`, `BusinessDate`); Tham chiếu logic `identity.accounts.Id` | Tài khoản tạo bản nháp.                                                                                           |
| 3   | `RequestId`       | `uuid`        |      | Not Null; Unique (`UserId`, `RequestId`)                                              | Khóa idempotency, chống tạo trùng và trừ trùng lượt dùng.                                                         |
| 4   | `Text`            | `text`        |      | Not Null                                                                              | Văn bản người dùng nhập cho Pumi; với bản nháp từ ảnh hóa đơn là mã băm SHA-256 của ảnh (hệ thống không lưu ảnh). |
| 5   | `AmountVnd`       | `bigint`      |      | Nullable                                                                              | Số tiền nhận diện được (VND); Null khi không nhận diện được.                                                      |
| 6   | `IsExpense`       | `boolean`     |      | Nullable                                                                              | Loại thu hoặc chi nhận diện được; Null khi chưa rõ.                                                               |
| 7   | `BusinessDate`    | `date`        |      | Not Null                                                                              | Ngày nghiệp vụ theo giờ Việt Nam, dùng đếm hạn mức 15 lượt mỗi ngày.                                              |
| 8   | `ReceiptDate`     | `date`        |      | Nullable                                                                              | Ngày in trên hóa đơn.                                                                                             |
| 9   | `Merchant`        | `text`        |      | Nullable                                                                              | Tên cửa hàng trên hóa đơn.                                                                                        |
| 10  | `ExpiresAt`       | `timestamptz` |      | Nullable                                                                              | Bản nháp từ ảnh hóa đơn hết hạn sau 24 giờ; Null với bản nháp từ văn bản.                                         |
| 11  | `Cancelled`       | `boolean`     |      | Not Null                                                                              | True khi người dùng hủy bản nháp.                                                                                 |
| 12  | `TransactionId`   | `uuid`        |      | Nullable; Unique; Tham chiếu logic `ledger.transactions.Id`                           | Giao dịch được tạo khi xác nhận; mỗi bản nháp tạo tối đa một giao dịch.                                           |
| 13  | `Note`            | `text`        |      | Nullable                                                                              | Ghi chú giao dịch trích xuất hoặc người dùng chỉnh sửa khi xác nhận bản nháp.                                     |
| 14  | `OccurredDate`    | `date`        |      | Nullable                                                                              | Ngày phát sinh giao dịch gợi ý hoặc đã chốt khi xác nhận bản nháp.                                                |
| 15  | `SourceWalletId`  | `uuid`        |      | Nullable; Tham chiếu logic `ledger.source_wallets.Id`                                 | Ví nguồn gợi ý hoặc đã chọn khi xác nhận bản nháp.                                                                |
| 16  | `PurposeWalletId` | `uuid`        |      | Nullable; Tham chiếu logic `ledger.purpose_wallets.Id`                                | Ví mục đích gợi ý hoặc đã chọn khi xác nhận bản nháp.                                                             |
| 17  | `GoalId`          | `uuid`        |      | Nullable; Tham chiếu logic `planning.goals.Id`                                        | Mục tiêu tiết kiệm gợi ý hoặc đã chọn khi xác nhận bản nháp.                                                      |
| 18  | `CandidatesJson`  | `text`        |      | Nullable                                                                              | Danh sách ví nguồn, ví mục đích, mục tiêu ứng viên dạng JSON phục vụ gợi ý trên giao diện.                        |

#### Bảng interactions

`pumi.interactions` — Lưu lịch sử các lượt tương tác trợ lý Pumi không tạo bản nháp (làm rõ câu hỏi, hỏi đáp số dư/thu chi, so sánh kỳ, gợi ý ngân sách), dùng chung hạn mức 15 lượt mỗi ngày với `pumi.drafts`.

| STT | Tên thuộc tính       | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                                                                          | Diễn giải                                                                                      |
| --- | -------------------- | ------------- | ---- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | `Id`                 | `uuid`        | PK   | Not Null                                                                                      | Mã bản ghi tương tác.                                                                          |
| 2   | `UserId`             | `uuid`        |      | Not Null; Chỉ mục (`UserId`, `BusinessDate`); Tham chiếu logic `identity.accounts.Id`         | Tài khoản thực hiện lượt tương tác.                                                            |
| 3   | `RequestId`          | `uuid`        |      | Not Null; Unique (`UserId`, `RequestId`)                                                      | Khóa idempotency chống xử lý trùng và trừ trùng lượt dùng.                                     |
| 4   | `Kind`               | `text`        |      | Not Null; `clarify`, `balance-query`, `cashflow-query`, `comparison` hoặc `budget-suggestion` | Loại tương tác trợ lý Pumi.                                                                    |
| 5   | `RequestFingerprint` | `text`        |      | Not Null                                                                                      | Dấu vân tay chuẩn hóa của nội dung yêu cầu để phát hiện tái sử dụng `RequestId` khác nội dung. |
| 6   | `PromptText`         | `text`        |      | Not Null                                                                                      | Nội dung câu hỏi hoặc mô tả yêu cầu so sánh người dùng gửi lên.                                |
| 7   | `ResponseJson`       | `text`        |      | Not Null                                                                                      | Phản hồi JSON đã tính từ dữ liệu thật của hệ thống để trả lại idempotent khi gửi lại request.  |
| 8   | `BusinessDate`       | `date`        |      | Not Null                                                                                      | Ngày nghiệp vụ theo giờ Việt Nam, dùng tính chung hạn mức 15 lượt mỗi ngày.                    |
| 9   | `CreatedAt`          | `timestamptz` |      | Not Null                                                                                      | Thời điểm tạo bản ghi tương tác (UTC).                                                         |
| 10  | `ConversationId`     | `uuid`        |      | Nullable; Chỉ mục (`UserId`, `ConversationId`, `CreatedAt`)                                   | Hội thoại chứa lượt tương tác, dùng để lấy lại ngữ cảnh khi hỏi tiếp.                          |

#### Bảng preferences

`pumi.preferences` — Lưu tùy chọn cách trả lời của Pumi, mỗi tài khoản tối đa một bản ghi.

| STT | Tên thuộc tính | Kiểu dữ liệu  | Khóa | Ràng buộc và giá trị                              | Diễn giải                              |
| --- | -------------- | ------------- | ---- | ------------------------------------------------- | -------------------------------------- |
| 1   | `UserId`       | `uuid`        | PK   | Not Null; Tham chiếu logic `identity.accounts.Id` | Tài khoản sở hữu tùy chọn.             |
| 2   | `Address`      | `varchar(20)` |      | Not Null; `minh-ban` hoặc `to-cau`                | Cách xưng hô.                          |
| 3   | `Length`       | `varchar(20)` |      | Not Null; `short`, `medium` hoặc `detailed`       | Độ dài câu trả lời.                    |
| 4   | `Emoji`        | `boolean`     |      | Not Null                                          | Cho phép dùng emoji trong câu trả lời. |
| 5   | `Nudge`        | `varchar(20)` |      | Not Null; `gentle` hoặc `direct`                  | Cách nhắc nhở chi tiêu.                |
