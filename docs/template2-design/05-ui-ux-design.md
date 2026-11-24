# Thiết kế giao diện người dùng

Mục này trình bày hệ thống thiết kế của giao diện web Pumo hiện tại và các màn hình chính của năm Epic.

Prototype Figma: <!-- DÁN LINK FIGMA Ở ĐÂY -->

Prototype Figma là bản thiết kế ban đầu của Template 1. Ảnh minh họa Design System được chụp từ giao diện web hiện tại. Ảnh màn hình các Epic lấy từ bản mẫu giao diện của Template 1.

## Design System

Phần này mô tả giao diện web Pumo hiện tại. Prototype Figma của Template 1 ghi lại thiết kế ban đầu.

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

Epic 1 gồm đăng ký bằng mã OTP, đăng nhập bằng email hoặc Google, quản lý hồ sơ và khu vực dành cho kiểm duyệt viên.

#### Đăng nhập

Màn hình đăng nhập có ô email, ô mật khẩu, nút Đăng nhập và nút Tiếp tục với Google. Hai liên kết Tạo tài khoản và Quên mật khẩu dẫn tới đăng ký và khôi phục mật khẩu.

![Màn hình Đăng nhập bằng email và mật khẩu, kèm nút Tiếp tục với Google (U102)](assets/prototype-auth-login.png)

#### Hồ sơ tài khoản

Trang Tài khoản hiển thị ảnh đại diện, tên, email, ngôn ngữ (Tiếng Việt) và tiền tệ (VND), kèm nút Chỉnh sửa hồ sơ.

![Trang Tài khoản hiển thị hồ sơ cá nhân và nút Chỉnh sửa hồ sơ (U106)](assets/prototype-auth-profile.png)

### Ví và giao dịch (Epic 2)

Epic 2 quản lý ví theo nguồn tiền, ví theo mục đích và sổ giao dịch.

#### Danh sách ví nguồn

Tab Nguồn tiền hiển thị tổng số dư và danh sách ví nguồn của người dùng. Mỗi ví nêu tên, chế độ thủ công hoặc liên kết, số dư và nút Quản lý.

![Tab Nguồn tiền của trang Ví với tổng số dư và danh sách ví nguồn (U201)](assets/prototype-wallet-source-list.png)

#### Lịch sử giao dịch

Lịch sử giao dịch theo khoảng ngày được chọn, có ô tìm theo ghi chú và nút Lọc. Khoản chi có số tiền âm, khoản thu có số tiền dương.

![Tab Giao dịch với lịch sử giao dịch, ô tìm theo ghi chú và nút Lọc (U212)](assets/prototype-transaction-history.png)

### Ngân sách và thống kê (Epic 3)

Epic 3 gồm kế hoạch ngân sách theo kỳ, phân bổ hạn mức và màn hình Tổng quan.

#### Ngân sách theo kỳ

Tab Ngân sách cho chọn kỳ, hiển thị tiền chưa phân bổ và mức sử dụng của từng ví mục đích (đã dùng trên hạn mức, thanh tiến độ, số còn lại).

![Tab Ngân sách với kỳ ngân sách, tiền chưa phân bổ và ngân sách theo từng mục đích (U301, U302, U304)](assets/prototype-plan-budget.png)

#### Tổng quan tài chính

Trang Tổng quan nêu ngân sách còn lại, tổng tài sản, tiền đang dành, tiền chưa phân bổ, tóm tắt Ví kép và biểu đồ thu chi.

![Trang Tổng quan với ngân sách còn lại, tài sản, Ví kép, thao tác nhanh và biểu đồ thu chi (U308)](assets/prototype-overview-dashboard.png)

### Lịch định kỳ và thông báo (Epic 4)

Epic 4 nhắc các khoản thu chi lặp lại và gửi thông báo cho người dùng.

#### Các kỳ chờ xử lý

Tab Chờ xử lý liệt kê các kỳ chưa hoàn thành với nhãn Quá hạn, Hôm nay hoặc Sắp đến hạn, kèm ví nguồn và số tiền dự kiến.

![Tab Chờ xử lý với các kỳ quá hạn, đến hạn hôm nay và sắp đến hạn (U402)](assets/prototype-recurring-pending.png)

#### Thông báo

Trang Thông báo mở từ biểu tượng chuông. Mỗi thông báo có nhãn Chưa đọc, nội dung nhắc lịch và hai nút Đánh dấu đã đọc, Xem chi tiết.

![Trang Thông báo với các thông báo khoản định kỳ đến hạn (U407)](assets/prototype-notifications.png)

### Trợ lý Pumi (Epic 5)

Epic 5 cho phép nhập giao dịch bằng câu tiếng Việt hoặc ảnh hóa đơn và hỏi đáp số liệu. Mọi giao dịch do Pumi nhận diện đều qua bước người dùng kiểm tra và xác nhận.

#### Trang Trợ lý Pumi

Trang hỏi Bạn muốn kiểm tra điều gì? và gợi ý ba câu mẫu: ghi giao dịch, hỏi số dư và gợi ý ngân sách. Ô nhập có nút tải ảnh hóa đơn và nút Gửi yêu cầu.

![Trang Trợ lý Pumi với các câu gợi ý và ô nhập yêu cầu (U502, U503, U505)](assets/prototype-pumi-home.png)

#### Giao dịch nháp từ Pumi

Hộp thoại Ghi chi mở từ Pumi để người dùng kiểm tra số tiền, ví nguồn, ngày, mục đích và số dư dự kiến trước khi lưu.

![Hộp thoại Ghi chi mở từ Pumi để người dùng hoàn tất khoản chi (U502)](assets/prototype-pumi-expense-draft.png)
