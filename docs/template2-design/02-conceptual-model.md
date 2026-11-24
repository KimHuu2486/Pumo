# Mô hình quan niệm

Mô hình quan niệm (Conceptual Data Model) của hệ thống **Pumo** biểu diễn các thực thể ngữ nghĩa, thuộc tính chính, mối quan hệ và bản số ở mức nghiệp vụ, độc lập với chi tiết cài đặt cơ sở dữ liệu vật lý. Mô hình được xây dựng theo ký pháp **Chen (Entity–Relationship)**, bao phủ toàn bộ 5 Epic của hệ thống dựa trên 6 phân hệ nghiệp vụ: _Tài khoản & Kiểm duyệt (Identity)_, _Ví kép & Sổ cái (Ledger)_, _Ngân sách & Mục tiêu (Planning)_, _Thu chi định kỳ (Recurring)_, _Thông báo (Notifications)_ và _Trợ lý nhập liệu thông minh (Pumi)_.

## Sơ đồ mô hình quan niệm tổng thể

![Sơ đồ mô hình quan niệm hệ thống Pumo](assets/conceptual-model-chen.png)

[Sơ đồ dạng SVG](assets/conceptual-model-chen.svg)

**Quy ước ký pháp Chen sử dụng trong sơ đồ:**

- **Hình chữ nhật nét đơn:** Thực thể mạnh (_Strong Entity_); hai thực thể nền đậm (**Tài khoản**, **Giao dịch**) là hai trục trung tâm liên kết hầu hết các nghiệp vụ của hệ thống.
- **Hình chữ nhật nét đôi:** Thực thể yếu (_Weak Entity_), tồn tại phụ thuộc vào thực thể chủ.
- **Hình thoi nét đơn / nét đôi:** Mối quan hệ thông thường và mối quan hệ định danh (_Identifying Relationship_) của thực thể yếu.
- **Hình bầu dục:** Thuộc tính chính; gạch chân nét liền là **khóa chính**, gạch chân nét đứt là **khóa bộ phận** (_Partial Key_).
- **Đường nối nét đôi:** Tham gia toàn phần (_Total Participation_), tức mọi thể hiện của thực thể ở phía đó bắt buộc phải tham gia vào mối quan hệ.
- **Bản số (`1`, `N`, `0..1`):** Thể hiện số lượng thể hiện tối đa và tính tùy chọn ở mỗi đầu quan hệ.

---

## Danh mục thực thể ngữ nghĩa theo 5 Epic

### Epic 1 — Tài khoản, Bảo mật & Kiểm duyệt

| Thực thể                             | Loại | Thuộc tính chính                                                        | Ý nghĩa nghiệp vụ                                                                                                 |
| ------------------------------------ | ---- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Tài khoản** (_Account_)            | Mạnh | <u>Mã TK</u>, Email (duy nhất), Họ tên, Vai trò (`User`/`Mod`), Bị khóa | Đại diện cho người dùng cá nhân hoặc kiểm duyệt viên đăng ký sử dụng Pumo.                                        |
| **Nhật ký kiểm duyệt** (_ModAction_) | Mạnh | <u>Mã kiểm duyệt</u>, Hành động (khóa/mở khóa), Lý do, Thời điểm        | Lưu lịch sử bất biến mọi quyết định khóa hoặc mở khóa tài khoản người dùng của kiểm duyệt viên.                   |
| **Thiết bị đã biết** (_KnownDevice_) | Yếu  | <u>Dấu vân tay</u> (bộ phận), Lần thấy cuối                             | Ghi nhận trình duyệt/thiết bị đã từng đăng nhập của tài khoản để phát hiện và cảnh báo đăng nhập từ thiết bị mới. |

_Ghi chú phạm vi:_ Tài khoản hỗ trợ đăng nhập bằng mật khẩu hoặc Google OAuth 2.0 (`GoogleSubject`). Các đối tượng hỗ trợ vòng đời xác thực ngắn hạn như **Phiên đăng nhập** (_Session_: mã phiên, thời điểm hết hạn, thời điểm thu hồi) và **Mã xác thực OTP** (_Otp_: email, mục đích đăng ký/khôi phục mật khẩu, số lần thử, trạng thái tiêu thụ) được chuẩn hóa chi tiết tại mục _Thiết kế dữ liệu_.

### Epic 2 — Ví kép, Sổ cái giao dịch & Đồng bộ ngân hàng

