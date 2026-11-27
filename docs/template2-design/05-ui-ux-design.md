# Thiết kế giao diện người dùng

Mục này trình bày sơ đồ màn hình, hệ thống thiết kế và các màn hình chính theo năm Epic của giao diện web Pumo hiện tại.

## Sơ đồ màn hình

Sơ đồ dưới đây thể hiện các màn hình của Pumo và đường đi giữa chúng. Người dùng vào hệ thống từ màn hình Đăng nhập, sau khi đăng nhập thì đến Tổng quan, rồi đi tới các nhóm chức năng qua thanh bên, chuông thông báo và menu tài khoản ở đầu trang. Kiểm duyệt viên (Mod) dùng màn hình đăng nhập riêng và chỉ thấy các trang của Mod Portal. Hộp thoại Ghi giao dịch mở được từ mọi trang của người dùng.

![Sơ đồ màn hình Pumo gồm khu vực người dùng và khu vực Mod Portal](assets/screen-map.png)

| STT | Màn hình                  | Mô tả                                                                                                                                                      |
| --- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Đăng nhập                 | Đăng nhập bằng email và mật khẩu hoặc tiếp tục với Google. Có liên kết sang Đăng ký tài khoản và Khôi phục mật khẩu.                                       |
| 2   | Đăng ký tài khoản         | Nhập email, mật khẩu và xác minh bằng mã OTP gửi tới email trước khi tạo tài khoản.                                                                        |
| 3   | Khôi phục mật khẩu        | Nhập email để nhận mã OTP, sau đó đặt mật khẩu mới.                                                                                                        |
| 4   | Tổng quan                 | Trang chính sau khi đăng nhập: ngân sách còn lại, tổng tài sản, tiền đang dành, tiền chưa phân bổ, thu chi trong khoảng ngày và biểu đồ biến động thu chi. |
| 5   | Ghi giao dịch (hộp thoại) | Ghi khoản thu hoặc chi thủ công: số tiền, ví nguồn, mục đích hoặc mục tiêu, ngày giờ và ghi chú, kèm số dư dự kiến. Mở từ nút Ghi giao dịch ở đầu trang.   |
| 6   | Ví nguồn                  | Tổng tài sản, tiền chưa phân bổ, tiền đang dành và danh sách ví nguồn thủ công hoặc liên kết.                                                              |
| 7   | Ví mục đích               | Danh sách ví mục đích với số tiền còn lại trong kỳ; cho tạo, sửa, tạm ngưng, đổi biểu tượng và màu, xóa hoặc lưu trữ ví.                                   |
| 8   | Lịch sử giao dịch         | Danh sách giao dịch theo khoảng ngày, tìm theo ghi chú và lọc. Chọn một giao dịch để mở hộp thoại Chi tiết giao dịch.                                      |
| 9   | Chờ phân loại             | Các giao dịch đồng bộ từ ví liên kết chưa được gán mục đích, chờ người dùng phân loại.                                                                     |
| 10  | Lưu trữ                   | Các ví đã lưu trữ trong 30 ngày; người dùng có thể khôi phục ví tại đây.                                                                                   |
| 11  | Ngân sách                 | Kỳ ngân sách, tiền chưa phân bổ và mức sử dụng của từng ví mục đích. Nút Phân bổ thêm mở hộp thoại Phân bổ ngân sách.                                      |
| 12  | Mục tiêu                  | Danh sách mục tiêu để dành với mốc, số tiền đang dành, đã dùng và còn thiếu; cho tạo, bổ sung, thu hồi và hoàn thành mục tiêu.                             |
| 13  | Lịch sử phân bổ           | Tra cứu các lần cấp tự động, phân bổ thủ công, điều chuyển và thu hồi theo kỳ và theo mục đích.                                                            |
| 14  | Chờ xử lý (Lịch định kỳ)  | Các kỳ quá hạn, đến hạn hôm nay hoặc sắp đến hạn. Hộp thoại Xử lý kỳ cho chọn giao dịch có sẵn, ghi giao dịch mới hoặc bỏ qua kỳ.                          |
| 15  | Lịch sử kỳ                | Các kỳ định kỳ đã xử lý.                                                                                                                                   |
| 16  | Danh sách lịch            | Các lịch thu chi định kỳ đang có; cho tạo, sửa, tạm dừng và xóa lịch.                                                                                      |
| 17  | Báo cáo                   | Tổng thu, tổng chi, chênh lệch, biểu đồ biến động thu chi và cơ cấu chi theo mục đích trong khoảng ngày chọn; có so sánh hai khoảng thời gian.             |
| 18  | Trợ lý Pumi               | Nhập yêu cầu bằng câu tiếng Việt hoặc ảnh hóa đơn. Giao dịch Pumi nhận diện được hiện trong hộp thoại Kiểm tra giao dịch Pumi để người dùng xác nhận.      |
| 19  | Thông báo                 | Thông báo nhắc kỳ định kỳ và cảnh báo ngân sách; cho đánh dấu đã đọc và mở trang liên quan.                                                                |
| 20  | Tài khoản                 | Hồ sơ cá nhân, bảo mật tài khoản và thiết bị đang đăng nhập; mở hộp thoại Đổi mật khẩu và Đăng xuất.                                                       |
| 21  | Cài đặt                   | Chọn giao diện Theo hệ thống, Sáng hoặc Tối và bật tắt giảm chuyển động.                                                                                   |
| 22  | Đăng nhập Mod Portal      | Màn hình đăng nhập riêng cho Mod, có liên kết quay về đăng nhập tài khoản cá nhân.                                                                         |
| 23  | Tài khoản User (Mod)      | Tìm User theo tên hoặc email, xem trạng thái và khóa hoặc mở khóa tài khoản qua hộp thoại có nhập lý do.                                                   |
| 24  | Lịch sử Mod               | Danh sách thao tác khóa và mở khóa mà Mod đã thực hiện; nút Xem chi tiết mở hộp thoại Chi tiết thao tác Mod.                                               |

