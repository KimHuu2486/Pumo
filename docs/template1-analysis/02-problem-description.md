# Mô tả bài toán

## Bối cảnh nghiệp vụ

Học sinh, sinh viên và người đi làm trẻ thường giữ tiền ở nhiều nơi cùng lúc: tiền mặt, tài khoản ngân hàng và ví điện tử. Tiền chi tiêu hằng ngày lại nằm chung với tiền dành cho các khoản cố định như tiền nhà, học phí, hóa đơn, nên người dùng khó biết mình còn bao nhiêu tiền thật sự được tiêu. Các ứng dụng sổ thu chi hiện có giúp ghi chép, nhưng mỗi khoản chi nhỏ đều phải nhập tay qua nhiều bước, khiến phần lớn người dùng bỏ dở sau một thời gian.

Nhóm 9 xây dựng Pumo, một ứng dụng Web quản lý tài chính cá nhân có trợ lý AI tên Pumi. Pumo theo dõi riêng tiền thực tế ở từng nơi cất giữ (ví nguồn) và mục đích sử dụng của từng khoản tiền (ví mục đích). Ví nguồn có thể ghi chép thủ công hoặc liên kết với ngân hàng, ví điện tử để nhận biến động số dư tự động. Để giảm thời gian nhập liệu, Pumi tạo giao dịch nháp từ ảnh hóa đơn hoặc từ một câu tiếng Việt như "trưa nay ăn phở 45 nghìn tiền mặt"; giao dịch chỉ được ghi sổ sau khi người dùng xác nhận.

## Mục tiêu và phạm vi hệ thống

Pumo hướng tới ba mục tiêu: quản lý được nhiều nguồn tiền trên cùng một ứng dụng, ghi một giao dịch chỉ trong vài thao tác, và cho người dùng thấy ngay số tiền còn lại theo từng mục đích. Phạm vi hệ thống gồm năm nhóm chức năng:

1. Quản lý tài khoản và xác thực: đăng ký bằng email có mã OTP hoặc đăng nhập bằng Google, khôi phục và đổi mật khẩu, quản lý hồ sơ. Mod làm việc trên Mod Portal để khóa, mở khóa tài khoản và xử lý cảnh báo hành vi bất thường, không xem được dữ liệu tài chính của người dùng.
2. Quản lý ví và giao dịch: quản lý ví nguồn và ví mục đích; ghi khoản chi, khoản thu, chuyển tiền giữa các ví nguồn; liên kết ngân hàng, ví điện tử qua SePay và phân loại giao dịch đồng bộ; tra cứu lịch sử giao dịch.
3. Quản lý ngân sách và thống kê: lập ngân sách theo tuần hoặc tháng, phân bổ hạn mức cho từng ví mục đích, quản lý mục tiêu để dành, cảnh báo khi chi tiêu chạm 80% hoặc vượt hạn mức, xem tổng quan và báo cáo thu chi.
4. Lịch định kỳ và thông báo: khai báo các khoản thu chi lặp lại, theo dõi kỳ đến hạn và quá hạn, xác nhận hoặc bỏ qua từng kỳ, xem và xử lý thông báo.
5. Trợ lý Pumi: tạo giao dịch từ ảnh hóa đơn hoặc câu tiếng Việt, trả lời câu hỏi về ví và thu chi, phân tích biến động chi tiêu và gợi ý điều chỉnh ngân sách.

## Môi trường hoạt động

Pumo hoạt động theo mô hình Client-Server trên nền tảng Web.

- Phía người dùng: trình duyệt hỗ trợ HTML5, CSS3 và JavaScript ES6+ (Google Chrome, Microsoft Edge, Mozilla Firefox, Safari) trên máy tính và điện thoại; giao diện tự co giãn theo kích thước màn hình. Chức năng chụp hóa đơn cần thiết bị có camera.
- Phía máy chủ: backend chạy trên .NET 10, đóng gói bằng Docker hoặc Docker Compose và triển khai trên Linux Server hoặc môi trường Cloud. Reverse proxy hỗ trợ HTTPS/TLS đứng trước backend. Hệ thống kết nối tới SePay (biến động số dư ngân hàng, ví điện tử), Google Gemini API (xử lý AI cho Pumi), Google OAuth 2.0 (đăng nhập Google) và dịch vụ email (gửi mã OTP).

## Ràng buộc thiết kế và triển khai

| STT | Thành phần         | Công nghệ và ràng buộc                                                                                                                                                                                                                                             |
| :-: | :----------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|  1  | Frontend           | React, TypeScript, Vite và Tailwind CSS.                                                                                                                                                                                                                           |
|  2  | Backend            | ASP.NET Core Web API (C#) trên .NET 10, cung cấp RESTful API; kiến trúc phân tầng, chia mô-đun theo năm nhóm chức năng.                                                                                                                                            |
|  3  | Cơ sở dữ liệu      | PostgreSQL 18, truy cập qua Entity Framework Core và Npgsql; sao lưu ít nhất mỗi ngày một lần.                                                                                                                                                                     |
|  4  | Dịch vụ AI         | Module Pumi dự kiến gọi một dịch vụ Python tích hợp Google Gemini API. Giao dịch do AI nhận diện bắt buộc qua bước người dùng xác nhận.                                                                                                                            |
|  5  | Tích hợp ngân hàng | Kết nối qua SePay; chỉ hỗ trợ ngân hàng, ví điện tử nằm trong danh sách SePay công bố. Pumo không sửa số tiền hay xóa dữ liệu gốc từ ngân hàng.                                                                                                                    |
|  6  | Bảo mật            | Xác thực bằng JWT và Google OAuth 2.0; mật khẩu lưu bằng hàm băm có salt; dữ liệu truyền qua HTTPS/TLS; mỗi người dùng chỉ truy cập dữ liệu của tài khoản mình.                                                                                                    |
|  7  | Chuẩn và quy tắc   | Mã TypeScript theo cấu hình ESLint và Prettier của dự án. Mã nguồn và tài liệu quản lý bằng Git/GitHub, commit theo Conventional Commits (`<type>(<scope>): <mô tả>`). Tài liệu theo biểu mẫu của Bộ môn Công nghệ phần mềm, soạn bằng Markdown và xuất HTML, PDF. |