| Thực thể                          | Loại | Thuộc tính chính                                                                                                         | Ý nghĩa nghiệp vụ                                                                                                       |
| --------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Ví nguồn** (_SourceWallet_)     | Mạnh | <u>Mã ví nguồn</u>, Tên ví, Loại nguồn (tiền mặt/ngân hàng/ví điện tử), Số dư (VND), Nhà cung cấp liên kết, Cần đối soát | Đại diện cho nơi lưu trữ tiền thực tế (ví thủ công hoặc tài khoản ngân hàng liên kết qua cổng thanh toán).              |
| **Ví mục đích** (_PurposeWallet_) | Mạnh | <u>Mã ví MĐ</u>, Tên ví, Đang hoạt động                                                                                  | Đại diện cho danh mục/quỹ chi tiêu ảo dùng để phân loại khoản chi và cấp hạn mức ngân sách (không giữ tiền vật lý).     |
| **Giao dịch** (_LedgerEntry_)     | Mạnh | <u>Mã GD</u>, Số tiền (VND), Loại thu/chi, Thời điểm phát sinh, Đã phân loại                                             | Ghi nhận mọi biến động thu, chi hoặc một vế của chuyển khoản nội bộ trên ví nguồn (từ nhập tay hoặc đồng bộ ngân hàng). |

_Ghi chú phạm vi:_ Thông tin ủy quyền kỹ thuật với cổng ngân hàng thực tế SePay Open Banking — **Kết nối ngân hàng** (_BankConnection_: cặp token OAuth 2.0 mã hóa AES-256-GCM, thời điểm hết hạn và khóa `webhookApiKey` riêng theo từng tài khoản) — được chuẩn hóa chi tiết tại mục _Thiết kế dữ liệu_ (`ledger.bank_connections`).

### Epic 3 — Kế hoạch ngân sách & Mục tiêu tiết kiệm

| Thực thể                                     | Loại | Thuộc tính chính                                                                                                            | Ý nghĩa nghiệp vụ                                                                                                                                                                                                                          |
| -------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Kế hoạch ngân sách** (_BudgetPlanVersion_) | Yếu  | <u>Ngày hiệu lực</u> (bộ phận), Chu kỳ (tuần/tháng), Quy tắc phân bổ                                                        | Lưu cấu hình phân bổ ngân sách định kỳ theo từng phiên bản thời gian (gồm mục tiêu đích, hạn mức, độ ưu tiên và chế độ tự động).                                                                                                           |
| **Kỳ ngân sách** (_BudgetPeriod_)            | Mạnh | <u>Mã kỳ</u>, Ngày bắt đầu, Ngày kết thúc                                                                                   | Khoảng thời gian ngân sách không chồng lấn. Ngày kết thúc phải sau ngày bắt đầu. Giữa hai kỳ có thể có khoảng trống. Kỳ tự động theo tuần hoặc tháng có thể ngắn lại tại ngày hiệu lực của kế hoạch mới hoặc ngày bắt đầu của kỳ thủ công. |
| **Phân bổ ngân sách** (_AllocationEntry_)    | Yếu  | <u>Mã phân bổ</u> (bộ phận), Số tiền (VND), Thời điểm                                                                       | Ghi nhận các khoản cấp hoặc điều chỉnh ngân sách (thủ công hoặc cấp tự động đầu kỳ) từ nguồn khả dụng vào ví mục đích trong một kỳ.                                                                                                        |
| **Mục tiêu tiết kiệm** (_Goal_)              | Mạnh | <u>Mã mục tiêu</u>, Tên mục tiêu, Hạn mức (VND), Đã dành (VND), Đã chi (VND), Trạng thái (`active`/`completed`/`cancelled`) | Đại diện cho mục tiêu tài chính dài hạn mà người dùng tích lũy tiền và theo dõi chi tiêu thực tế.                                                                                                                                          |
| **Biến động tiết kiệm** (_GoalMovement_)     | Yếu  | <u>Mã biến động</u> (bộ phận), Số tiền nạp/rút (VND), Thời điểm                                                             | Lưu lịch sử các lần trích thêm tiền vào hoặc rút bớt tiền ra khỏi quỹ đã dành của một mục tiêu tiết kiệm.                                                                                                                                  |

_Ghi chú mở rộng:_ Khi đầu kỳ ngân sách chạy cấp tự động, hệ thống lưu thêm vết kiểm toán **Cấp ngân sách tự động** (_AutomaticGrant_: loại đích, số tiền dự kiến, số tiền thực cấp) gắn với **Kỳ ngân sách**; chi tiết lưu trữ được đặc tả ở mục _Thiết kế dữ liệu_.

