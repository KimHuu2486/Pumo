### Kiến trúc tổng thể phần mềm

Hệ thống Pumo áp dụng mô hình To-Be Architecture kết hợp 3-Tier với phong cách Modular Monolith và External Integrations. Thiết kế này phân tách rõ ràng giữa Presentation Tier trên trình duyệt, Application Tier xử lý logic nghiệp vụ và Data Tier lưu trữ dữ liệu, kết hợp các External Services bên ngoài nhằm đáp ứng nghiệp vụ quản lý tài chính cá nhân một cách gọn nhẹ và hiệu quả.

#### Sơ đồ kiến trúc tổng thể

Sơ đồ dưới đây minh họa kiến trúc mục tiêu của Pumo gồm Responsive Web App, Backend REST API cùng Middleware điều phối 6 module nghiệp vụ và Background Scheduler, Data Tier lưu trữ dữ liệu và Redis Cache, cùng các dịch vụ tích hợp bên ngoài:

![Sơ đồ kiến trúc tổng thể Pumo](../assets/system-architecture.png)

#### Quy trình luân chuyển và điều phối của kiến trúc

Quy trình xử lý của hệ thống Pumo diễn ra tuần tự qua các tầng như sau:

1. Client Request: Người dùng tương tác trên Responsive Web App gồm Web App trên máy tính và Mobile Web trên điện thoại. Client gửi các REST API request kèm token xác thực đến backend qua giao thức HTTPS.
2. API Gateway và Middleware: Backend REST API tiếp nhận tập trung mọi request. Tầng Middleware thực hiện định tuyến routing, xác thực JWT, kiểm tra quyền truy cập và chuyển tiếp request đến module nghiệp vụ tương ứng.
3. Banking Integration: Khi tài khoản ngân hàng liên kết có biến động số dư, Banking Provider gửi Webhook về hệ thống hoặc backend kích hoạt sync định kỳ. Module kiểm tra dữ liệu, lọc bỏ các giao dịch trùng lặp và chuyển dữ liệu sang module Wallet & Transactions.
4. Business Logic và cơ chế Ví Kép: Sáu module nghiệp vụ hoạt động trong cùng mô hình Modular Monolith và giao tiếp nội bộ trực tiếp. Module Wallet & Transactions xử lý nghiệp vụ Ví Kép của Pumo bằng cách trừ tiền tại Source Wallet và cập nhật hạn mức chi tiêu tại Target Wallet trong cùng một database transaction. Giao dịch từ ngân hàng được ghi nhận vào sổ và chờ người dùng gán Target Wallet mà không trừ đúp số dư. Chuyển tiền giữa hai ví nội bộ không tính vào thu chi.
5. Pumi AI Assistant: Khi người dùng chat hỏi số liệu hoặc tải ảnh hóa đơn, Pumi AI Assistant truy vấn dữ liệu thực tế từ Wallet & Transactions và Budget & Analytics để lấy thông tin chính xác. Pumi gửi ảnh hóa đơn sang Gemini AI để trích xuất OCR thông tin số tiền, ngày giờ và danh mục gợi ý, sau đó tạo Draft Transaction để người dùng kiểm tra và bấm xác nhận trước khi ghi sổ.
6. Background Scheduler: Background Scheduler chạy định kỳ theo lịch cron để quét các giao dịch định kỳ đến hạn thanh toán, kiểm tra cảnh báo vượt ngân sách, gửi thông báo in-app qua module Recurring & Notifications và gọi Email Provider gửi email nhắc nhở.
7. Data Storage và Caching: Backend đọc và ghi dữ liệu có cấu trúc vào PostgreSQL thông qua Entity Framework Core 10. Redis Cache lưu session đăng nhập và cache số dư ví nhằm tăng tốc độ phản hồi. Ảnh hóa đơn được lưu trên Object Storage để giảm tải cho database.

#### Bảng vai trò của các tầng và thành phần kiến trúc

