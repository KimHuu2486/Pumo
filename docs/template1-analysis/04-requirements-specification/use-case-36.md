### Bỏ qua một kỳ định kỳ

| Thuộc tính              | Nội dung                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U405                                                                                                                                                                      |
| Tên Use Case            | Bỏ qua một kỳ định kỳ                                                                                                                                                     |
| Tóm tắt                 | Người dùng bỏ qua riêng kỳ chưa hoàn thành khi khoản dự kiến không phát sinh, giữ các kỳ tiếp theo và không tạo giao dịch hay thay đổi số dư. Yêu cầu liên quan: FR-4-05. |
| Tác nhân                | Người dùng (User).                                                                                                                                                        |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập và kỳ được chọn chưa hoàn thành.                                                                                                                  |
| Kết quả                 | Kỳ chuyển sang đã bỏ qua, được lưu lịch sử và ngừng nhắc quá hạn. Các kỳ sau vẫn theo lịch.                                                                               |
| Kịch bản chính          | 1. Người dùng mở kỳ và chọn bỏ qua kỳ này.                                                                                                                                |
|                         | 2. Hệ thống hiển thị kỳ được chọn và yêu cầu xác nhận.                                                                                                                    |
|                         | 3. Người dùng xác nhận.                                                                                                                                                   |
|                         | 4. Hệ thống lưu trạng thái đã bỏ qua và bỏ kỳ khỏi danh sách cần xử lý.                                                                                                   |
| Kịch bản phụ            | 3a. Người dùng hủy: giữ trạng thái hiện tại.                                                                                                                              |
|                         | 3b. Kỳ đã hoàn thành hoặc đã bỏ qua: hiển thị trạng thái mới nhất và không bỏ qua lần nữa.                                                                                |
|                         | 4a. Lưu thất bại: giữ kỳ chưa hoàn thành và báo lỗi.                                                                                                                      |
| Ràng buộc phi chức năng | NFR-01 — Chỉ chủ tài khoản được bỏ qua kỳ. NFR-04 — Bỏ qua không tạo giao dịch, thay đổi số dư hoặc tạm dừng toàn bộ lịch.                                                |