### Epic 4 — Thu chi định kỳ & Thông báo nhắc nhở

| Thực thể                                      | Loại | Thuộc tính chính                                                                                                                      | Ý nghĩa nghiệp vụ                                                                                                             |
| --------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Lịch định kỳ** (_Schedule_)                 | Mạnh | <u>Mã lịch</u>, Tên lịch, Số tiền dự kiến (VND), Tần suất (ngày/tuần/tháng/năm + bước nhảy), Trạng thái (`active`/`paused`/`deleted`) | Định nghĩa quy tắc lặp lại cho các khoản thu hoặc chi cố định, có thể gắn gợi ý ví nguồn, ví mục đích hoặc mục tiêu bắt buộc. |
| **Kỳ phát sinh** (_Occurrence_)               | Yếu  | <u>Ngày đến hạn</u> (bộ phận), Số tiền dự kiến (VND), Đã bỏ qua                                                                       | Thể hiện từng lần đến hạn cụ thể được sinh ra từ lịch định kỳ, chờ người dùng xác nhận bằng giao dịch thực tế hoặc bỏ qua.    |
| **Thông báo** (_Notification_)                | Mạnh | <u>Mã TB</u>, Loại TB (11 loại: hạn định kỳ, ngân sách, bảo mật, đồng bộ, chưa phân loại), Tiêu đề, Hiệu lực, Đã đọc                  | Cảnh báo trong ứng dụng đã khử trùng lặp, tự động hết hiệu lực khi nguyên nhân cảnh báo được xử lý.                           |
| **Tùy chọn email** (_NotificationPreference_) | Yếu  | <u>Loại TB</u> (bộ phận), Bật email                                                                                                   | Thiết lập bật/tắt nhận email riêng cho từng nhóm loại thông báo của người dùng.                                               |
| **Lượt gửi email** (_EmailDelivery_)          | Yếu  | Trạng thái (`pending`/`sending`/`sent`/`failed`/`cancelled`), Số lần thử, Đã gửi lúc                                                  | Theo dõi trạng thái gửi thư điện tử ra bên ngoài tương ứng với một thông báo khi người dùng bật tùy chọn email.               |

### Epic 5 — Trợ lý nhập liệu thông minh Pumi

| Thực thể                               | Loại | Thuộc tính chính                                                                                                           | Ý nghĩa nghiệp vụ                                                                                                                                                                  |
| -------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bản nháp Pumi** (_Draft_)            | Mạnh | <u>Mã nháp</u>, Văn bản đầu vào / ảnh hóa đơn, Số tiền gợi ý (VND), Loại gợi ý (thu/chi), Ghi chú, Đã hủy                  | Lưu kết quả nhận diện giao dịch từ văn bản tiếng Việt tự nhiên hoặc ảnh hóa đơn (OCR qua Gemini) theo cơ chế người dùng kiểm duyệt (_human-in-the-loop_) trước khi ghi vào sổ cái. |
| **Tương tác Pumi** (_PumiInteraction_) | Mạnh | <u>Mã tương tác</u>, Loại (`clarify`/`balance`/`cashflow`/`compare`/`budget`), Nội dung hỏi, Phản hồi JSON, Ngày nghiệp vụ | Lưu lịch sử các lượt hỏi đáp số dư/thu chi, so sánh kỳ và gợi ý ngân sách (U503–U505), dùng chung hạn mức 15 lượt/ngày và khóa chống gửi trùng `RequestId` với Bản nháp Pumi.      |

---

## Đặc tả quan hệ và bản số

