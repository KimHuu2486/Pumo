## Quản lý ví và giao dịch

Các màn hình dưới đây là bản mẫu giao diện của phân hệ Ví và giao dịch, đối chiếu với các use case tương ứng. Trang "Ví" có hai tab "Nguồn tiền" và "Giao dịch". Nút "Quản lý ví" mở trang "Quản lý ví", nơi người dùng tạo, sửa, lưu trữ ví và ghi giao dịch.

### Quản lý ví nguồn (U201)

Tab "Nguồn tiền" hiển thị tổng số dư nguồn tiền và danh sách "Ví nguồn của bạn". Mỗi ví nêu tên, chế độ (ví dụ "Thủ công · Chưa liên kết"), số dư và nút "Quản lý". Góc trên bên phải có hai nút "Quản lý ví" và "Ghi chi".

![Tab Nguồn tiền của trang Ví với tổng số dư và danh sách ví nguồn (U201)](../assets/prototype-wallet-source-list.png)

Hộp thoại "Sửa ví nguồn" cho đổi tên ví và loại ví nguồn. Dòng lưu ý nhắc số dư không sửa trực tiếp: muốn phản ánh biến động thực tế, người dùng ghi thu, ghi chi hoặc chuyển tiền. Người dùng chọn "Lưu ví" hoặc "Hủy".

![Hộp thoại Sửa ví nguồn gồm tên ví và loại ví nguồn, kèm lưu ý không sửa số dư trực tiếp (U201)](../assets/prototype-wallet-source-edit.png)

### Quản lý ví mục đích (U202) và tùy chỉnh giao diện ví (U203)

Trang "Quản lý ví" có bốn tab "Ví nguồn", "Ví mục đích", "Chờ phân loại" và "Ví lưu trữ". Đầu trang nêu tổng tài sản, tiền chưa phân bổ và tiền đã dành. Hàng nút thao tác gồm "Tạo ví nguồn", "Tạo ví mục đích", "Liên kết ví mới", "Ghi chi", "Ghi thu" và "Chuyển giữa ví". Dòng ghi chú bên dưới cho biết số thao tác tạo giao dịch thủ công đã dùng trong ngày trên hạn mức 200 (NFR-07).

Tab "Ví mục đích" hiển thị mỗi ví thành một thẻ gồm biểu tượng, tên, loại, trạng thái "Đang sử dụng" và số tiền còn lại trong kỳ. Mỗi thẻ có các nút "Sửa mục đích", "Tạm ngưng", "Biểu tượng và màu" (U203) và "Xóa / lưu trữ ví" (U204).

![Trang Quản lý ví, tab Ví mục đích với các thẻ ví và nút thao tác (U202, U203)](../assets/prototype-wallet-purpose-list.png)

Nút "Tạo ví mục đích" mở hộp thoại nhập tên ví và chọn loại mục đích. Dòng lưu ý cho biết ví mới ở trạng thái đang sử dụng và chưa làm thay đổi ngân sách hay tài sản. Người dùng chọn "Lưu ví" hoặc "Hủy".

![Hộp thoại Tạo ví mục đích (U202)](../assets/prototype-wallet-purpose-create.png)

### Xóa ví (U204)

Khi chọn "Xóa / lưu trữ ví", hộp thoại "Xem trước thay đổi" nêu cách xử lý: ví chưa có giao dịch và số dư bằng 0 được xóa ngay; ví khác được lưu trữ 30 ngày, số dư bị loại khỏi tài sản, ngân sách được cấp lại theo ưu tiên, phân bổ tự động và lịch định kỳ liên quan được tắt hoặc gỡ ví. Hộp thoại so sánh tài sản, tiền đã dành và tiền chưa phân bổ trước và sau thay đổi, ví dụ tài sản giảm từ 3.955.000 đ xuống 3.035.000 đ. Người dùng chọn "Xác nhận thay đổi" hoặc "Hủy". Ví đang lưu trữ được xem ở tab "Ví lưu trữ", dùng cho khôi phục ví (U205).

![Hộp thoại Xem trước thay đổi khi xóa hoặc lưu trữ ví (U204)](../assets/prototype-wallet-archive-preview.png)

### Ghi nhận khoản chi thủ công (U206)

Nút "Ghi chi" trên trang "Ví" mở nhanh hộp thoại "Ghi chi" với hai tab "Thu" và "Chi". Ở tab "Chi", người dùng nhập số tiền, chọn ví nguồn, ngày giao dịch, mục đích và ghi chú tùy chọn. Khung cuối hộp thoại hiển thị số dư hiện tại và số dư dự kiến sau chi để người dùng kiểm tra trước khi chọn "Lưu khoản chi".

![Hộp thoại Ghi chi nhanh với số dư hiện tại và số dư dự kiến sau chi (U206)](../assets/prototype-wallet-quick-expense.png)

