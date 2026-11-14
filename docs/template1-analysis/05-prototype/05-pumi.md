## Trợ lý Pumi

Các màn hình dưới đây là bản mẫu giao diện của Trợ lý Pumi, đối chiếu với các use case tương ứng. Góc trên bên phải trang "Trợ lý Pumi" hiển thị số lượt đã dùng trong ngày, ví dụ "0/15 lượt hôm nay". Bản mẫu chưa tích hợp mô hình AI nên chưa minh họa phần Pumi trả lời phân tích biến động chi tiêu (U504) và gợi ý ngân sách (U505); các màn hình dưới đây thể hiện luồng nhập yêu cầu và các khung tải, chụp hóa đơn mô phỏng.

### Trang trò chuyện với Pumi (U502, U503, U505)

Khi chưa có hội thoại, trang hỏi "Bạn muốn kiểm tra điều gì?" và gợi ý ba câu mẫu ứng với ba nhóm yêu cầu: ghi giao dịch bằng câu tự nhiên ("Hôm nay chi 50.000 tiền mặt ăn trưa", U502), hỏi đáp số dư ("Ví Tiền mặt còn bao nhiêu?", U503) và gợi ý ngân sách ("Gợi ý ngân sách Ăn uống", U505). Ô nhập ở cuối trang có nút tải ảnh hóa đơn, nút chụp hóa đơn và nút "Gửi yêu cầu".

![Trang Trợ lý Pumi với các câu gợi ý và ô nhập yêu cầu (U502, U503, U505)](../assets/prototype-pumi-home.png)

### Ghi nhận giao dịch bằng tiếng Việt tự nhiên (U502)

Người dùng gõ câu như "Hôm nay chi 50.000 tiền mặt ăn trưa". Trong ví dụ, Pumi chưa xác định được duy nhất ví nguồn nên đề nghị chọn một ví Tiền mặt thủ công đang hoạt động và đưa nút "Nhập giao dịch thủ công". Nút này mở hộp thoại "Ghi chi" để người dùng tự kiểm tra và hoàn tất số tiền, ví nguồn, ngày giao dịch, mục đích và ghi chú, xem số dư dự kiến sau chi rồi chọn "Lưu khoản chi" hoặc "Hủy".

![Hộp thoại Ghi chi mở từ Pumi để người dùng hoàn tất khoản chi (U502)](../assets/prototype-pumi-expense-draft.png)

### Ghi nhận giao dịch từ ảnh hóa đơn (U501)

Nút tải ảnh trong ô nhập mở khung "Nhận diện mẫu từ ảnh hóa đơn". Người dùng tải ảnh JPG, PNG hoặc WebP tối đa 2 MB; ảnh chỉ được giữ trong phiên đang mở. Bản mẫu có sẵn hai hóa đơn mẫu ("Tải hóa đơn Quán cơm mẫu" và "Tải hóa đơn Sách mẫu"). Sau khi chọn ảnh, người dùng chọn "Nhận diện mẫu" hoặc "Hủy".

![Khung Nhận diện mẫu từ ảnh hóa đơn trong trang Trợ lý Pumi (U501)](../assets/prototype-pumi-receipt-upload.png)

### Ghi nhận giao dịch bằng chụp ảnh hóa đơn (U506)

Nút máy ảnh mở khung "Chụp hóa đơn · Mô phỏng". Bản mẫu dùng ảnh mẫu và không mở camera thật: người dùng đặt hóa đơn mẫu trong khung rồi chọn "Chụp", hoặc "Hủy". Liên kết "Mô phỏng từ chối / không camera" minh họa trường hợp người dùng từ chối quyền camera hoặc thiết bị không có camera.

![Khung Chụp hóa đơn mô phỏng trong trang Trợ lý Pumi (U506)](../assets/prototype-pumi-receipt-capture.png)