| Quan hệ                               | Thực thể tham gia                        | Bản số        | Diễn giải ngữ nghĩa & Ràng buộc                                                                                                                                                                                                             |
| ------------------------------------- | ---------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thực hiện (Mod)**                   | Tài khoản — Nhật ký kiểm duyệt           | `1 : N`       | Một kiểm duyệt viên (`Mod`) có thể thực hiện nhiều quyết định khóa/mở khóa.                                                                                                                                                                 |
| **Áp dụng (User)**                    | Tài khoản — Nhật ký kiểm duyệt           | `1 : N`       | Một tài khoản người dùng (`User`) có thể chịu nhiều lượt khóa/mở khóa theo lịch sử; không áp dụng cho `Mod`.                                                                                                                                |
| **Ghi nhận** _(định danh)_            | Tài khoản — Thiết bị đã biết             | `1 : N`       | Mỗi thiết bị đã biết thuộc đúng 1 tài khoản (tham gia toàn phần), duy nhất theo cặp `(Tài khoản, Dấu vân tay)`.                                                                                                                             |
| **Sở hữu / Tạo ví**                   | Tài khoản — Ví nguồn / Ví mục đích       | `1 : N`       | Một tài khoản quản lý nhiều ví nguồn và nhiều ví mục đích; tên ví nguồn không trùng giữa các ví chưa xóa (kể cả ví đang lưu trữ), tên ví mục đích không trùng trong tập ví mục đích của cùng tài khoản (hai loại ví có thể trùng tên nhau). |
| **Phát sinh trên**                    | Ví nguồn — Giao dịch                     | `1 : N`       | Mọi giao dịch bắt buộc phát sinh trên đúng 1 ví nguồn (tham gia toàn phần); một ví nguồn chứa nhiều giao dịch.                                                                                                                              |
| **Phân loại**                         | Ví mục đích — Giao dịch                  | `0..1 : N`    | Khoản chi có thể gắn tối đa 1 ví mục đích đang hoạt động; khoản thu và chuyển nội bộ không gắn ví mục đích.                                                                                                                                 |
| **Chuyển nội bộ** _(tự tham chiếu)_   | Giao dịch — Giao dịch                    | `0..1 : 0..1` | Ghép cặp một giao dịch chi ở ví nguồn đi với đúng một giao dịch thu đối ứng ở ví nguồn đến; giao dịch chuyển nội bộ không gắn ví mục đích hay mục tiêu.                                                                                     |
| **Thiết lập** _(định danh)_           | Tài khoản — Kế hoạch ngân sách           | `1 : N`       | Một tài khoản có nhiều phiên bản kế hoạch ngân sách phân biệt theo `Ngày hiệu lực`.                                                                                                                                                         |
| **Mở kỳ**                             | Tài khoản — Kỳ ngân sách                 | `1 : N`       | Một tài khoản có nhiều kỳ ngân sách không chồng lấn, duy nhất theo `(Tài khoản, Ngày bắt đầu)`.                                                                                                                                             |
| **Gồm phân bổ** _(định danh)_         | Kỳ ngân sách — Phân bổ ngân sách         | `1 : N`       | Một kỳ ngân sách gồm nhiều bút toán phân bổ (tham gia toàn phần ở phía phân bổ).                                                                                                                                                            |
| **Cấp cho**                           | Ví mục đích — Phân bổ ngân sách          | `1 : N`       | Mỗi bút toán phân bổ nhắm vào đúng 1 ví mục đích để tính hạn mức chi trong kỳ.                                                                                                                                                              |
| **Đặt mục tiêu**                      | Tài khoản — Mục tiêu tiết kiệm           | `1 : N`       | Một tài khoản có thể tạo và theo dõi nhiều mục tiêu tiết kiệm song song.                                                                                                                                                                    |
| **Tích lũy** _(định danh)_            | Mục tiêu tiết kiệm — Biến động tiết kiệm | `1 : N`       | Mỗi mục tiêu ghi nhận nhiều lần nạp hoặc rút tiền tiết kiệm (tham gia toàn phần).                                                                                                                                                           |
| **Chi từ mục tiêu** _(có thuộc tính)_ | Mục tiêu tiết kiệm — Giao dịch           | `0..1 : N`    | Quan hệ mang 2 thuộc tính trên hình thoi: **Từ tiết kiệm** (_FromSavedVnd_) và **Bù thêm** (_TopupVnd_) ghi nhận phần trừ vào tiền đã dành và phần chi vượt số tiền đã dành (`GoalExpense`).                                                |
| **Đặt lịch**                          | Tài khoản — Lịch định kỳ                 | `1 : N`       | Một tài khoản có thể thiết lập nhiều lịch thu/chi định kỳ.                                                                                                                                                                                  |
| **Sinh ra** _(định danh)_             | Lịch định kỳ — Kỳ phát sinh              | `1 : N`       | Mỗi lịch sinh ra nhiều kỳ phát sinh duy nhất theo `(Lịch định kỳ, Ngày đến hạn)` (tham gia toàn phần).                                                                                                                                      |
| **Xác nhận bằng**                     | Kỳ phát sinh — Giao dịch                 | `0..1 : 0..1` | Một kỳ phát sinh được xác nhận bởi tối đa 1 giao dịch phù hợp loại thu/chi (và mục tiêu bắt buộc nếu có), và ngược lại mỗi giao dịch chỉ xác nhận tối đa 1 kỳ.                                                                              |
| **Nhận**                              | Tài khoản — Thông báo                    | `1 : N`       | Một tài khoản nhận nhiều thông báo cảnh báo và nhắc nhở.                                                                                                                                                                                    |
| **Cấu hình** _(định danh)_            | Tài khoản — Tùy chọn email               | `1 : N`       | Một tài khoản cấu hình bật/tắt email theo từng loại thông báo.                                                                                                                                                                              |
| **Gửi qua** _(định danh)_             | Thông báo — Lượt gửi email               | `1 : 0..1`    | Một thông báo phát sinh tối đa một lượt gửi email nếu tài khoản bật email cho loại đó. Thông báo chủ định danh lượt gửi. Mỗi lần gửi lại cập nhật số lần thử trên cùng bản ghi.                                                             |
| **Tạo nháp**                          | Tài khoản — Bản nháp Pumi                | `1 : N`       | Một tài khoản tạo nhiều bản nháp Pumi (dùng chung hạn mức 15 lượt/ngày nghiệp vụ với Tương tác Pumi).                                                                                                                                       |
| **Trao đổi trợ lý**                   | Tài khoản — Tương tác Pumi               | `1 : N`       | Một tài khoản thực hiện nhiều lượt hỏi đáp, so sánh kỳ và xin gợi ý ngân sách với Pumi, khử trùng lặp theo `(Tài khoản, Mã yêu cầu)`.                                                                                                       |
| **Chốt thành**                        | Bản nháp Pumi — Giao dịch                | `0..1 : 0..1` | Khi người dùng xác nhận bản nháp chưa hủy, hệ thống tạo đúng 1 giao dịch tương ứng trong sổ cái.                                                                                                                                            |