Biểu mẫu đầy đủ "Ghi chi thủ công" có thêm giờ giao dịch và cho chọn ví mục đích hoặc mục tiêu để dành. Các trường gồm loại giao dịch, số tiền, ví nguồn, mục đích hoặc mục tiêu, ngày giờ giao dịch và ghi chú tùy chọn, kèm số dư hiện tại và số dư dự kiến. Người dùng chọn "Lưu giao dịch" hoặc "Hủy".

![Biểu mẫu Ghi chi thủ công gồm ví nguồn, mục đích hoặc mục tiêu, ngày và giờ giao dịch (U206)](../assets/prototype-transaction-expense-form.png)

### Ghi nhận khoản thu thủ công (U207)

Biểu mẫu "Ghi thu thủ công" có bố cục giống biểu mẫu ghi chi, với loại giao dịch là "Thu": số tiền, ví nguồn nhận tiền, ngày giờ giao dịch và ghi chú tùy chọn, kèm số dư hiện tại và số dư dự kiến.

![Biểu mẫu Ghi thu thủ công (U207)](../assets/prototype-transaction-income-form.png)

### Chuyển tiền giữa các ví nguồn (U208)

Nút "Chuyển giữa ví" mở hộp thoại "Chuyển giữa hai ví thủ công", ứng với nhánh 1a của U208. Người dùng chọn ví chuyển và ví nhận (mỗi ví hiển thị kèm số dư), nhập số tiền, ngày, giờ chuyển và ghi chú. Dòng lưu ý nhắc hai phía cùng số tiền, tổng tài sản được bảo toàn và khoản chuyển không tính vào thu chi. Người dùng chọn "Xem trước chuyển tiền" để kiểm tra trước khi xác nhận, hoặc "Hủy".

![Hộp thoại Chuyển giữa hai ví thủ công (U208)](../assets/prototype-transaction-transfer-form.png)

### Liên kết ngân hàng hoặc ví điện tử (U209)

Nút "Liên kết ví mới" mở hộp thoại "Liên kết tài khoản mô phỏng". Bản mẫu chạy mô phỏng cục bộ với tài khoản mẫu xác định, không nhập mật khẩu và không kết nối ngân hàng thật. Người dùng nhập tên ví liên kết và chọn tài khoản mẫu, ví dụ "Ngân hàng A · 500.000 đ". Khung thông tin nêu số dư ban đầu lấy từ tài khoản mẫu và cho biết chỉ biến động phát sinh từ lúc liên kết mới được nhập. Người dùng chọn "Xem trước liên kết" hoặc "Hủy liên kết".

![Hộp thoại Liên kết tài khoản mô phỏng với tài khoản mẫu và số dư ban đầu (U209)](../assets/prototype-wallet-link-account.png)

### Phân loại giao dịch đã đồng bộ (U210)

Tab "Chờ phân loại" của trang "Quản lý ví" chứa các giao dịch đồng bộ chưa được phân loại. Ảnh dưới đây là trạng thái trống với thông báo "Không có giao dịch chờ phân loại."

![Tab Chờ phân loại ở trạng thái không có giao dịch (U210)](../assets/prototype-wallet-pending-classification.png)

### Chỉnh sửa và xóa giao dịch thủ công (U211)

Hộp thoại "Chỉnh sửa giao dịch" hiển thị sẵn dữ liệu của giao dịch thủ công đang chọn: loại giao dịch, ví nguồn, số tiền, mục đích hoặc mục tiêu, ngày giờ giao dịch và ghi chú. Người dùng sửa thông tin rồi chọn "Xem trước sửa giao dịch" để kiểm tra trước khi lưu, hoặc "Hủy". Nút "Xóa giao dịch" ở góc dưới bên trái dùng để xóa giao dịch.

![Hộp thoại Chỉnh sửa giao dịch với nút Xem trước sửa giao dịch và Xóa giao dịch (U211)](../assets/prototype-transaction-edit.png)

### Tra cứu lịch sử giao dịch (U212)

Tab "Giao dịch" của trang "Ví" hiển thị "Lịch sử giao dịch" theo khoảng ngày đang chọn (ví dụ "01/11/2026 – 11/11/2026 · Tất cả"), có ô "Tìm theo ghi chú..." với nút "Tìm" và nút "Lọc". Mỗi dòng nêu ghi chú kèm ví mục đích (ví dụ "Cơm trưa", "Ăn uống"), ví nguồn, ngày và số tiền. Khoản chi có mũi tên hướng lên và số tiền âm; khoản thu có mũi tên hướng xuống và số tiền dương.

![Tab Giao dịch với lịch sử giao dịch, ô tìm theo ghi chú và nút Lọc (U212)](../assets/prototype-transaction-history.png)
