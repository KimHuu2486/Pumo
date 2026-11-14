## Lịch định kỳ và thông báo

Các màn hình dưới đây là bản mẫu giao diện của phân hệ Lịch định kỳ và thông báo, đối chiếu với các use case tương ứng. Trang "Lịch định kỳ" có nút "Tạo lịch" và ba tab "Chờ xử lý", "Lịch sử", "Quản lý lịch".

### Quản lý lịch thu chi định kỳ (U401)

Tab "Quản lý lịch" liệt kê các lịch. Mỗi lịch nêu tên, loại thu hoặc chi, ví nguồn (hoặc "Chưa cài đặt ví" khi chưa chọn ví), trạng thái "Đang lặp", số tiền dự kiến và ba nút "Sửa", "Tạm dừng", "Xóa lịch". Nút "Tạo lịch" ở đầu trang dùng để thêm lịch mới.

![Tab Quản lý lịch với danh sách lịch định kỳ và các nút Sửa, Tạm dừng, Xóa lịch (U401)](../assets/prototype-recurring-manage.png)

### Theo dõi khoản sắp đến hạn và quá hạn (U402)

Tab "Chờ xử lý" có bộ lọc "Trạng thái" (mặc định "Tất cả") và danh sách các kỳ chưa hoàn thành. Mỗi kỳ có nhãn "Quá hạn", "Hôm nay" hoặc "Sắp đến hạn", tên lịch, ngày đến hạn, ví nguồn, số tiền dự kiến và nút "Xem kỳ".

![Tab Chờ xử lý với các kỳ quá hạn, đến hạn hôm nay và sắp đến hạn (U402)](../assets/prototype-recurring-pending.png)

### Xác nhận, đối chiếu kỳ định kỳ (U403, U404) và bỏ qua kỳ (U405)

Nút "Xem kỳ" mở hộp thoại của kỳ, ví dụ "Internet", nêu số tiền dự kiến và ngày đến hạn. Tab "Chọn giao dịch có sẵn" cho chọn giao dịch thực tế trong danh sách thả xuống, mỗi dòng nêu ngày, số tiền và ghi chú: với ví thủ công là giao dịch đã ghi (U403), với ví liên kết là giao dịch đã đồng bộ (U404). Tab "Ghi giao dịch mới" dùng khi khoản thực tế chưa được ghi trên ví thủ công (U403).

![Hộp thoại kỳ Internet với danh sách giao dịch thực tế để chọn (U403, U404)](../assets/prototype-recurring-confirm.png)

Dưới ô chọn, dòng gợi ý nhắc giao dịch được chọn phải cùng loại và cùng mục đích hoặc mục tiêu với kỳ; số tiền, ngày và nguồn thực tế của giao dịch được giữ nguyên. Người dùng chọn "Xác nhận giao dịch" để hoàn thành kỳ, hoặc "Bỏ qua kỳ này" khi khoản dự kiến không phát sinh (U405).

![Hộp thoại kỳ trả góp mua nhà với nút Bỏ qua kỳ này và Xác nhận giao dịch (U403, U404, U405)](../assets/prototype-recurring-confirm-actions.png)

### Xem lịch sử kỳ định kỳ (U406)

Tab "Lịch sử" liệt kê các kỳ đã xử lý. Ảnh dưới đây là trạng thái trống với gợi ý đổi bộ lọc hoặc tạo lịch mới.

![Tab Lịch sử của trang Lịch định kỳ ở trạng thái trống (U406)](../assets/prototype-recurring-history.png)

### Xem và xử lý thông báo (U407)

Trang "Thông báo" mở từ biểu tượng chuông ở thanh trên cùng. Mỗi thông báo, ví dụ "Khoản định kỳ đến hạn", có nhãn "Chưa đọc", tên lịch, ngày đến hạn, số tiền dự kiến và ngày gửi, cùng hai nút "Đánh dấu đã đọc" và "Xem chi tiết". Nút "Đánh dấu tất cả đã đọc" ở góc trên bên phải đánh dấu toàn bộ thông báo là đã đọc.

![Trang Thông báo với các thông báo khoản định kỳ đến hạn (U407)](../assets/prototype-notifications.png)
