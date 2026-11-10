### Theo dõi khoản sắp đến hạn và quá hạn

| Thuộc tính              | Nội dung                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U402                                                                                                                                                       |
| Tên Use Case            | Theo dõi khoản sắp đến hạn và quá hạn                                                                                                                      |
| Tóm tắt                 | Người dùng xem, lọc các khoản dự kiến trong 7 ngày tới, đến hạn hôm nay hoặc quá hạn để chuẩn bị tiền và chọn khoản cần xử lý. Yêu cầu liên quan: FR-4-02. |
| Tác nhân                | Người dùng (User).                                                                                                                                         |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập và mở Lịch định kỳ.                                                                                                                |
| Kết quả                 | Hiển thị các khoản dự kiến trong 7 ngày tới, đến hạn hôm nay và quá hạn chưa xử lý, theo bộ lọc đã chọn.                                                   |
| Kịch bản chính          | 1. Người dùng mở danh sách kỳ định kỳ.                                                                                                                     |
|                         | 2. Hệ thống hiển thị các khoản sắp đến hạn, đến hạn hôm nay và quá hạn.                                                                                    |
|                         | 3. Người dùng lọc theo trạng thái.                                                                                                                         |
|                         | 4. Hệ thống hiển thị tên, ngày đến hạn, số tiền dự kiến và trạng thái của các kỳ phù hợp.                                                                  |
|                         | 5. Người dùng mở một kỳ để chọn thao tác xử lý.                                                                                                            |
| Kịch bản phụ            | 2a. Kỳ đã hoàn thành hoặc bỏ qua: tra cứu trong [lịch sử](use-case-37.md).                                                                                 |
|                         | 4a. Không có kết quả: hiển thị trạng thái trống và cho đổi bộ lọc.                                                                                         |
|                         | 5a. Kỳ đã được xử lý kể từ lúc mở danh sách: hiển thị trạng thái hiện tại.                                                                                 |
| Ràng buộc phi chức năng | NFR-01 — Chỉ hiển thị kỳ thuộc tài khoản. NFR-03 — Phân biệt rõ ba nhóm trạng thái để người dùng chọn đúng khoản.                                          |
