# Phát biểu bài toán sơ lược

## Nghiệp vụ và phát biểu bài toán sơ lược

Trong đời sống hằng ngày, học sinh, sinh viên, người đi làm trẻ và các cá nhân đều có nhu cầu ghi chép, theo dõi và thống kê chi tiêu để kiểm soát dòng tiền sinh hoạt. Tuy nhiên, trên thực tế, thói quen quản lý tài chính cá nhân của phần lớn người dùng thường bị bỏ dở giữa chừng do hai rào cản chính:

- **Tốn nhiều thời gian cho việc ghi chép thủ công:** Sau mỗi giao dịch nhỏ lẻ hằng ngày, người dùng phải tự mở ứng dụng, nhập số tiền, chọn danh mục và ghi chú qua nhiều bước lặp đi lặp lại. Sự rườm rà này dễ gây tâm lý ngại ghi chép và làm đứt quãng quá trình theo dõi thu chi.
- **Dòng tiền bị phân tán ở quá nhiều nguồn:** Tiền thực tế của người dùng thường nằm rải rác ở nhiều nơi như tiền mặt, các tài khoản ngân hàng và ví điện tử (MoMo, ZaloPay...), đồng thời tiền chi tiêu hằng ngày lại để chung với các khoản cố định (tiền nhà, hóa đơn, học phí). Điều này khiến người dùng khó nắm bắt được dòng tiền ra vào tổng thể.

Từ thực tế đó, **Pumo** được xây dựng như một hệ thống phần mềm quản lý tài chính cá nhân tích hợp trí tuệ nhân tạo (AI), giải quyết bài toán ghi chép và thống kê chi tiêu hằng ngày thông qua các nghiệp vụ cốt lõi:

- **Quản lý ví theo nguồn tiền và mục đích sử dụng:** Theo dõi song song số dư thực tế tại các nơi cất giữ tiền (_Ví nguồn_) và hạn mức chi tiêu dành cho từng nhu cầu (_Ví mục đích_), hỗ trợ cả ví ghi chép thủ công lẫn ví liên kết nhận biến động tự động.
- **Ghi nhận giao dịch thu chi thông minh:** Hỗ trợ ghi chép các khoản thu, chi, chuyển tiền nội bộ nhanh chóng thông qua nhập liệu truyền thống, đồng bộ biến động số dư hoặc bóc tách tự động bằng trợ lý AI **Pumi** (từ ảnh hóa đơn và câu tiếng Việt tự nhiên) kèm bước người dùng xác nhận trước khi ghi sổ.
- **Quản lý ngân sách, lịch định kỳ và thống kê tài chính:** Thiết lập kế hoạch ngân sách theo chu kỳ, nhắc hẹn các khoản thu/chi định kỳ, cảnh báo khi chi tiêu chạm ngưỡng giới hạn và cung cấp biểu đồ thống kê, phân tích biến động thu chi trực quan.

## Mục tiêu hướng tới của sản phẩm

Nhằm giúp người dùng duy trì thói quen quản lý tài chính bền vững mà không bị gián đoạn, **Pumo** hướng tới châm ngôn cốt lõi **“Linh hoạt – Nhanh chóng – Tiện lợi”** với các mục tiêu cụ thể:

- **Linh hoạt:** Đáp ứng khả năng quản lý đa nguồn tiền (tiền mặt, ngân hàng, ví điện tử) và thói quen quản lý của từng cá nhân; cho phép người dùng chủ động tùy chỉnh danh mục, thiết lập chu kỳ ngân sách và điều chuyển hạn mức giữa các mục đích chi tiêu khi nhu cầu thực tế thay đổi.
- **Nhanh chóng:** Tối giản hóa thao tác nhập liệu hằng ngày thông qua tự động hóa nhận diện hóa đơn (OCR), xử lý ngôn ngữ tự nhiên tiếng Việt (NLP) và duyệt nhanh biến động số dư, giúp việc ghi chép mỗi giao dịch chỉ mất vài giây.
- **Tiện lợi:** Tập trung toàn bộ thông tin tài sản, ngân sách, lịch nhắc hẹn và báo cáo thống kê trên một giao diện Web trực quan; hỗ trợ người dùng tra cứu số liệu và nhận gợi ý cân đối chi tiêu mọi lúc, mọi nơi cùng trợ lý ảo **Pumi**.

## Môi trường cài đặt và các ràng buộc về thiết kế, triển khai

Ở mức độ tổng quan, hệ thống **Pumo** dự kiến cài đặt và phát triển với môi trường hoạt động, công nghệ sử dụng và các ràng buộc sơ lược như sau:

| Hạng mục                         | Công nghệ dự kiến sử dụng và ràng buộc sơ lược                                                                                                                                                    |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Môi trường Client**            | Trình duyệt Web chuẩn **HTML5, CSS3, ES6+** (Chrome, Edge, Firefox, Safari) trên Desktop & Mobile (**Responsive Web**); định hướng mở rộng **React Native**.                                      |
| **Môi trường Server & Cài đặt**  | Triển khai trên **Linux Server / Cloud**; đóng gói và cài đặt qua **Docker / Docker Compose**, sử dụng **Nginx** làm Reverse Proxy hỗ trợ **HTTPS/TLS**.                                          |
| **Frontend**                     | Dự kiến sử dụng **React**, **TypeScript**, **Tailwind CSS** và **Vite**.                                                                                                                          |
| **Backend Core**                 | Dự kiến sử dụng **ASP.NET Core (C#)** xây dựng các dịch vụ nghiệp vụ chuẩn **RESTful API**, kết hợp hàng đợi **RabbitMQ**.                                                                        |
| **AI Service (Trợ lý Pumi)**     | Dự kiến sử dụng **Python (FastAPI / Flask)** tích hợp **Google Gemini API** cho xử lý OCR hóa đơn, NLP tiếng Việt và hỏi đáp.                                                                     |
| **Cơ sở dữ liệu & Lưu trữ**      | Dự kiến sử dụng **PostgreSQL** làm cơ sở dữ liệu chính và **Redis** làm bộ nhớ đệm (Cache) / lưu trạng thái tạm.                                                                                  |
| **Ràng buộc thiết kế & An toàn** | Kiến trúc phân tầng và chia mô-đun rõ ràng; xác thực qua **JWT** và **Google OAuth 2.0**; giao dịch từ AI bắt buộc qua bước người dùng xác nhận; quản lý mã nguồn và tài liệu qua **Git/GitHub**. |
