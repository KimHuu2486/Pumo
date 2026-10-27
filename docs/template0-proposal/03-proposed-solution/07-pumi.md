#### Trợ lý Pumi — OCR, NLP và chatbot

Pumi được đề xuất để hỗ trợ người dùng ghi chép thu chi từ ảnh hóa đơn hoặc câu mô tả tiếng Việt, đồng thời trả lời các câu hỏi về ví, giao dịch và ngân sách.

**Bảng câu chuyện người dùng phân hệ Trợ lý Pumi:**

| STT | Nhu cầu (User Story: Là..., Tôi muốn..., Để...)                                                                                           | Yêu cầu (Chức năng tương ứng)        |
| :-: | :---------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------- |
|  1  | Là người dùng, tôi muốn tạo giao dịch từ ảnh hóa đơn để giảm thao tác nhập thông tin.                                                     | Tạo giao dịch từ ảnh hóa đơn         |
|  2  | Là người dùng, tôi muốn tạo giao dịch bằng một câu tiếng Việt tự nhiên và được gợi ý ví mục đích phù hợp để ghi chép thu chi nhanh chóng. | Tạo giao dịch bằng ngôn ngữ tự nhiên |
|  3  | Là người dùng, tôi muốn kiểm tra và chỉnh sửa thông tin được nhận diện trước khi ghi nhận giao dịch để tránh sai sót.                     | Kiểm tra và xác nhận giao dịch nháp  |
|  4  | Là người dùng, tôi muốn hỏi Pumi về số dư các ví để nhanh chóng nắm được tình hình tài chính.                                             | Tra cứu thông tin ví                 |
|  5  | Là người dùng, tôi muốn hỏi về các khoản thu chi trong một khoảng thời gian để biết tiền của mình đã được sử dụng như thế nào.            | Tra cứu và tổng hợp thu chi          |
|  6  | Là người dùng, tôi muốn biết những khoản nào khiến chi tiêu tăng hoặc giảm so với tháng trước để điều chỉnh thói quen chi tiêu.           | Phân tích biến động chi tiêu         |
|  7  | Là người dùng, tôi muốn được gợi ý điều chỉnh ngân sách khi một ví mục đích sắp hết tiền để cân đối chi tiêu.                             | Gợi ý điều chỉnh ngân sách           |

**Danh mục các chức năng chi tiết:**

- **Tạo giao dịch từ ảnh hóa đơn:** Cho phép tải ảnh hóa đơn, nhận diện nội dung bằng OCR và trích xuất tổng số tiền, ngày giao dịch, nơi bán để điền vào giao dịch nháp. Nếu không đọc được ảnh, thông báo cho người dùng; nếu thông tin còn thiếu hoặc chưa rõ, chỉ ra nội dung cần bổ sung hoặc sửa lại trong bản nháp.
- **Tạo giao dịch bằng ngôn ngữ tự nhiên:** Sử dụng NLP để nhận diện khoản thu hoặc chi, số tiền, nội dung, ngày giao dịch và ví nguồn nếu có trong câu tiếng Việt, rồi điền vào giao dịch nháp. Gợi ý ví mục đích trong các ví của người dùng dựa trên nội dung giao dịch và cho phép chọn lại. Nếu câu nhập không phân tích được hoặc chưa rõ nghĩa, yêu cầu người dùng làm rõ; nếu có nhiều ví mục đích phù hợp, đưa ra các lựa chọn để người dùng quyết định.
- **Kiểm tra và xác nhận giao dịch nháp:** Cho phép người dùng kiểm tra, chỉnh sửa, xác nhận hoặc hủy thông tin đã nhận diện. Khi giao dịch hợp lệ và được xác nhận, cập nhật số dư ví nguồn và phần phân bổ còn lại của ví mục đích theo loại giao dịch.
- **Tra cứu thông tin ví:** Trả lời câu hỏi về số dư ví nguồn và số tiền còn lại trong ví mục đích, nêu rõ tên ví và số tiền tương ứng.
- **Tra cứu và tổng hợp thu chi:** Hỗ trợ hỏi đáp và tổng hợp giao dịch theo thời gian, ví mục đích hoặc ví nguồn. Câu trả lời nêu rõ khoảng thời gian được thống kê; nếu câu hỏi chưa đủ rõ để truy vấn, Pumi hỏi lại người dùng.
- **Phân tích biến động chi tiêu:** Dựa trên số liệu backend cung cấp, chỉ ra các khoản hoặc nhóm chi tiêu đóng góp vào mức tăng, giảm giữa hai kỳ và nêu rõ khoảng thời gian so sánh. Nếu kỳ trước không có chi tiêu hoặc thiếu dữ liệu, thông báo thay vì đưa ra tỷ lệ biến động không có cơ sở.
- **Gợi ý điều chỉnh ngân sách:** Đề xuất điều chỉnh phân bổ dựa trên số tiền còn lại, mức sử dụng ngân sách và dữ liệu chi tiêu để người dùng cân nhắc cân đối ngân sách.

**Các quy định và ràng buộc nghiệp vụ liên quan:**

1. **Xác nhận trước khi ghi sổ:** Thông tin từ OCR và NLP chỉ tạo giao dịch nháp. Chỉ ghi nhận giao dịch và thay đổi số dư khi dữ liệu đáp ứng các quy định của chức năng giao dịch và người dùng xác nhận; bản nháp chưa xác nhận hoặc đã hủy không làm thay đổi số dư.
2. **Quyền lựa chọn ví:** Người dùng được kiểm tra và chọn lại ví mục đích được gợi ý. Khi có nhiều ví phù hợp, Pumi không tự chọn thay người dùng.
3. **Số liệu có căn cứ:** Pumi sử dụng kết quả truy vấn và tính toán từ backend để trả lời bằng ngôn ngữ tự nhiên. Khi thiếu dữ liệu hoặc truy vấn thất bại, phải thông báo cho người dùng, không tự tạo số liệu thay thế.
4. **Giới hạn quyền truy cập:** Backend kiểm tra quyền truy cập trước khi cung cấp dữ liệu cho Pumi. Trợ lý chỉ sử dụng dữ liệu mà người dùng hiện tại có quyền truy cập; nội dung câu hỏi không làm thay đổi phạm vi quyền này.
5. **Gợi ý ngân sách cần được xác nhận:** Pumi chỉ đưa ra gợi ý điều chỉnh phân bổ. Việc thay đổi được thực hiện qua chức năng quản lý ngân sách sau khi người dùng xác nhận.

---

