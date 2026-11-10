### Ghi nhận khoản thu thủ công

| Thuộc tính              | Nội dung                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use case ID             | U207                                                                                                                                                       |
| Tên Use Case            | Ghi nhận khoản thu thủ công                                                                                                                                |
| Tóm tắt                 | Người dùng nhập khoản thu vào ví nguồn thủ công. Hệ thống tăng số dư ví nhận tiền, kéo theo tổng tài sản và tiền chưa phân bổ. Yêu cầu liên quan: FR-2-05. |
| Tác nhân                | Người dùng (User).                                                                                                                                         |
| Điều kiện tiên quyết    | Người dùng đã đăng nhập và có ít nhất một ví nguồn thủ công đang sử dụng.                                                                                  |
| Kết quả                 | Khoản thu được lưu với ví nguồn, ngày giờ, ghi chú và ví mục đích thu nếu có. Số dư ví nguồn tăng đúng số tiền thu.                                        |
| Kịch bản chính          | 1. Người dùng chọn thêm khoản thu.                                                                                                                         |
|                         | 2. Hệ thống hiển thị biểu mẫu với ngày giờ hiện tại. Danh sách chọn chỉ gồm ví nguồn thủ công đang sử dụng và ví mục đích thu đang hoạt động.              |
|                         | 3. Người dùng nhập số tiền, chọn ví nguồn nhận tiền, có thể chọn ví mục đích thu (ví dụ Lương, Thưởng), đổi ngày giờ và thêm ghi chú.                      |
|                         | 4. Hệ thống kiểm tra số tiền lớn hơn 0, đủ trường bắt buộc và ngày giờ không sau thời điểm hiện tại.                                                       |
|                         | 5. Người dùng xác nhận. Hệ thống lưu giao dịch và cộng số dư ví nguồn.                                                                                     |
|                         | 6. Hệ thống hiển thị số dư mới. Số tiền vừa thu đi vào tiền chưa phân bổ để người dùng [phân bổ](use-case-24.md).                                          |
| Kịch bản phụ            | 2a. Chưa có ví nguồn thủ công đang sử dụng: báo và cho [tạo ví nguồn](use-case-12.md).                                                                     |
|                         | 4a. Thiếu trường bắt buộc, số tiền không hợp lệ hoặc ngày giờ ở tương lai: chỉ rõ trường cần sửa và giữ dữ liệu đã nhập.                                   |
|                         | 4b. Đã đạt 200 giao dịch thủ công trong ngày: từ chối và báo giới hạn.                                                                                     |
|                         | 5a. Xác nhận lặp hoặc mất phản hồi: kiểm tra kết quả lần trước, không ghi thêm giao dịch hay cộng tiền lần nữa.                                            |
|                         | 5b. Lưu thất bại: không ghi giao dịch, giữ nguyên số dư và dữ liệu đã nhập.                                                                                |
| Ràng buộc phi chức năng | NFR-01 — Bảo mật: chỉ dùng ví của tài khoản hiện tại; mỗi người dùng tạo tối đa 200 giao dịch thủ công mỗi ngày.                                           |
|                         | NFR-02 — Hiệu năng: API ghi giao dịch phản hồi trong 2 giây với ít nhất 95% yêu cầu.                                                                       |
|                         | NFR-04 — Toàn vẹn dữ liệu: giao dịch và số dư được cập nhật nhất quán; xác nhận lặp không ghi trùng.                                                       |
