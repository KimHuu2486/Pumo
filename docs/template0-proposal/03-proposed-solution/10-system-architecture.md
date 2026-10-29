### Kiến trúc tổng thể phần mềm

Hệ thống Pumo được tổ chức theo mô hình kiến trúc 3-Tier, phân chia rạch ròi giữa tầng trình diễn Web App và Mobile Web, tầng ứng dụng xử lý nghiệp vụ, tầng dữ liệu kết hợp bộ đệm phân tán Redis, cùng tầng tích hợp dịch vụ đối tác gồm Google AI, Google OAuth và Webhook ngân hàng.

#### Sơ đồ kiến trúc tổng thể

Sơ đồ dưới đây minh họa chi tiết cấu trúc phân tầng theo chiều dọc gồm các thành phần giao diện, cổng API Gateway, 5 phân hệ nghiệp vụ, cơ sở dữ liệu PostgreSQL, bộ nhớ đệm Redis và các dịch vụ tích hợp bên ngoài:

![Sơ đồ kiến trúc tổng thể Pumo](../assets/system-architecture.png)

#### Bảng vai trò của các tầng và thành phần hạ tầng

| Tầng kiến trúc        | Thành phần                               | Công nghệ / Nền tảng                   | Trách nhiệm chính trong hệ thống                                                                                                     |
| :-------------------- | :--------------------------------------- | :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| 1. Presentation Layer | Web App, Mobile Web                      | React, TypeScript, Tailwind CSS        | Kênh giao diện người dùng trên máy tính và trình duyệt di động responsive, hiển thị sổ thu chi và khung chat Pumi.                   |
| 2. Application Layer  | Backend API Gateway và 5 Modules         | C# ASP.NET Core Web API .NET 8         | Điểm vào duy nhất tiếp nhận request người dùng và Webhook ngân hàng, điều phối logic 5 phân hệ lõi qua Dependency Injection.         |
| 3. Data & Cache Layer | PostgreSQL và Redis Cache                | PostgreSQL 15+, Redis In-Memory Cache  | PostgreSQL lưu trữ bền vững dữ liệu quan hệ ACID. Redis lưu phiên đăng nhập tạm thời, mã OTP và bộ đệm số dư ví để truy vấn tức thì. |
| 4. External Services  | Google OAuth, Gemini AI, Banking Webhook | Google Services, Open Banking, Webhook | Xác thực liên kết tài khoản, bóc tách hóa đơn bằng AI và tự động tiếp nhận biến động số dư thực tế từ ngân hàng hoặc ví điện tử.     |

#### Các luồng dữ liệu chính trong hệ thống

1. Luồng tiếp nhận biến động số dư tự động:  
   Khi tài khoản ngân hàng hoặc ví điện tử liên kết có biến động số dư thực tế, đối tác gửi một tín hiệu Webhook an toàn tới Backend API Gateway. Gateway chuyển dữ liệu tới Wallet & Transactions Module. Hệ thống ghi nhận biến động vào hàng đợi giao dịch chờ phân loại và tự động cập nhật số dư mới vào PostgreSQL và Redis Cache.
2. Luồng giao diện người dùng:  
   Cả hai kênh giao diện Web App và Mobile Web đều giao tiếp thống nhất với Backend API Gateway qua chuẩn HTTPS, RESTful API JSON. Người dùng có thể theo dõi bảng tổng quan thu chi trên máy tính hoặc điện thoại với dữ liệu được đồng bộ liên tục.
3. Luồng xác thực và quản lý phiên:  
   Khi người dùng đăng nhập hoặc yêu cầu mã OTP đặt lại mật khẩu, Authentication Module lưu trữ mã xác thực và phiên làm việc tạm thời vào Redis Cache có kèm thời gian sống TTL. Thông tin tài khoản dài hạn được lưu trữ an toàn trong PostgreSQL.
4. Luồng nhập liệu qua trợ lý AI:  
   Ảnh hóa đơn chụp từ điện thoại hoặc câu mô tả thu chi được gửi sang Google Gemini AI để bóc tách thông tin. Kết quả trả về được lưu dưới dạng giao dịch nháp. Khi người dùng kiểm tra và nhấn nút xác nhận, Wallet Module mới ghi sổ chính thức vào PostgreSQL.
