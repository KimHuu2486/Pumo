### Kiến trúc tổng thể phần mềm

Hệ thống Pumo được tổ chức theo mô hình kiến trúc 3-Tier, phân chia rạch ròi giữa tầng trình diễn Web App và Mobile Web, tầng ứng dụng xử lý nghiệp vụ, tầng dữ liệu kết hợp bộ đệm phân tán Redis, cùng tầng tích hợp dịch vụ đối tác gồm Google AI, Google OAuth và Webhook ngân hàng.

#### Sơ đồ kiến trúc tổng thể

Sơ đồ dưới đây minh họa chi tiết cấu trúc phân tầng theo chiều dọc gồm các thành phần giao diện, cổng API Gateway, 5 phân hệ nghiệp vụ, cơ sở dữ liệu PostgreSQL, bộ nhớ đệm Redis và các dịch vụ tích hợp bên ngoài:

![Sơ đồ kiến trúc tổng thể Pumo](../assets/system-architecture.png)

#### Quy trình luân chuyển và điều phối của kiến trúc

Quy trình hoạt động tổng thể của kiến trúc được vận hành theo luồng khép kín từ lúc phát sinh yêu cầu đến khi phản hồi kết quả:

1. Tiếp nhận yêu cầu từ tầng Presentation: Người dùng thao tác trên Web App hoặc Mobile Web. Trình duyệt đóng gói dữ liệu thành các gói tin API Request chuẩn mực và gửi về máy chủ qua đường truyền bảo mật HTTPS.
2. Điều phối tập trung tại cổng Gateway: Backend API Gateway tiếp nhận toàn bộ các yêu cầu từ phía người dùng cũng như các tín hiệu Webhook từ đối tác bên ngoài. Tại đây, hệ thống thực hiện kiểm tra tính hợp lệ của gói tin, xác thực danh tính ban đầu, áp dụng cơ chế giới hạn tần suất yêu cầu và chuyển tiếp nội bộ qua cơ chế Dispatch tới đúng phân hệ nghiệp vụ phụ trách.
3. Xử lý nghiệp vụ tại các phân hệ chuyên trách: Tầng ứng dụng gồm năm phân hệ lõi là Authentication, Wallet & Transactions, Budget & Analytics, Schedule & Notifications và Pumi AI Assistant. Các phân hệ này hoạt động độc lập theo nguyên lý phân tách trách nhiệm nhưng liên kết chặt chẽ thông qua cơ chế tiêm phụ thuộc Dependency Injection để xử lý logic tài chính.
4. Tương tác tầng dữ liệu và bộ nhớ đệm: Trong quá trình xử lý, các phân hệ thực hiện các thao tác CRUD với PostgreSQL nhằm bảo đảm toàn vẹn giao dịch và tính nhất quán dữ liệu ACID. Đồng thời, hệ thống truy xuất Redis Cache để đọc và ghi các dữ liệu có tần suất truy cập cao như phiên đăng nhập, mã xác thực tạm thời và số dư đệm.
5. Giao tiếp với các dịch vụ bên ngoài: Đối với các tác vụ chuyên biệt, phân hệ nghiệp vụ sẽ gọi sang các đối tác ngoài. Authentication phân quyền qua Google OAuth, Pumi AI Assistant gửi yêu cầu OCR và NLP sang Google Gemini AI, còn các sự kiện biến động số dư thực tế từ ngân hàng được gửi trực tiếp vào Wallet & Transactions qua Webhook.
6. Hoàn tất chu trình và cập nhật giao diện: Backend API Gateway tổng hợp kết quả phản hồi từ các phân hệ, chuyển đổi sang định dạng JSON chuẩn và truyền ngược lại cho tầng trình diễn để cập nhật giao diện tức thì cho người dùng.

#### Bảng vai trò của các tầng và thành phần hạ tầng

| Tầng kiến trúc        | Thành phần                               | Công nghệ / Nền tảng                                       | Trách nhiệm chính trong hệ thống                                                                                                     |
| :-------------------- | :--------------------------------------- | :--------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| 1. Presentation Layer | Web App, Mobile Web                      | React 19, TypeScript 7, Tailwind CSS 4, Vite 8             | Kênh giao diện người dùng trên máy tính và trình duyệt di động responsive, hiển thị sổ thu chi và khung chat Pumi.                   |
| 2. Application Layer  | Backend API Gateway và 5 Modules         | C# 14, ASP.NET Core Web API .NET 10 LTS                    | Điểm vào duy nhất tiếp nhận request người dùng và Webhook ngân hàng, điều phối logic 5 phân hệ lõi qua Dependency Injection.         |
| 3. Data & Cache Layer | PostgreSQL và Redis Cache                | PostgreSQL 18, Redis In-Memory Cache 8                     | PostgreSQL lưu trữ bền vững dữ liệu quan hệ ACID. Redis lưu phiên đăng nhập tạm thời, mã OTP và bộ đệm số dư ví để truy vấn tức thì. |
| 4. External Services  | Google OAuth, Gemini AI, Banking Webhook | Google OAuth 2.0, Gemini 3 Flash API, Open Banking Webhook | Xác thực liên kết tài khoản, bóc tách hóa đơn bằng AI và tự động tiếp nhận biến động số dư thực tế từ ngân hàng hoặc ví điện tử.     |

