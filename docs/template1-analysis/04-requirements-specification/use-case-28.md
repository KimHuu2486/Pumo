### Bổ sung và thu hồi tiền mục tiêu

| Thuộc tính              | Nội dung                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Use case ID             | U306                                                                                                                                                                           |
| Tên Use Case            | Bổ sung và thu hồi tiền mục tiêu                                                                                                                                               |
| Tóm tắt                 | Người dùng bổ sung tiền dành riêng cho mục tiêu hoặc thu hồi phần chưa sử dụng về tiền chưa phân bổ; thao tác này không tạo khoản thu chi thực tế. Yêu cầu liên quan: FR-3-06. |
| Tác nhân                | Người dùng (User).                                                                                                                                                             |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập và có mục tiêu đang hoạt động.                                                                                                                         |
| Kết quả                 | Tiền dành riêng, tiền chưa phân bổ và tiến độ mục tiêu được cập nhật.                                                                                                          |
| Kịch bản chính          | 1. Người dùng mở mục tiêu và chọn bổ sung hoặc thu hồi.                                                                                                                        |
|                         | 2. Hệ thống hiển thị số tiền đang dành và số tiền có thể thao tác.                                                                                                             |
|                         | 3. Người dùng nhập số tiền. Hệ thống kiểm tra số tiền dương và trong phạm vi tiền có thể phân bổ hoặc tiền mục tiêu chưa dùng.                                                 |
|                         | 4. Sau khi xác nhận, hệ thống chuyển số tiền giữa phần chưa phân bổ và mục tiêu trên kế hoạch.                                                                                 |
|                         | 5. Hệ thống hiển thị tiến độ mới.                                                                                                                                              |
| Kịch bản phụ            | 3a. Số tiền không hợp lệ hoặc nguồn thiếu: báo số tiền có thể thao tác để người dùng chỉnh.                                                                                    |
|                         | 4a. Số liệu đã thay đổi: kiểm tra lại trước khi lưu.                                                                                                                           |
|                         | 4b. Hủy hoặc lưu lỗi: giữ nguyên hai khoản tiền.                                                                                                                               |
| Ràng buộc phi chức năng | NFR-01 — Kiểm tra quyền sở hữu mục tiêu. NFR-04 — Bổ sung và thu hồi không đổi số dư ví nguồn hay sổ thu chi.                                                                  |
