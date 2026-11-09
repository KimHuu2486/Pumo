### Xem lịch sử phân bổ ngân sách

| Thuộc tính              | Nội dung                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U303                                                                                                                                                                               |
| Tên Use Case            | Xem lịch sử phân bổ ngân sách                                                                                                                                                      |
| Tóm tắt                 | Người dùng tra cứu các lần cấp tự động, phân bổ thủ công, điều chuyển và thu hồi theo kỳ hoặc mục đích để hiểu các thay đổi của ngân sách. Yêu cầu liên quan: FR-3-03.             |
| Tác nhân                | Người dùng (User).                                                                                                                                                                 |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập và mở Ngân sách.                                                                                                                                           |
| Kết quả                 | Hiển thị lịch sử phân bổ theo bộ lọc đã chọn.                                                                                                                                      |
| Kịch bản chính          | 1. Người dùng mở lịch sử phân bổ.                                                                                                                                                  |
|                         | 2. Hệ thống hiển thị các lần cấp tự động, phân bổ thủ công, điều chuyển và thu hồi, bao gồm các khoản thu hồi khi cấp lại.                                                         |
|                         | 3. Người dùng lọc theo kỳ hoặc mục đích.                                                                                                                                           |
|                         | 4. Hệ thống hiển thị thời điểm, kỳ, loại thao tác, mục đích liên quan và số tiền.                                                                                                  |
|                         | 5. Người dùng chọn một bản ghi để xem chi tiết.                                                                                                                                    |
| Kịch bản phụ            | 4a. Không có kết quả: hiển thị trạng thái trống và giữ bộ lọc.                                                                                                                     |
|                         | 4b. Không tải được dữ liệu: thông báo lỗi và cho thử lại.                                                                                                                          |
| Ràng buộc phi chức năng | NFR-01 — Chỉ hiển thị bản ghi thuộc tài khoản. NFR-03 — Phân biệt bản ghi phân bổ với giao dịch thực tế. NFR-04 — Sửa hoặc đồng bộ muộn giao dịch không sửa lịch sử cấp ngân sách. |
