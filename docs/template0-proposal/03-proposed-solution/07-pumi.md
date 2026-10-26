### Trợ lý Pumi — OCR, NLP và chatbot

Pumi hỗ trợ người dùng ghi chép thu chi từ ảnh hóa đơn hoặc câu mô tả tiếng Việt, đồng thời trả lời các câu hỏi về ví, giao dịch và ngân sách.

**Bảng. Nhu cầu và yêu cầu chức năng của trợ lý Pumi**

| STT | Nhu cầu                                                                                                                                   | Yêu cầu                                                                                                                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Là người dùng, tôi muốn tạo giao dịch từ ảnh hóa đơn để giảm thao tác nhập thông tin.                                                     | Cho phép tải ảnh hóa đơn, nhận diện nội dung bằng OCR và trích xuất tổng số tiền, ngày giao dịch, nơi bán để điền vào giao dịch nháp.                                                                                                                                              |
| 2   | Là người dùng, tôi muốn tạo giao dịch bằng một câu tiếng Việt tự nhiên và được gợi ý ví mục đích phù hợp để ghi chép thu chi nhanh chóng. | Sử dụng NLP để nhận diện khoản thu hoặc chi, số tiền, nội dung, ngày giao dịch và ví nguồn nếu có trong câu nhập, điền các thông tin nhận diện được vào giao dịch nháp. Đề xuất ví mục đích trong các ví của người dùng dựa trên nội dung giao dịch, cho phép người dùng chọn lại. |
| 3   | Là người dùng, tôi muốn kiểm tra và chỉnh sửa thông tin được nhận diện trước khi ghi nhận giao dịch để tránh sai sót.                     | Cho phép chỉnh sửa, xác nhận hoặc hủy giao dịch nháp. Chỉ ghi nhận khi dữ liệu đáp ứng các quy định của chức năng giao dịch và người dùng xác nhận, cập nhật số dư ví nguồn và phần phân bổ còn lại của ví mục đích theo loại giao dịch.                                           |
| 4   | Là người dùng, tôi muốn hỏi Pumi về số dư các ví để nhanh chóng nắm được tình hình tài chính.                                             | Cho phép hỏi số dư ví nguồn và số tiền còn lại trong ví mục đích, câu trả lời nêu rõ tên ví và số tiền tương ứng.                                                                                                                                                                  |
| 5   | Là người dùng, tôi muốn hỏi về các khoản thu chi trong một khoảng thời gian để biết tiền của mình đã được sử dụng như thế nào.            | Hỗ trợ hỏi đáp và tổng hợp giao dịch theo thời gian, ví mục đích hoặc ví nguồn. Câu trả lời nêu rõ khoảng thời gian được thống kê, nếu câu hỏi chưa đủ rõ để truy vấn, Pumi hỏi lại người dùng.                                                                                    |
| 6   | Là người dùng, tôi muốn biết những khoản nào khiến chi tiêu tăng hoặc giảm so với tháng trước để điều chỉnh thói quen chi tiêu.           | Dựa trên số liệu backend cung cấp, chỉ ra các khoản hoặc nhóm chi tiêu đóng góp vào mức tăng, giảm giữa hai kỳ. Nêu rõ khoảng thời gian so sánh, nếu kỳ trước không có chi tiêu hoặc thiếu dữ liệu, thông báo thay vì đưa ra tỷ lệ biến động không có cơ sở.                       |
| 7   | Là người dùng, tôi muốn được gợi ý điều chỉnh ngân sách khi một ví mục đích sắp hết tiền để cân đối chi tiêu.                             | Đề xuất điều chỉnh phân bổ dựa trên số tiền còn lại, mức sử dụng ngân sách và dữ liệu chi tiêu. Pumi chỉ đưa ra gợi ý, việc thay đổi phân bổ được thực hiện qua chức năng quản lý ngân sách sau khi người dùng xác nhận.                                                           |

**Tiêu chí chấp nhận (AC) và các trường hợp ngoại lệ**

- **Story 1 — Tạo giao dịch từ hóa đơn:** Nếu không đọc được ảnh, thông báo cho người dùng. Nếu thông tin trích xuất còn thiếu hoặc chưa rõ, chỉ ra thông tin cần bổ sung hoặc sửa lại trong giao dịch nháp.
- **Story 2 — Tạo giao dịch bằng ngôn ngữ tự nhiên:** Nếu không phân tích được câu nhập hoặc câu chưa rõ nghĩa, thông báo và yêu cầu người dùng làm rõ. Nếu có nhiều ví mục đích phù hợp, đưa ra gợi ý để người dùng chọn, không tự chọn thay người dùng.

**Ràng buộc hệ thống**

Pumi sử dụng kết quả truy vấn và tính toán từ backend để trả lời bằng ngôn ngữ tự nhiên. Ràng buộc chống bịa số liệu áp dụng chung cho toàn bộ chức năng chatbot: khi thiếu dữ liệu hoặc truy vấn thất bại, Pumi phải thông báo cho người dùng, không tự tạo số liệu thay thế.

Backend kiểm tra quyền truy cập trước khi cung cấp dữ liệu cho Pumi. Trợ lý chỉ được sử dụng dữ liệu mà người dùng hiện tại có quyền truy cập, nội dung câu hỏi không làm thay đổi phạm vi quyền này.