#### Các pipeline xử lý nghiệp vụ chính

Hệ thống Pumo triển khai bốn pipeline xử lý tuần tự nhằm chuẩn hóa luồng dữ liệu và bảo đảm tính toàn vẹn của các giao dịch:

1. Pipeline tiếp nhận biến động số dư tự động qua Webhook:
   - Giai đoạn 1 Tiếp nhận sự kiện: Cổng Backend API Gateway bắt tín hiệu Webhook Event từ hệ thống ngân hàng hoặc ví điện tử, kiểm tra chữ ký số để xác thực nguồn gốc tin cậy.
   - Giai đoạn 2 Định tuyến dữ liệu: Gateway chuyển dữ liệu thô gồm số tiền, thời gian thực và nội dung chuyển khoản đến phân hệ Wallet & Transactions.
   - Giai đoạn 3 Cập nhật bộ đệm và hàng đợi: Phân hệ cập nhật ngay số dư mới nhất vào Redis Cache và tạo một bản ghi biến động đưa vào hàng đợi chờ người dùng phân loại mục đích chi tiêu một chạm.
   - Giai đoạn 4 Lưu trữ bền vững: Hệ thống ghi nhận vĩnh viễn biến động tài chính vào cơ sở dữ liệu PostgreSQL bảo đảm nguyên tắc bất biến của sổ phụ ngân hàng.

2. Pipeline bóc tách hóa đơn và nhập liệu thông minh qua AI:
   - Giai đoạn 1 Thu nhận đầu vào: Người dùng chụp ảnh hóa đơn thanh toán hoặc nhập câu mô tả chi tiêu bằng ngôn ngữ tự nhiên trên giao diện Web App hoặc Mobile Web.
   - Giai đoạn 2 Gửi yêu cầu phân tích: Dữ liệu được gửi qua API Request đến Backend API Gateway và chuyển tới phân hệ Pumi AI Assistant.
   - Giai đoạn 3 Trích xuất thông minh: Pumi AI Assistant gọi dịch vụ Google Gemini AI thực hiện OCR nhận diện ký tự trên ảnh và áp dụng mô hình ngôn ngữ NLP để trích xuất số tiền, ngày giờ, địa điểm cùng danh mục chi tiêu tương ứng.
   - Giai đoạn 4 Tạo giao dịch nháp: Kết quả trích xuất được phản hồi về giao diện dưới dạng giao dịch nháp để người dùng rà soát, chỉnh sửa nếu cần.
   - Giai đoạn 5 Ghi sổ chính thức: Sau khi người dùng xác nhận, phân hệ Wallet & Transactions mới thực hiện ghi sổ chính thức vào PostgreSQL và điều chỉnh số dư ví liên quan.

3. Pipeline xác thực và quản lý phiên người dùng:
   - Giai đoạn 1 Gửi yêu cầu đăng nhập: Người dùng đăng nhập bằng tài khoản mật khẩu hoặc chọn liên kết thông qua Google OAuth.
   - Giai đoạn 2 Xác minh danh tính: Phân hệ Authentication đối chiếu thông tin tài khoản trong PostgreSQL hoặc kiểm tra mã ủy quyền OAuth 2.0 từ Google.
   - Giai đoạn 3 Cấp phát mã truy cập và lưu phiên: Hệ thống sinh chuỗi mã xác thực JSON Web Token, đồng thời lưu trữ phiên làm việc và mã OTP với thời gian sống TTL tương ứng vào Redis Cache.
   - Giai đoạn 4 Phản hồi quyền truy cập: Trình duyệt nhận mã token để đính kèm vào phần tiêu đề của mọi API Request trong các phiên làm việc tiếp theo.

4. Pipeline kiểm soát ngân sách và cảnh báo chi tiêu:
   - Giai đoạn 1 Phát sinh chi tiêu: Khi một giao dịch chi tiêu mới được phân hệ Wallet & Transactions ghi nhận thành công.
   - Giai đoạn 2 Đối soát hạn mức: Phân hệ Budget & Analytics tự động tổng hợp số tiền đã chi trong chu kỳ và so sánh với hạn mức ngân sách được thiết lập trước đó.
   - Giai đoạn 3 Kích hoạt cảnh báo: Nếu mức chi vượt qua ngưỡng an toàn, phân hệ Schedule & Notifications lập tức gửi thông báo cảnh báo trực tiếp lên giao diện người dùng.
   - Giai đoạn 4 Đồng bộ báo cáo: Hệ thống tính toán lại biểu đồ phân bổ dòng tiền và lưu bộ đệm số liệu thống kê vào Redis để tối ưu tốc độ tải trang Dashboard.
