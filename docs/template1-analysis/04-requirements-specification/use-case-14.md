### Tùy chỉnh giao diện ví cá nhân

| Thuộc tính              | Nội dung                                                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U203                                                                                                                                                                          |
| Tên Use Case            | Tùy chỉnh giao diện ví cá nhân                                                                                                                                                |
| Tóm tắt                 | Người dùng chọn biểu tượng và màu sắc cho từng ví nguồn hoặc ví mục đích để dễ phân biệt khi xem danh sách ví, ghi và tra cứu giao dịch. Yêu cầu liên quan: FR-2-01, FR-2-02. |
| Tác nhân                | Người dùng (User).                                                                                                                                                            |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập. Ví thuộc tài khoản và chưa bị xóa hoặc lưu trữ.                                                                                                      |
| Kết quả                 | Ví hiển thị theo biểu tượng và màu mới ở mọi màn hình có ví. Số dư, giao dịch và ngân sách giữ nguyên.                                                                        |
| Kịch bản chính          | 1. Người dùng mở một ví và chọn tùy chỉnh giao diện.                                                                                                                          |
|                         | 2. Hệ thống hiển thị bộ biểu tượng, bảng màu có sẵn và bản xem trước của ví.                                                                                                  |
|                         | 3. Người dùng chọn biểu tượng và màu.                                                                                                                                         |
|                         | 4. Hệ thống cập nhật bản xem trước theo lựa chọn.                                                                                                                             |
|                         | 5. Người dùng xác nhận. Hệ thống lưu giao diện và áp dụng cho danh sách ví, biểu mẫu ghi giao dịch và lịch sử giao dịch.                                                      |
| Kịch bản phụ            | 3a. Người dùng chọn khôi phục mặc định: dùng biểu tượng và màu mặc định theo loại ví.                                                                                         |
|                         | 5a. Người dùng hủy: giữ giao diện cũ.                                                                                                                                         |
|                         | 5b. Lưu thất bại: báo lỗi và giữ giao diện cũ.                                                                                                                                |
| Ràng buộc phi chức năng | NFR-01 — Bảo mật: chỉ chủ tài khoản thay đổi giao diện ví.                                                                                                                    |
|                         | NFR-03 — Tính dễ sử dụng: bản xem trước hiển thị đúng trên máy tính và thiết bị di động; tên ví luôn hiển thị cùng biểu tượng.                                                |
|                         | NFR-04 — Toàn vẹn dữ liệu: thay đổi giao diện không ảnh hưởng số dư, giao dịch hoặc ngân sách.                                                                                |
