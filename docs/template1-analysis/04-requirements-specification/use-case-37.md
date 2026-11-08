### Xem lịch sử và hủy xác nhận kỳ định kỳ

| Thuộc tính              | Nội dung                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U406                                                                                                                                                                  |
| Tên Use Case            | Xem lịch sử và hủy xác nhận kỳ định kỳ                                                                                                                                |
| Tóm tắt                 | Người dùng xem các kỳ đã hoàn thành hoặc bỏ qua và hủy xác nhận nhầm; hủy xác nhận chỉ gỡ liên kết với giao dịch, không xóa giao dịch đó. Yêu cầu liên quan: FR-4-06. |
| Tác nhân                | Người dùng (User).                                                                                                                                                    |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập. Để hủy xác nhận, kỳ phải đang hoàn thành.                                                                                                    |
| Kết quả                 | Hiển thị lịch sử các kỳ đã hoàn thành hoặc bỏ qua. Khi hủy xác nhận, kỳ trở về chưa hoàn thành và giao dịch vẫn được giữ.                                             |
| Kịch bản chính          | 1. Người dùng mở lịch sử kỳ định kỳ.                                                                                                                                  |
|                         | 2. Hệ thống hiển thị các kỳ đã hoàn thành hoặc bỏ qua và giao dịch liên quan nếu có.                                                                                  |
|                         | 3. Người dùng mở một kỳ để xem trạng thái và thông tin giao dịch thực tế.                                                                                             |
|                         | 4. Nếu xác nhận nhầm, người dùng chọn hủy xác nhận và đồng ý với thao tác.                                                                                            |
|                         | 5. Hệ thống gỡ liên kết và đưa kỳ về chưa hoàn thành. Người dùng có thể chọn giao dịch phù hợp để xác nhận lại.                                                       |
| Kịch bản phụ            | 2a. Chưa có kỳ đã xử lý: hiển thị trạng thái trống.                                                                                                                   |
|                         | 4a. Kỳ không còn hoàn thành: hiển thị trạng thái hiện tại.                                                                                                            |
|                         | 5a. Người dùng hủy thao tác hoặc lưu thất bại: giữ liên kết và trạng thái cũ.                                                                                         |
| Quy tắc liên quan       | Khi giao dịch thủ công đã liên kết được sửa số tiền, ngày hoặc ví nguồn, cập nhật thông tin thực tế và giữ kỳ hoàn thành nếu giao dịch vẫn đủ điều kiện xác nhận.     |
|                         | Gỡ liên kết và đưa kỳ về chưa hoàn thành khi giao dịch bị xóa, hoặc khi đổi loại thu/chi, ví mục đích hay mục tiêu làm giao dịch không còn khớp với kỳ.               |
| Ràng buộc phi chức năng | NFR-01 — Chỉ xem và xử lý dữ liệu thuộc tài khoản. NFR-04 — Hủy xác nhận giữ giao dịch và số dư, đồng thời giữ ngày đến hạn của các kỳ tiếp theo.                     |