_Tham chiếu gợi ý của Lịch định kỳ:_ Để tránh rối đường nối trên sơ đồ tổng thể, các tham chiếu tùy chọn (`0..1`) từ **Lịch định kỳ** tới **Ví nguồn dự kiến**, **Ví mục đích gợi ý** và **Mục tiêu bắt buộc** được mô tả tại đây và ràng buộc cùng quy tắc loại trừ đích (khoản chi chỉ chọn tối đa một trong hai: ví mục đích hoặc mục tiêu; khoản thu không chọn cả hai).

---

## Các quy định nghiệp vụ trọng yếu ở mức quan niệm

1. **Nguyên tắc Ví kép (Dual-Wallet) & Loại trừ đích chi tiêu:** Mọi giao dịch bắt buộc đi qua đúng 1 **Ví nguồn**. Nếu là khoản chi thủ công, giao dịch phải gắn **đúng một** trong hai đích: **Ví mục đích** hoặc **Mục tiêu tiết kiệm** (loại trừ lẫn nhau); nếu là khoản thu hoặc **Chuyển nội bộ**, giao dịch không được gắn ví mục đích lẫn mục tiêu.
2. **Toàn vẹn số dư ví nguồn thủ công:** Ví nguồn thủ công không được phép âm số dư (`BalanceVnd >= 0`). Ví nguồn liên kết ngân hàng nhận số dư xác nhận từ cổng thanh toán và bật cờ **Cần đối soát** khi phát hiện biến động bất thường hoặc trùng mốc thời gian lệch số dư.
3. **Tách số tiền chi cho mục tiêu.** Khi ghi nhận giao dịch gắn **Mục tiêu tiết kiệm**, Ledger ghi toàn bộ khoản chi vào **Ví nguồn**. Planning ưu tiên trừ vào phần **Đã dành** (_Từ tiết kiệm_) và ghi phần chi vượt số tiền đã dành là **Bù thêm**. Khi sửa giảm số tiền giao dịch, hệ thống giảm **Bù thêm** trước rồi hoàn trả phần giảm còn lại về **Đã dành**. Hạn mức mục tiêu không được chỉnh thấp hơn tổng `Đã dành + Đã chi`.
4. **Tính duy nhất khi liên kết giao dịch:** Mỗi **Giao dịch** chỉ có thể là kết quả xác nhận của tối đa một **Kỳ phát sinh** định kỳ và tối đa một **Bản nháp Pumi**, đảm bảo không ghi trùng hoặc đối chiếu trùng giữa các phân hệ.
5. **Khử trùng lặp và tự đóng thông báo:** Mỗi **Thông báo** được gắn khóa khử trùng lặp theo tài khoản; khi trạng thái cảnh báo không còn đúng (ví dụ đã phân loại hết giao dịch hoặc đã xác nhận kỳ định kỳ), thông báo tự chuyển hết hiệu lực và hủy các **Lượt gửi email** đang chờ gửi.
