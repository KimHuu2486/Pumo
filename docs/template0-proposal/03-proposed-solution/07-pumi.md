### Trợ lý Pumi — OCR, NLP và chatbot

Pumi hỗ trợ người dùng ghi chép thu chi từ ảnh hóa đơn hoặc câu mô tả tiếng Việt, đồng thời trả lời các câu hỏi về ví, giao dịch và ngân sách. Các chức năng dưới đây là đề xuất để nhóm rà soát và thống nhất phạm vi phát triển.

**Bảng. Nhu cầu và yêu cầu chức năng của trợ lý Pumi**

| STT | Nhu cầu | Yêu cầu |
|---|---|---|
| 1 | Là người dùng, tôi muốn tải ảnh hóa đơn để giảm thao tác nhập thông tin giao dịch. | Cho phép tải ảnh hóa đơn để hệ thống nhận diện nội dung bằng OCR. |
| 2 | Là người dùng, tôi muốn các thông tin trên hóa đơn được điền sẵn để tiết kiệm thời gian ghi chép. | Trích xuất tổng số tiền, ngày giao dịch và nơi bán từ nội dung hóa đơn để điền vào giao dịch nháp. |
| 3 | Là người dùng, tôi muốn ghi lại khoản thu chi bằng một câu tiếng Việt tự nhiên để thao tác nhanh chóng. | Cho phép nhập mô tả giao dịch bằng ngôn ngữ tự nhiên và sử dụng NLP để phân tích nội dung. |
| 4 | Là người dùng, tôi muốn hệ thống tự xác định thông tin giao dịch từ câu mô tả để không phải điền từng trường. | Nhận diện khoản thu hoặc chi, số tiền, nội dung, ngày giao dịch và ví nguồn nếu có trong câu nhập, điền các thông tin nhận diện được vào giao dịch nháp. |
| 5 | Là người dùng, tôi muốn được gợi ý ví mục đích phù hợp để dễ ghi chép khoản chi tiêu. | Đề xuất ví mục đích trong các ví của người dùng dựa trên nội dung giao dịch, cho phép người dùng chọn lại. |
| 6 | Là người dùng, tôi muốn kiểm tra và chỉnh sửa thông tin được nhận diện trước khi ghi nhận giao dịch để tránh sai sót. | Cho phép chỉnh sửa, xác nhận hoặc hủy giao dịch nháp. Chỉ ghi nhận khi dữ liệu đáp ứng các quy định của chức năng giao dịch và người dùng xác nhận, cập nhật số dư ví nguồn và phần phân bổ còn lại của ví mục đích theo loại giao dịch. |
| 7 | Là người dùng, tôi muốn biết thông tin nào chưa được nhận diện rõ để có thể bổ sung hoặc sửa lại. | Thông báo khi không đọc được ảnh, không phân tích được câu nhập hoặc còn thiếu thông tin cần thiết. Nếu ngày giao dịch, loại giao dịch hoặc ví chưa rõ, yêu cầu người dùng bổ sung hoặc chọn lại trước khi xác nhận, không tự chọn ví khi có nhiều ví phù hợp. |
| 8 | Là người dùng, tôi muốn hỏi Pumi về số dư các ví để nhanh chóng nắm được tình hình tài chính. | Cho phép hỏi số dư ví nguồn và số tiền còn lại trong ví mục đích, câu trả lời nêu rõ tên ví và số tiền tương ứng. |
| 9 | Là người dùng, tôi muốn hỏi về các khoản thu chi trong một khoảng thời gian để biết tiền của mình đã được sử dụng như thế nào. | Hỗ trợ hỏi đáp và tổng hợp giao dịch theo thời gian, danh mục hoặc ví. Câu trả lời nêu rõ khoảng thời gian được thống kê, nếu câu hỏi chưa đủ rõ để truy vấn, Pumi hỏi lại người dùng. |
| 10 | Là người dùng, tôi muốn biết những khoản nào khiến chi tiêu tăng hoặc giảm so với tháng trước để điều chỉnh thói quen chi tiêu. | Dựa trên số liệu backend cung cấp, chỉ ra các khoản hoặc nhóm chi tiêu đóng góp vào mức tăng, giảm giữa hai kỳ. Nêu rõ khoảng thời gian so sánh, nếu kỳ trước không có chi tiêu hoặc thiếu dữ liệu, thông báo thay vì đưa ra tỷ lệ biến động không có cơ sở. |
| 11 | Là người dùng, tôi muốn được gợi ý điều chỉnh ngân sách khi một ví mục đích sắp hết tiền để cân đối chi tiêu. | Đề xuất điều chỉnh phân bổ dựa trên số tiền còn lại, mức sử dụng ngân sách và dữ liệu chi tiêu. Pumi chỉ đưa ra gợi ý, việc thay đổi phân bổ được thực hiện qua chức năng quản lý ngân sách sau khi người dùng xác nhận. |
| 12 | Là người dùng, tôi muốn câu trả lời dựa trên số liệu tài chính của mình để có thể kiểm tra và đối chiếu. | Backend truy vấn và tính toán số liệu, Pumi sử dụng kết quả để trả lời bằng ngôn ngữ tự nhiên. Khi thiếu dữ liệu hoặc truy vấn thất bại, thông báo cho người dùng, không tự tạo số liệu thay thế. |

Backend kiểm tra quyền truy cập trước khi cung cấp dữ liệu cho Pumi. Trợ lý chỉ được sử dụng dữ liệu mà người dùng hiện tại có quyền truy cập, nội dung câu hỏi không làm thay đổi phạm vi quyền này.