## Design System

Phần này mô tả giao diện web Pumo hiện tại.

### Màu sắc

Trong Cài đặt, người dùng có thể chọn **Theo hệ thống**, **Sáng** hoặc **Tối**. Chế độ Tối dùng nền trang và nền thẻ tối hơn, kết hợp với màu chữ, màu nhấn và chữ báo lỗi sáng hơn.

| Vai trò                 | Sáng                  | Tối                   |
| ----------------------- | --------------------- | --------------------- |
| Nền nút chính           | `#00583B`             | `#178054`             |
| Màu nhấn                | `#00583B`             | `#4FD694`             |
| Nền trang / nền thẻ     | `#F5FAF4` / `#FFFFFF` | `#0C1310` / `#141E19` |
| Chữ chính / chữ phụ     | `#101211` / `#607568` | `#EBF3EE` / `#98B0A3` |
| Viền thẻ / viền ô nhập  | `#E2EDE3` / `#D5E5D5` | `#24362D` / `#2C4137` |
| Số tiền thu / chi       | `#006B3F` / `#C43227` | `#5FE0A3` / `#F87171` |
| Chữ lỗi / chữ cảnh báo  | `#B42318` / `#795600` | `#FCA5A5` / `#FCD34D` |
| Vòng tiêu điểm bàn phím | `#67D518`             | `#5FE0A3`             |

![Trang Tổng quan ở chế độ Sáng với nền sáng và các thẻ trắng](assets/design-system-overview-light.png)

![Trang Tổng quan ở chế độ Tối với nền tối và màu nhấn xanh sáng](assets/design-system-overview-dark.png)

### Kiểu chữ

Pumo dùng Inter có hỗ trợ tiếng Việt. Số tiền và số dư dùng chữ số đồng độ rộng để dễ so sánh theo cột.

