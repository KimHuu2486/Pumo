### Kiến trúc tổng thể phần mềm

Hệ thống Pumo được tổ chức theo **mô hình kiến trúc 3-Tier (Kiến trúc 3 tầng kinh điển)**, phân chia rạch ròi giữa tầng trình diễn đa nền tảng (Web & Mobile), tầng ứng dụng xử lý nghiệp vụ, tầng dữ liệu kết hợp bộ đệm phân tán Redis, cùng tầng tích hợp dịch vụ đối tác (Google AI, Google OAuth, Webhooks Ngân hàng/Ví điện tử).

#### Sơ đồ kiến trúc tổng thể (Left-to-Right)

Sơ đồ dưới đây minh họa chi tiết các thành phần giao diện, cổng API Gateway, 5 phân hệ nghiệp vụ, cơ sở dữ liệu PostgreSQL, bộ nhớ đệm Redis và các dịch vụ tích hợp bên ngoài:

```mermaid
flowchart LR
    subgraph Client["Presentation Layer"]
        direction TB
        Web["Web App"]
        Mobile["Mobile Web"]
        App["Mobile App"]
    end

    subgraph Backend["Application Layer"]
        direction LR
        Gateway["Backend API"]

        subgraph Modules["Business Modules"]
            direction TB
            Wallet["Wallet & Transactions"]
            Auth["Authentication"]
            Budget["Budget & Analytics"]
            Schedule["Schedule & Notifications"]
            AI["Pumi AI Assistant"]
        end
    end

    subgraph External["External Services"]
        direction TB
        Gemini["Gemini AI"]
        Bank["Banking Webhook"]
        Google["Google OAuth"]
    end

    subgraph Data["Data & Cache Layer"]
        direction TB
        DB[("PostgreSQL")]
        Cache[("Redis")]
    end

    %% Client
    Web -->|"HTTPS / JSON"| Gateway
    Mobile -->|"HTTPS / JSON"| Gateway
    App -->|"HTTPS / JSON"| Gateway

    %% Business Modules
    Gateway -->|"Wallet & Transactions"| Wallet
    Gateway -->|"Login & Authorization"| Auth
    Gateway -->|"Budget & Reports"| Budget
    Gateway -->|"Recurring Tasks & Alerts"| Schedule
    Gateway -->|"AI Chat & Analysis"| AI

    %% Banking Webhook
    Bank -->|"Transactions / Balance"| Wallet

    %% Data & Cache
    Gateway -->|"Persistent Storage"| DB
    Gateway -->|"Cache / Session / TTL"| Cache

    %% External Services
    AI -->|"OCR / NLP"| Gemini
    Auth -->|"OAuth 2.0"| Google
```

#### Bảng vai trò của các tầng và thành phần hạ tầng

| Tầng kiến trúc            | Thành phần                                 | Công nghệ / Nền tảng                                  | Trách nhiệm chính trong hệ thống                                                                                                                   |
| :------------------------ | :----------------------------------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Presentation Layer** | Web App, Mobile Web, Mobile App            | React, TypeScript, Tailwind CSS, Flutter/React Native | Đa kênh giao diện người dùng (Desktop, Mobile Web và Ứng dụng di động iOS/Android), hiển thị sổ thu chi và khung chat Pumi.                        |
| **2. Application Layer**  | Backend API Gateway & 5 Modules            | C# ASP.NET Core Web API (.NET 8)                      | Điểm vào duy nhất tiếp nhận request người dùng và Webhook ngân hàng; điều phối logic 5 phân hệ lõi qua Dependency Injection.                       |
| **3. Data & Cache Layer** | PostgreSQL & Redis Cache                   | PostgreSQL 15+, Redis In-Memory Cache                 | **PostgreSQL:** Lưu trữ bền vững dữ liệu quan hệ ACID.<br/>**Redis:** Lưu phiên đăng nhập tạm thời, mã OTP và bộ đệm số dư ví để truy vấn tức thì. |
| **4. External Services**  | Google OAuth, Gemini AI, Banking/e-Wallets | Google Services, Open Banking / Webhooks              | Xác thực liên kết tài khoản, bóc tách hóa đơn bằng AI và tự động tiếp nhận biến động số dư thực tế từ ngân hàng/ví điện tử.                        |

#### Các luồng dữ liệu chính trong hệ thống

1. **Luồng Tiếp nhận Biến động Số dư tự động (Banking Webhook Pipeline):**  
   Khi tài khoản ngân hàng hoặc ví điện tử liên kết có biến động số dư thực tế, đối tác gửi một tín hiệu **Webhook** an toàn tới `Backend API Gateway` $\rightarrow$ Gateway chuyển tới `Wallet & Transactions Module` $\rightarrow$ Hệ thống ghi nhận biến động vào hàng đợi giao dịch chờ phân loại và tự động cập nhật số dư mới vào `PostgreSQL` và `Redis Cache`.
2. **Luồng Đa kênh Giao diện (Web & Mobile Native):**  
   Cả 3 kênh giao diện (`Web App`, `Mobile Web` và `Mobile App`) đều giao tiếp thống nhất với `Backend API Gateway` qua chuẩn HTTPS / RESTful API (JSON). Người dùng có thể quét hóa đơn trực tiếp bằng camera trên điện thoại hoặc theo dõi bảng tổng quan thu chi trên máy tính với dữ liệu được đồng bộ 100%.
3. **Luồng Xác thực & Quản lý Phiên (Session & OTP Cache):**  
   Khi người dùng đăng nhập hoặc yêu cầu mã OTP đặt lại mật khẩu, `Authentication Module` lưu trữ mã xác thực và phiên làm việc tạm thời vào `Redis Cache` có kèm thời gian sống (TTL). Thông tin tài khoản dài hạn được lưu trữ an toàn trong `PostgreSQL`.
4. **Luồng Nhập liệu AI an toàn (Human-in-the-loop):**  
   Ảnh hóa đơn chụp từ điện thoại hoặc câu mô tả thu chi được gửi sang `Google Gemini AI` để bóc tách thông tin. Kết quả trả về được lưu dưới dạng **Giao dịch nháp**; chỉ khi người dùng kiểm tra và nhấn nút "Xác nhận", `Wallet Module` mới ghi sổ chính thức vào `PostgreSQL`.

Nguồn đối chiếu: [DOCX Template 0](../../../references/Template0-ProjectProposal.docx) và [Word proposal](<../../../references/[NMCNPM - CNTN2024 - Nhóm 1] Bản Propose Dự Án_ Ví Nhỏ.docx>).