| Tầng kiến trúc       | Thành phần                                                                              | Công nghệ / Nền tảng                                                                  | Trách nhiệm chính trong hệ thống                                                                                                 |
| :------------------- | :-------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------- |
| 1. Presentation Tier | Responsive Web App gồm Web App và Mobile Web                                            | React 19, TypeScript 7, Tailwind CSS 4, Vite 8                                        | Giao diện người dùng responsive đa nền tảng, hiển thị sổ thu chi, biểu đồ ngân sách và giao diện chat Pumi.                      |
| 2. Application Tier  | Backend REST API cùng Middleware, 6 module nghiệp vụ lõi và Background Scheduler Worker | C# 14, ASP.NET Core Web API .NET 10 LTS, Entity Framework Core 10                     | Điểm tiếp nhận request tập trung, thực thi logic Ví Kép, đồng bộ ngân hàng, chạy tác vụ nền và tích hợp AI qua Modular Monolith. |
| 3. Data Tier         | PostgreSQL, Redis tùy chọn và Object Storage                                            | PostgreSQL 18, Redis 8 In-Memory Cache, Object Storage                                | PostgreSQL lưu trữ dữ liệu chính theo chuẩn ACID. Redis lưu session và cache số dư. Object Storage lưu ảnh hóa đơn chứng từ.     |
| 4. External Services | Google OAuth, Banking Provider, Gemini AI, Email Provider                               | Google OAuth 2.0, Open Banking Webhook và API, Gemini 3 Flash API, SMTP Email Service | Xác thực đăng nhập Google, tiếp nhận biến động số dư ngân hàng, bóc tách hóa đơn bằng AI và gửi email thông báo.                 |

#### Các pipeline xử lý nghiệp vụ chính

Hệ thống Pumo triển khai năm pipeline xử lý chính nhằm chuẩn hóa luồng dữ liệu và bảo đảm an toàn cho các giao dịch tài chính:

1. Pipeline đồng bộ biến động số dư ngân hàng:
   - Bước 1 Tiếp nhận sự kiện: Banking Provider gửi Webhook biến động số dư hoặc hệ thống kích hoạt sync định kỳ qua Open Banking.
   - Bước 2 Xử lý và lọc trùng: Module Banking Integration kiểm tra dữ liệu và loại bỏ các giao dịch đã tồn tại.
   - Bước 3 Ghi nhận vào ví nguồn: Dữ liệu giao dịch được ghi nhận vào PostgreSQL và cập nhật số dư Source Wallet tương ứng.
   - Bước 4 Chờ người dùng phân loại: Giao dịch được đưa vào danh sách chờ người dùng gán Target Wallet mà không bị trừ tiền thêm lần nữa.

2. Pipeline bóc tách hóa đơn qua Pumi AI:
   - Bước 1 Tải ảnh hóa đơn: Người dùng tải ảnh chụp hóa đơn lên từ Responsive Web App.
   - Bước 2 Lưu trữ và gọi AI: Tệp ảnh được lưu vào Object Storage. Pumi AI Assistant gửi ảnh sang Gemini AI để bóc tách thông tin gồm số tiền, thời gian và danh mục gợi ý.
   - Bước 3 Tạo Draft Transaction: Hệ thống tạo giao dịch nháp hiển thị trên giao diện để người dùng kiểm tra và chỉnh sửa.
   - Bước 4 Xác nhận ghi sổ: Khi người dùng bấm xác nhận, module Wallet & Transactions chính thức lưu giao dịch vào PostgreSQL và cập nhật số dư liên quan.

3. Pipeline giao dịch Ví Kép:
   - Bước 1 Phát sinh chi tiêu: Người dùng nhập giao dịch chi tiêu thủ công trên giao diện.
   - Bước 2 Cập nhật đồng thời: Module Wallet & Transactions trừ số dư Source Wallet và trừ hạn mức khả dụng tại Target Wallet trong cùng một database transaction.
   - Bước 3 Đồng bộ dữ liệu: Hệ thống lưu thay đổi vào PostgreSQL và cập nhật lại cache trên Redis. Chuyển tiền giữa hai ví nội bộ chỉ thay đổi vị trí lưu trữ tiền, không tính vào thu chi. Phân bổ ngân sách giữa các ví mục đích không làm thay đổi tổng tài sản người dùng.

4. Pipeline tác vụ nền Background Scheduler:
   - Bước 1 Kích hoạt định kỳ: Background Scheduler chạy ngầm theo lịch cron định sẵn.
   - Bước 2 Xử lý giao dịch định kỳ: Tự động tạo giao dịch cho các khoản chi định kỳ đến ngày thanh toán và chuyển cho module Wallet & Transactions.
   - Bước 3 Cảnh báo ngân sách: Kiểm tra hạn mức chi tiêu thực tế, nếu vượt hoặc có nguy cơ vượt hạn mức thì gửi thông báo in-app qua Recurring & Notifications và gửi email nhắc nhở qua Email Provider.

5. Pipeline xác thực người dùng:
   - Bước 1 Đăng nhập: Người dùng đăng nhập bằng tài khoản hoặc xác thực qua Google OAuth.
   - Bước 2 Xác thực: Module Authentication kiểm tra thông tin tài khoản và tạo JWT token.
   - Bước 3 Quản lý phiên: Token và session được lưu vào Redis Cache để kiểm tra nhanh.
   - Bước 4 Phân quyền: Tầng Middleware kiểm tra JWT token của các request tiếp theo trước khi cho phép truy cập module nghiệp vụ.