| Vai trò         | Từ 768 px | Dưới 768 px | Độ đậm |
| --------------- | --------- | ----------- | ------ |
| Tiêu đề trang   | 24 px     | 24 px       | 600    |
| Tiêu đề thẻ     | 16 px     | 18 px       | 600    |
| Nội dung chính  | 14 px     | 16 px       | 400    |
| Nhãn ô nhập     | 14 px     | 16 px       | 500    |
| Số tiền nổi bật | 32 px     | 36 px       | 500    |

### Khoảng cách

- **Bố cục trang.** Từ 1280 px, vùng nội dung cách thanh bên 24 px. Dưới 1280 px, thanh bên được thu vào menu. Trên màn hình dưới 768 px, các thẻ Tổng quan xếp thành một cột và nút **Ghi sổ** nằm ở giữa thanh điều hướng dưới cùng. Trên máy tính, nút **Ghi giao dịch** nằm ở đầu trang.
- **Thẻ và biểu mẫu.** Thẻ nội dung có đệm 20 px, giảm còn 16 px trên di động. Biểu mẫu ghi giao dịch có khoảng cách hàng 14 px, khoảng cách cột 20 px và chuyển thành một cột trên di động. Nhãn cách ô nhập 6 px.

![Bố cục Tổng quan một cột và nút Ghi sổ trên điện thoại](assets/design-system-mobile-light.png)

### Thành phần dùng chung

**Nút.** Nút chính dùng nền xanh và chữ trắng cho thao tác xác nhận. Nút phụ dùng nền thẻ và viền cho các thao tác như Hủy hoặc Lọc. Nút hiện vòng tiêu điểm khi dùng bàn phím. Nút Gửi yêu cầu của Pumi mờ đi và bị vô hiệu hóa khi ô nhập trống.

![Nút Gửi yêu cầu bị vô hiệu hóa khi ô nhập Pumi còn trống](assets/design-system-pumi-disabled-light.png)

**Ô nhập.** Ô nhập thông thường cao 44 px và tăng lên 48 px trên di động. Khi dữ liệu không hợp lệ, ô có viền đỏ và thông báo lỗi bên dưới. Vòng tiêu điểm vẫn hiển thị khi người dùng quay lại ô bằng bàn phím.

![Ô số tiền trong hộp thoại Ghi giao dịch có viền lỗi và vòng tiêu điểm](assets/design-system-form-states-light.png)

**Thẻ.** Thẻ dùng nền theo chế độ giao diện, viền 1 px và bo góc 20 px. Thẻ ví dùng thêm sắc độ từ màu nhận diện của ví, giúp phân biệt các ví trong cùng một danh sách.

**Bảng và danh sách.** Bảng xem trước phân bổ căn phải hai cột số tiền để dễ so sánh. Trên di động, nội dung từng hàng chuyển thành các cặp nhãn và giá trị. Lịch sử giao dịch dùng hàng tương tác để người dùng mở chi tiết.

![Bảng xem trước số tiền trước và sau khi phân bổ ngân sách](assets/design-system-allocation-table-light.png)

## Màn hình chính của năm Epic

### Quản lý tài khoản và xác thực (Epic 1)

Gồm đăng nhập, hồ sơ người dùng và Mod Portal dành cho kiểm duyệt viên.

#### Đăng nhập

Màn hình đăng nhập có ô email, ô mật khẩu và nút Đăng nhập. Hai liên kết Tạo tài khoản và Quên mật khẩu dẫn sang đăng ký và khôi phục mật khẩu.

![Màn hình Đăng nhập bằng email và mật khẩu](assets/screen-epic1-login.png)

#### Tài khoản

Trang Tài khoản hiển thị hồ sơ cá nhân, đổi mật khẩu và quản lý các thiết bị đang đăng nhập của người dùng.

![Trang Tài khoản hiển thị hồ sơ cá nhân](assets/screen-epic1-account.png)

#### Đăng nhập Mod Portal

Mod Portal có màn hình đăng nhập riêng với ô email, ô mật khẩu và nút Đăng nhập. Liên kết Đăng nhập tài khoản cá nhân đưa người dùng về trang đăng nhập thường.

