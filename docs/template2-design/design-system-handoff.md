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