![Màn hình Đăng nhập Mod Portal](assets/screen-mod-login.png)

#### Quản lý tài khoản User

Trang Tài khoản User có ô tìm theo tên hoặc email và danh sách tài khoản. Mỗi tài khoản hiển thị tên, email, trạng thái và nút Khóa tài khoản hoặc Mở khóa tài khoản. Menu bên trái và thanh tab phía trên chuyển giữa Tài khoản và Lịch sử thao tác.

![Trang quản lý tài khoản User trên Mod Portal](assets/screen-mod-accounts.png)

#### Lịch sử thao tác Mod

Trang Lịch sử thao tác Mod ghi lại các thao tác khóa và mở khóa tài khoản người dùng mà Mod đã thực hiện.

![Trang Lịch sử thao tác Mod](assets/screen-mod-history.png)

### Ví và giao dịch (Epic 2)

Gồm ví theo nguồn tiền và sổ giao dịch.

#### Ví nguồn

Tab Ví nguồn hiển thị tổng tài sản ví nguồn, tiền chưa phân bổ, tiền đang dành và danh sách ví nguồn.

![Tab Ví nguồn với tổng tài sản và danh sách ví nguồn](assets/screen-epic2-sources.png)

#### Lịch sử giao dịch

Tab Lịch sử giao dịch liệt kê giao dịch theo khoảng ngày, có ô tìm theo ghi chú và nút Lọc.

![Tab Lịch sử giao dịch với ô tìm kiếm và nút Lọc](assets/screen-epic2-transactions.png)

### Ngân sách và thống kê (Epic 3)

Gồm kế hoạch ngân sách theo kỳ và màn hình Tổng quan.

#### Kế hoạch ngân sách

Trang Kế hoạch hiển thị kỳ ngân sách, tiền chưa phân bổ và mức sử dụng của từng ví mục đích.

![Trang Kế hoạch với kỳ ngân sách và mức sử dụng của từng ví mục đích](assets/screen-epic3-budgets.png)

#### Tổng quan

Trang Tổng quan nêu ngân sách còn lại, tổng tài sản, tiền đang dành, tiền chưa phân bổ, thu chi trong khoảng chọn và biểu đồ biến động thu chi.

![Trang Tổng quan với ngân sách còn lại, tài sản và biểu đồ thu chi](assets/screen-epic3-overview.png)

### Lịch định kỳ và thông báo (Epic 4)

Gồm nhắc các khoản thu chi lặp lại và thông báo cho người dùng.

#### Lịch định kỳ

Trang Lịch định kỳ có tab Chờ xử lý, liệt kê các kỳ quá hạn hoặc sắp đến hạn kèm số tiền dự kiến và nút Xử lý kỳ.

![Trang Lịch định kỳ với các kỳ chờ xử lý](assets/screen-epic4-recurring.png)

#### Thông báo

Trang Thông báo liệt kê thông báo nhắc lịch và cảnh báo ngân sách, cho phép đánh dấu đã đọc.

![Trang Thông báo của người dùng](assets/screen-epic4-notifications.png)

### Trợ lý Pumi (Epic 5)

Gồm nhập giao dịch bằng câu tiếng Việt hoặc ảnh hóa đơn. Mọi giao dịch Pumi nhận diện đều qua bước người dùng kiểm tra và xác nhận.

#### Trang Trợ lý Pumi

Trang Trợ lý Pumi có các câu gợi ý, ô nhập yêu cầu và bộ đếm số lượt dùng trong ngày.

![Trang Trợ lý Pumi với các câu gợi ý và ô nhập yêu cầu](assets/screen-epic5-pumi.png)

#### Pumi xử lý yêu cầu

Sau khi người dùng gửi yêu cầu, Pumi trả kết quả để người dùng kiểm tra trước khi xác nhận.

![Pumi xử lý một yêu cầu của người dùng](assets/screen-epic5-pumi-request.png)
