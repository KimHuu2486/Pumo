**Tiếng Việt** · [English](en/README.md)

<div align="center">
  <img src="apps/web/public/icons/pumo-icon.svg" alt="Pumo logo" width="84" height="84" />
  <h1>Pumo</h1>
  <p>
    Ứng dụng quản lý tài chính cá nhân tách bạch ví nguồn và ví mục đích, đồng bộ ngân hàng SePay thời gian thực và tích hợp trợ lý AI Pumi theo mô hình Zero Trust.<br />
    <code>.NET 10 Modular Monolith</code> · <code>React 19 PWA</code> · <code>Python 3.12 LangGraph</code> · <code>PostgreSQL 18</code>
  </p>
  <p>
    <a href="https://about.pumo.uk">Landing Page</a> ·
    <a href="https://pumo.uk">Ứng dụng</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://lab.pumo.uk">Pumo Lab</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0">Release v1.4.0</a> ·
    <a href="AGENTS.md">AGENTS.md</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml/badge.svg" alt="Docs Check" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

## 1. Pumo là gì?

**Pumo tách biệt hai câu hỏi tài chính: tiền đang ở đâu và tiền được dành cho việc gì.**

Ví nguồn phản ánh nơi giữ tiền thực tế. Ví mục đích phản ánh cách bạn dự định sử dụng số tiền đó. Khi chi tiêu, Pumo trừ tiền đồng thời ở cả hai phía để bạn luôn biết mình còn bao nhiêu tiền thực và còn được chi bao nhiêu cho từng khoản.

Trên cùng mô hình đó, Pumo đồng bộ giao dịch ngân hàng theo thời gian thực qua SePay, theo dõi ngân sách theo kỳ, quản lý quỹ mục tiêu và nhắc các khoản định kỳ. Trợ lý AI **Pumi** tra cứu số liệu và đề xuất giao dịch, nhưng quyền xác nhận luôn thuộc về người dùng.

![Tổng quan giao diện quản lý tài chính cá nhân Pumo](docs/assets/ui-overview.png)

**Pumo Tối giản** hiển thị gợi ý chi tiêu trong ngày và các thao tác nhanh trên một cột. [Xem giao diện trong mã nguồn](apps/web/src/features/minimal/MinimalView.tsx).

### Theo dõi một khoản chi

Giả sử ví tiền mặt có 500.000 ₫, trong đó 200.000 ₫ đã dành cho ăn uống. Sau bữa trưa 45.000 ₫, tiền chưa phân bổ vẫn là 300.000 ₫. Hai số dư cùng giảm vì chúng mô tả cùng một khoản chi.

```mermaid
flowchart LR
  S["Tiền mặt · 500.000 ₫"] --> T["Bữa trưa · 45.000 ₫"]
  P["Ăn uống · 200.000 ₫"] --> T
  T --> A["Tiền mặt · 455.000 ₫"]
  T --> B["Ăn uống · 155.000 ₫"]
  A --> U["Chưa phân bổ · 300.000 ₫"]
  B --> U
```

[Mở Pumo Lab](https://lab.pumo.uk) ([hướng dẫn](docs/guides/lab.md)) · [Tra cứu tài liệu](docs/README.md) · [Kiểm tra hợp đồng HTTP](docs/guides/api-contract-guide.md)

## 2. Kiến trúc hệ thống

Pumo dùng **Modular Monolith trên .NET 10**. Sáu miền nghiệp vụ chạy trong cùng tiến trình nhưng mỗi miền sở hữu một schema PostgreSQL riêng. Các miền giao tiếp qua hợp đồng công khai (_Contracts_) và trao đổi sự kiện qua _In-Process Integration Event Bus_.

![Kiến trúc hệ thống Pumo](docs/assets/pumo-architecture.png)

| Miền nghiệp vụ    | Phạm vi phụ trách                                             |
| ----------------- | ------------------------------------------------------------- |
| **Identity**      | Tài khoản, xác thực, phiên đăng nhập và phân quyền User/Mod   |
| **Ledger**        | Ví nguồn, giao dịch, đồng bộ ngân hàng SePay và đối soát      |
| **Planning**      | Phân bổ tiền, ngân sách theo kỳ và quỹ mục tiêu               |
| **Recurring**     | Lịch giao dịch định kỳ và các kỳ chờ xử lý                    |
| **Notifications** | Thông báo trong ứng dụng, email và tùy chọn nhận tin          |
| **Pumi**          | Điều phối trợ lý AI, kiểm chứng số liệu và xử lý thẻ bản nháp |

### Hạ tầng và ranh giới thực thi

- **Giao diện:** Ứng dụng chính là PWA xây dựng bằng React 19. Trang giới thiệu tĩnh được phân phối riêng qua Cloudflare Pages tại `about.pumo.uk`.
- **Backend và AI:** Backend .NET 10 và AI Agent (Python 3.12, FastAPI, LangGraph) chạy chung trong một container **`0.25 vCPU / 0.5 GiB`**. Agent chỉ lắng nghe trên loopback `127.0.0.1:8000`. Công tắc kill-switch cho phép tắt riêng AI mà không làm gián đoạn backend.
- **Dữ liệu và điều phối đồng thời:** PostgreSQL 18 vừa lưu dữ liệu nghiệp vụ (**31 EF Core migrations** trên 6 schema), vừa điều phối các thao tác cạnh tranh bằng **9 PostgreSQL Advisory Locks** thay cho Redis.
- **Quan sát hệ thống:** Dữ liệu telemetry được gửi về Better Stack qua giao thức OTLP.

## 3. Bảy luồng nghiệp vụ cốt lõi

Mỗi luồng dưới đây trình bày theo cấu trúc: **Luồng chạy → Bài toán → Cơ chế kỹ thuật → Cam kết an toàn**.

### 3.1. Tài khoản, xác thực và phân quyền User/Mod

**Luồng:** `Mật khẩu (OTP xác thực đăng ký/đặt lại), Google OAuth 2.0, Zalo OAuth 2.0 (+ PKCE) hoặc Telegram Login → Xác thực → Cấp phiên User/Mod`  
**Bài toán:** Cho phép người dùng Việt Nam đăng nhập nhanh qua kênh quen thuộc, tách quyền sử dụng khỏi quyền kiểm duyệt, và cho phép Mod xử lý tài khoản bất thường.  
**Cơ chế kỹ thuật:** Pumo gửi OTP HTML + plain-text từ `noreply@pumo.uk` qua API HTTPS của Brevo, xác thực Google ID Token, **Zalo OAuth 2.0 v4 (+ PKCE)** (hỗ trợ HTTPS VN egress relay tùy chọn để vượt giới hạn vùng `-501` của Zalo) và **Telegram Login** (popup desktop / same-tab redirect trên mobile & iOS PWA, cô lập từng `flow` UUID). Mod Portal gom nhóm cảnh báo bất thường và cho phép khóa, mở khóa tài khoản tức thì.  
**Cam kết an toàn:** User và Mod dùng cookie `HttpOnly` riêng biệt. Pumo thu hồi phiên khi đổi mật khẩu và ẩn thông tin nhận dạng cá nhân (PII) trong nhật ký kiểm duyệt.

### 3.2. Hai loại ví và vòng đời đồng tiền

**Luồng:** `Thu nhập vào Chưa phân bổ → Cấp tiền cho ngân sách hoặc mục tiêu → Chi từ ví nguồn và ngân sách`  
**Bài toán:** Giữ số tiền đã phân bổ luôn cân đối với tài sản thực, kể cả khi người dùng chuyển tiền giữa các ví nguồn.  
**Cơ chế kỹ thuật:** Khoản chi trừ đồng thời số dư ví nguồn và ngân sách tương ứng. Chuyển khoản nội bộ được ghi thành một cặp giao dịch đối ứng; hệ thống tự tính phần thiếu hụt phân bổ và hỗ trợ cân đối lại.  
**Cam kết an toàn:** Chuyển khoản giữa các ví nguồn giữ nguyên tổng tài sản. Advisory Lock theo chủ sở hữu ngăn các thao tác đồng thời gây sai lệch số dư.

### 3.3. Đồng bộ ngân hàng thời gian thực và đối soát qua SePay

**Luồng:** `Liên kết OAuth 2.0 → Nhận webhook riêng theo người dùng → Đưa giao dịch vào Chờ phân loại`  
**Bài toán:** Ghi nhận biến động ngân hàng đúng người, đúng một lần, ngay cả khi webhook được gửi lại song song.  
**Cơ chế kỹ thuật:** Pumo hỗ trợ OAuth 2.0 cho nhiều người dùng, lọc sự kiện trùng bằng cơ chế _idempotency_ và cập nhật dữ liệu nguyên tử trong một database transaction. Giao dịch mới đi vào hàng đợi **Chờ phân loại** để người dùng đối soát.  
**Cam kết an toàn:** Pumo không lưu mật khẩu ngân hàng. Khóa liên kết ngăn hai người dùng cùng liên kết một tài khoản ngân hàng.

### 3.4. Ngân sách theo kỳ và quỹ mục tiêu

**Luồng:** `Thiết lập chu kỳ → Cấp tiền đầu kỳ → Theo dõi nhịp chi và điều chỉnh phân bổ`  
**Bài toán:** Biết tốc độ chi hiện tại có phù hợp với phần ngân sách còn lại, đồng thời dành tiền cho các mục tiêu dài hạn.  
**Cơ chế kỹ thuật:** Ngân sách hỗ trợ kỳ tháng, tuần hoặc tùy chọn, với quy tắc cấp tiền đầu kỳ và vạch nhịp độ chi tiêu theo ngày. Mọi lần bổ sung hoặc thu hồi tiền đều được lưu vào lịch sử phân bổ.  
**Cam kết an toàn:** Quỹ mục tiêu chặn khoản nạp vượt quá số dư thực.

### 3.5. Giao dịch định kỳ và thông báo

**Luồng:** `Quét trước 7 ngày → Sinh kỳ Chờ xử lý → Tạo giao dịch mới hoặc khớp giao dịch ngân hàng`  
**Bài toán:** Nhắc đúng hạn mà không ghi nhận hai lần một khoản đã được ngân hàng đồng bộ.  
**Cơ chế kỹ thuật:** Hệ thống tự quét lịch trước 7 ngày để tạo các kỳ **Chờ xử lý**. Người dùng chọn nhận thông báo trong ứng dụng, qua email Brevo (HTML + plain-text) hoặc **đẩy chủ động sang Telegram / Zalo** (`IEnumerable<INotificationBotDispatcher>`, mặc định Telegram bật và Zalo opt-in `AlertsEnabled=false`, giới hạn tổng deadline **8 giây/lô** tối đa 5 tin mới) theo từng loại sự kiện.  
**Cam kết an toàn:** Sửa hoặc tạm dừng lịch không làm sinh trùng kỳ. Khi xác nhận, người dùng chọn tạo giao dịch mới hoặc khớp thẳng với giao dịch ngân hàng đã có.

### 3.6. Trợ lý AI Pumi theo mô hình Zero Trust

**Luồng:** `Người dùng đặt yêu cầu → Pumi đề xuất công cụ → Backend thực thi, kiểm chứng và trả thẻ bản nháp`  
**Bài toán:** Cho phép AI phân tích tài chính mà không trao quyền truy cập trực tiếp cơ sở dữ liệu hay tự quyết định ghi sổ.  
**Cơ chế kỹ thuật:** Backend lọc **16 định nghĩa công cụ** theo tính năng đang bật. Vòng lặp chạy trong giới hạn **3 vòng / 8,5 giây**. Trước khi hiển thị, backend đối chiếu lại con số với dữ liệu thật và yêu cầu mô hình tự sửa tối đa 1 lần nếu lệch số. Ngoài Web PWA, Pumi còn chạy trực tiếp trên **Telegram Bot** (`@PumiPumoStagingBot`: 1-1 có nút bấm xác nhận nháp, `/sodu`, `/ngansach` 0 quota AI, **nhóm `/chia`, `/congno`** với nút xác nhận trả/hủy chỉ cho người trả trước) và **Zalo Bot Platform** (`/ketnoi`, `/sodu`, `/ngansach`, cảnh báo opt-in), dùng chung cơ chế `BotDelivery` (lease 3 phút, chỉ trả `503` khi lỗi tạm thời) và `BotQuickCommands`.<br />
**Cam kết an toàn:** Python Agent không có chuỗi kết nối cơ sở dữ liệu. Mọi thao tác ghi chỉ tạo **thẻ bản nháp**; dữ liệu chỉ thay đổi khi người dùng bấm xác nhận.

![Vòng lặp gọi công cụ, kiểm chứng số liệu và xác nhận bản nháp của Pumi](docs/assets/pumo-agentic-loop.png)

### 3.7. Báo cáo thu chi và so sánh kỳ

**Luồng:** `Chọn hai khoảng ngày → Tổng hợp thu chi theo ngày → So sánh nhịp chi và cơ cấu chi tiêu`  
**Bài toán:** Xác định chi tiêu tăng từ thời điểm nào và mục đích nào chiếm tỷ trọng lớn nhất trong kỳ.  
**Cơ chế kỹ thuật:** Pumo biểu diễn đường thu và chi cộng dồn theo ngày cùng vạch hạn mức, phân tích cơ cấu chi theo ví mục đích và cho phép so sánh hai khoảng ngày tùy chọn.  
**Cam kết an toàn:** Mọi con số được tổng hợp chặt theo khoảng ngày đã chọn; vạch hạn mức đóng vai trò mốc tham chiếu độc lập với số dư thực.

## 4. Engineering Deep Dives

Pumo xử lý hai yêu cầu có mức tin cậy rất khác nhau trong cùng hệ thống: **ghi sổ tài chính phải chính xác tuyệt đối, còn AI được phép sai nhưng không được tự ý ghi sổ.**

### 4.1. Kiểm soát đồng thời bằng 9 PostgreSQL Advisory Locks

**Bài toán:** Hai request đồng thời có thể cùng đọc một số dư hợp lệ, cùng vượt qua bước kiểm tra và cùng ghi. Nhiều replica cũng có thể cùng chạy worker hoặc migration lúc rolling deploy.

Thay vì dựng thêm Redis chỉ để điều phối khóa phân tán, Pumo tận dụng **PostgreSQL Transaction-level Advisory Locks** ngay tại tầng dữ liệu.

| Namespace          | Phạm vi bảo vệ              | Xung đột cần ngăn chặn                                     |
| ------------------ | --------------------------- | ---------------------------------------------------------- |
| `Owner`            | Dữ liệu của một chủ sở hữu  | Cập nhật số dư và phân bổ tiền đồng thời                   |
| `Email`            | Địa chỉ email               | Đăng ký trùng email, spam OTP và xung đột đổi mật khẩu     |
| `IdentityLookup`   | Tra cứu danh tính           | Nhân đôi tài khoản khi ánh xạ danh tính Google OAuth       |
| `ProviderAccount`  | Tài khoản bên nhà cung cấp  | Hai người dùng cùng liên kết một tài khoản ngân hàng SePay |
| `BankConnection`   | Kết nối ngân hàng           | Xung đột làm mới OAuth token và đăng ký webhook SePay      |
| `Notification`     | Thông báo                   | Phát hành trùng thông báo hoặc ghi đè tùy chọn email       |
| `ModAlert`         | Cảnh báo trên Mod Portal    | Phát sinh cảnh báo bảo mật trùng lặp (coalescing)          |
| `WorkerLeader`     | Quyền thực thi tác vụ nền   | Nhiều replica cùng chạy một lượt quét định kỳ              |
| `StartupMigration` | Migration khi khởi động app | Nhiều replica cùng thay đổi schema khi rolling deploy      |

Các khóa nghiệp vụ được giải phóng khi transaction kết thúc. Riêng `WorkerLeader` và `StartupMigration` là khóa theo phiên trên kết nối PostgreSQL chuyên dụng. Khi dùng transaction pooler, kiểm tra `ConnectionStrings__PumoDirect` trong [hướng dẫn kiến trúc](docs/guides/architecture-guide.md).

> [!IMPORTANT]
> Advisory lock là cơ chế phối hợp giữa các luồng xử lý, không thay thế database constraint hay transaction. Mọi đường ghi cạnh tranh trên cùng tài nguyên phải tuân thủ chung một quy ước khóa.

**Đánh đổi:** PostgreSQL đảm nhiệm thêm vai trò điều phối, nên thao tác giữ khóa lâu sẽ làm tăng thời gian chờ của request cạnh tranh. Đổi lại, hệ thống giảm một thành phần hạ tầng và giữ cơ chế đồng bộ ngay tại nơi ghi dữ liệu.

### 4.2. SePay Webhook — Idempotency & đối soát nguyên tử

Một giao dịch ngân hàng không đồng nghĩa với một lần nhận webhook. Nhà cung cấp có thể gửi lặp, và nhiều request có thể đến gần như đồng thời. Chỉ kiểm tra _giao dịch đã tồn tại chưa_ trước khi ghi là chưa đủ nếu bước kiểm tra và bước ghi không nằm trong cùng phạm vi nguyên tử.

![Luồng xử lý SePay Webhook chống trùng lặp và đối soát nguyên tử](docs/assets/pumo-sepay-webhook.png)

| Cơ chế                   | Trách nhiệm                                                                |
| ------------------------ | -------------------------------------------------------------------------- |
| **Advisory Lock**        | Tuần tự hóa các luồng xử lý cạnh tranh trên cùng tài nguyên.               |
| **Deduplication**        | Nhận diện giao dịch đã tiếp nhận, tránh ghi nhận lần thứ hai.              |
| **Database Transaction** | Đảm bảo toàn bộ thay đổi đối soát cùng thành công hoặc cùng được hoàn tác. |

Trạng thái **Chờ phân loại** tách biệt hai sự kiện nghiệp vụ: tiền đã dịch chuyển tại ngân hàng, nhưng người dùng chưa gán mục đích chi tiêu.

### 4.3. Zero-Trust AI Agentic Loop

Pumi Agent được xem là thành phần **không có thẩm quyền quyết định trạng thái tài chính**. Quyền thực thi công cụ, đọc dữ liệu và kiểm chứng số liệu đều nằm ở backend C#.

![Luồng xử lý Zero-Trust AI Agentic Loop với kiểm chứng số liệu và thẻ bản nháp](docs/assets/pumo-zero-trust-sequence.png)

| Lớp kiểm soát          | Nguyên tắc                                                                |
| ---------------------- | ------------------------------------------------------------------------- |
| **Loopback**           | Chỉ Pumo API gọi nội bộ tới Agent, client không tiếp xúc trực tiếp Agent. |
| **Allowlisted Tools**  | Agent chỉ được đề xuất trong 16 công cụ cho phép.                         |
| **Fact Verification**  | Backend đối chiếu con số AI sinh ra với dữ liệu nghiệp vụ vừa tra cứu.    |
| **1× Self-Correction** | Cho phép tự sửa tối đa 1 lần khi lệch số, tránh vòng lặp không giới hạn.  |
| **Draft Card**         | Mọi thao tác ghi chỉ biểu diễn thành bản nháp chờ kiểm tra.               |
| **User Confirmation**  | Người dùng giữ quyền quyết định cuối cùng trước khi ghi sổ.               |

### 4.4. Trade-offs kiến trúc trong Production

Pumo vận hành trên Azure Consumption với ngân sách tài nguyên **`0.25 vCPU / 0.5 GiB`**.

| Quyết định                              | Lợi ích                                                                  | Đánh đổi                                                      |
| --------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| **Modular Monolith** thay Microservices | Giữ ranh giới domain sạch mà không vận hành nhiều dịch vụ phân tán.      | Các module backend chia sẻ vòng đời triển khai và tài nguyên. |
| **Pumi Agent qua loopback**             | Không mở thêm endpoint AI công khai, giảm độ trễ liên vùng.              | Agent và API cùng chịu giới hạn tài nguyên của container.     |
| **Advisory Locks** thay Redis           | Giảm dịch vụ hạ tầng, gắn vòng đời khóa với transaction.                 | Database chịu thêm tải điều phối đồng thời.                   |
| **AI kill-switch**                      | Tắt riêng AI khi sự cố hoặc quá tải mà không ảnh hưởng lõi ví/ngân sách. | Các tính năng hội thoại AI tạm ngưng khi bật công tắc.        |
| **Scale-to-zero (`minReplicas: 0`)**    | Không tốn tài nguyên khi không có lưu lượng.                             | Request đầu tiên sau thời gian nghỉ chịu độ trễ cold start.   |

> [!NOTE]
> **Quan sát mà không phá vỡ scale-to-zero:** Uptime monitor chỉ ping các trang tĩnh (`pumo.uk`, `mod.pumo.uk`) để không đánh thức container vô ích. Lỗi backend thật đi qua **OTLP → Better Stack Telemetry**.

## 5. Mô hình dữ liệu & tính nhất quán

### 5.1. Mô hình quan hệ cốt lõi

![Mô hình dữ liệu cốt lõi và ranh giới hai loại ví của Pumo](docs/assets/pumo-data-model.png)

_Sơ đồ lược bỏ khóa ngoại vật lý, bảng trung gian và thực thể phụ trợ để làm rõ quan hệ nghiệp vụ._

| Thực thể            | Ý nghĩa nghiệp vụ                                    |
| ------------------- | ---------------------------------------------------- |
| `Account`           | Chủ sở hữu và phạm vi cô lập dữ liệu tài chính.      |
| `SourceWallet`      | Ví nguồn, phản ánh nơi tiền thực sự được lưu giữ.    |
| `PurposeWallet`     | Ví mục đích, phản ánh hạn mức chi tiêu theo nhu cầu. |
| `BudgetPeriod`      | Kỳ ngân sách, xác định khung thời gian theo dõi.     |
| `Transaction`       | Bản ghi biến động phục vụ ghi sổ và đối soát.        |
| `RecurringSchedule` | Lịch phát sinh các kỳ giao dịch lặp lại.             |
| `SavingsGoal`       | Quỹ mục tiêu tích lũy dành cho kế hoạch tiết kiệm.   |

### 5.2. Bốn nguyên tắc bất biến

1. **Ví nguồn ≠ Ví mục đích:** có 10.000.000 ₫ trong ngân hàng và phân bổ 3.000.000 ₫ cho ăn uống thì tổng tài sản vẫn là **10.000.000 ₫**. Phân bổ đổi mục đích sử dụng, không tạo thêm tiền.
2. **Chuyển khoản nội bộ luôn cân bằng về 0:** chuyển 500.000 ₫ từ ngân hàng sang tiền mặt tạo cặp biến động `−500.000 ₫` / `+500.000 ₫`, không làm phồng thu nhập hay chi phí.
3. **Mọi thao tác ghi sổ nằm trong một transaction:** thành công thì ghi toàn bộ, thất bại thì rollback toàn bộ — không tồn tại trạng thái trừ ví nguồn mà chưa cộng ví đích.
4. **Phân bổ và mục tiêu luôn đối chiếu với số dư thực:** `Tiền còn lại chưa phân bổ = Tổng số dư thực − Tiền đã phân bổ − Tiền dành cho mục tiêu`.

## 6. Công nghệ & cấu trúc repo

### 6.1. Technology Stack

| Công nghệ                                                                                                | Vai trò                                 | Lý do chọn                                                                   |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------- |
| [.NET 10](https://dotnet.microsoft.com/)                                                                 | Backend API, nghiệp vụ & workers        | Phù hợp Modular Monolith, xử lý transaction và hiệu năng cao.                |
| [Aspire](https://aspire.dev/)                                                                            | Điều phối môi trường local              | Dựng đồng bộ PostgreSQL, API, Vite và token nội bộ mà không cần file `.env`. |
| [PostgreSQL 18](https://www.postgresql.org/)                                                             | Lưu trữ & điều phối đồng thời           | ACID transaction, cô lập schema theo module và Advisory Locks thay Redis.    |
| [Python 3.12](https://www.python.org/) · FastAPI · LangGraph                                             | Runtime của Pumi Agent                  | Tận dụng hệ sinh thái AI, tách biệt suy luận ngôn ngữ khỏi dữ liệu ghi sổ.   |
| React 19 · [Vite](https://vite.dev/) · [Node.js 24](https://nodejs.org/) · [pnpm](https://pnpm.io/)      | Giao diện PWA & workspace tooling       | Build nhanh, quản lý monorepo nhất quán với lockfile.                        |
| [Docker](https://www.docker.com/)                                                                        | Đóng gói gộp API + Agent                | Một image thống nhất cho cả Staging và Production.                           |
| Cloudflare Pages · Render · [Azure Container Apps](https://azure.microsoft.com/products/container-apps/) | Triển khai đa môi trường                | Tối ưu chi phí: Landing tĩnh, Staging miễn phí, Production scale-to-zero.    |
| [OpenTelemetry](https://opentelemetry.io/) + [Better Stack](https://betterstack.com/)                    | Logs & cảnh báo sự cố                   | Thu thập telemetry qua OTLP mà không phải polling đánh thức container.       |
| [GitHub Actions](https://github.com/features/actions) · CodeQL · CodeRabbit · Dependabot                 | CI/CD, bảo mật tĩnh & rà soát phụ thuộc | Tự động hóa cổng kiểm tra và phát hành lặp lại được.                         |

### 6.2. Cấu trúc repository

```text
Pumo/
├── apps/
│   ├── modules/         # 6 miền nghiệp vụ backend (Identity, Ledger, Planning, Recurring, Notifications, Pumi)
│   ├── building-blocks/ # Hạ tầng kỹ thuật dùng chung (Unit of Work, Advisory Locks, Event Bus, Worker Leader)
│   ├── shared/          # Kiểu dữ liệu và quy ước dùng chung giữa các module
│   ├── web/             # Ứng dụng web React 19 PWA
│   ├── landing/         # Trang giới thiệu sản phẩm tĩnh (about.pumo.uk)
│   └── pumi-agent/      # Dịch vụ AI Python LangGraph và hợp đồng OpenAPI v1
├── docs/                # Hướng dẫn kỹ thuật, sơ đồ và tài liệu học phần
├── scripts/             # Script hỗ trợ dev, mock API, kiểm tra tài liệu và đóng gói báo cáo
├── tests/               # Bộ kiểm thử API, Playwright E2E, đánh giá LLM và tích hợp live
├── AGENTS.md            # Luật làm việc chung cho các AI coding agents
├── CONTRIBUTING.md      # Quy ước đóng góp
└── README.md
```

### 6.3. Quy trình Human + AI + CI/CD

![Quy trình phát triển Pumo với Human, AI và CI/CD](docs/assets/pumo-ai-workflow.png)

| Workflow / Môi trường   | Trigger                                              | Hành vi                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`ci.yml`**            | Push / PR vào `main` (bỏ qua tài liệu thuần)         | Chạy song song 2-shard Playwright Sandbox + 2-shard API trong MCR container (tag theo `package.json`), Docker GHA cache `mode=max`, xuất bảng `$GITHUB_STEP_SUMMARY`. |
| **Staging**             | Sau khi `ci.yml` pass trên `main`                    | Build Web Staging song song với Deploy API Render; đẩy Cloudflare Pages sau khi `/health/ready` xanh.                                                                 |
| **Lab**                 | Push vào `main` đúng bộ lọc hoặc `workflow_dispatch` | Build `VITE_LAB_MODE=true` và triển khai Cloudflare Pages lên `lab.pumo.uk` theo [deploy-lab.yml](.github/workflows/deploy-lab.yml).                                  |
| **Landing**             | Push vào `main` chạm `apps/landing/**`               | Tự động deploy trang tĩnh lên `about.pumo.uk` qua wrangler.                                                                                                           |
| **Production**          | Tag `v*` hoặc `workflow_dispatch`                    | Truyền tường minh `full_e2e: true` chạy ma trận desktop + mobile đầy đủ rồi triển khai Azure. Chế độ thủ công `web-only` bỏ qua API.                                  |
| **`build-reports.yml`** | Thủ công (`workflow_dispatch`)                       | Xuất bản xem trước báo cáo học phần qua Pandoc.                                                                                                                       |

## 7. Môi trường live & chạy local

### 7.1. Live Environments

| Môi trường     | Địa chỉ                                      | Mục đích                                    |
| -------------- | -------------------------------------------- | ------------------------------------------- |
| **Landing**    | [`about.pumo.uk`](https://about.pumo.uk)     | Giới thiệu sản phẩm cho người dùng          |
| **Production** | [`pumo.uk`](https://pumo.uk)                 | Ứng dụng Pumo chính thức                    |
| **Mod Portal** | [`mod.pumo.uk`](https://mod.pumo.uk)         | Cổng quản trị và kiểm duyệt                 |
| **Pumo Lab**   | [`lab.pumo.uk`](https://lab.pumo.uk)         | Sandbox tương tác 117 API & sơ đồ kiến trúc |
| **Staging**    | [`staging.pumo.uk`](https://staging.pumo.uk) | Môi trường kiểm thử nội bộ của team Dev     |
| **API**        | `https://api.pumo.uk`                        | Backend API (kèm Pumi Agent nội bộ)         |

### 7.2. Yêu cầu & khởi chạy local

Cần **.NET 10 SDK**, **Aspire CLI 17**, **Node.js 24**, **pnpm 12.14.0** và **Docker** đang chạy:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Mở `http://127.0.0.1:5173/Pumo/` (tài khoản sandbox: `kimhuu@example.com` / `PumoDemo!2026`). Để nối giao diện local trực tiếp với API thật qua Aspire, đặt `$env:VITE_PUMO_API_MODE = "true"` (PowerShell) hoặc `export VITE_PUMO_API_MODE=true` (bash) trước khi chạy `pnpm dev`.

> [!WARNING]
> Tài khoản sandbox chỉ dùng cho kiểm thử cục bộ. Không nhập dữ liệu tài chính thật hay thông tin ngân hàng cá nhân vào môi trường demo.

## 8. Tài liệu chuyên sâu

| Tài liệu                                                                                          | Nội dung                                                               |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [Developer Guides](docs/guides/README.md)                                                         | Hướng dẫn kiến trúc, concurrency, module, hợp đồng API và test.        |
| [Concurrency & Execution](docs/guides/concurrency-and-execution.md)                               | 4 lớp chống race/trùng, 9 Advisory Locks, `SKIP LOCKED` và sync/async. |
| [AGENTS.md](AGENTS.md)                                                                            | Ngữ cảnh dự án và quy ước bắt buộc cho AI coding agents.               |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                                                | Quy trình tạo nhánh, mở PR và kiểm tra trước khi merge.                |
| [Course References](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references) | Đề bài và tài liệu tham khảo môn học trên nhánh lưu trữ riêng.         |

<details>
<summary><strong>Biến môi trường cấu hình</strong></summary>

`.env.example` ở thư mục gốc là danh sách tham khảo. Khi chạy backend độc lập (`dotnet run --project apps/Pumo.Api.csproj`), cần cấu hình cả `ConnectionStrings__Pumo` và `Identity__SigningKey`.

| Biến                                                                                                                                      | Thành phần  | Vai trò                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `ConnectionStrings__Pumo`, `Identity__SigningKey`                                                                                         | API         | Kết nối PostgreSQL 18 và khóa ký JWT.                                                     |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | API         | Các cờ bật/tắt tính năng của trợ lý Pumi (phụ thuộc cấu hình môi trường).                 |
| `PUMI_COLOCATED`                                                                                                                          | Container   | Công tắc tắt nhanh tiến trình AI nội bộ khi cần cô lập sự cố (mặc định `true`).           |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Agent / API | Khóa API và model Gemini cho hội thoại và đọc hóa đơn.                                    |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | API         | Thông tin OAuth 2.0 và webhook đồng bộ ngân hàng SePay.                                   |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`                                                                       | API         | Gửi email OTP và thông báo qua Brevo HTTPS API (`Pumo <noreply@pumo.uk>`).                |
| `Identity__GoogleClientId`                                                                                                                | API         | Client ID cho đăng nhập Google.                                                           |
| `Identity__Zalo__AppId`, `__AppSecret`, `__AllowedRedirectUris`, `__OAuthBaseUrl`, `__GraphBaseUrl`, `__GraphProxySecret`                 | API         | Đăng nhập/liên kết Zalo OAuth 2.0 v4 (+ PKCE) và VN egress relay tùy chọn.                |
| `Identity__Telegram__BotToken`, `__BotUsername`                                                                                           | API         | Đăng nhập/liên kết Telegram Login (popup desktop / redirect mobile).                      |
| `Pumi__ZaloBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                                | API         | Zalo Bot Platform (`/ketnoi`, `/sodu`, `/ngansach`, cảnh báo opt-in).                     |
| `Pumi__TelegramBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                            | API         | Telegram Bot (1-1 inline drafts, `/sodu`, `/ngansach`, cảnh báo, nhóm `/chia`/`/congno`). |
| `VITE_PUMO_API_MODE`, `VITE_PUMO_API_BASE_URL`, `VITE_BASE_PATH`                                                                          | Frontend    | Chỉ biến có tiền tố `VITE_` được đưa vào bundle trình duyệt; không lưu secret tại đây.    |

</details>

<details>
<summary><strong>Lệnh kiểm thử &amp; xuất báo cáo môn học</strong></summary>

| Lệnh                  | Phạm vi                                                                |
| --------------------- | ---------------------------------------------------------------------- |
| `pnpm lint`           | Kiểm tra ESLint toàn bộ TypeScript/JavaScript trong workspace.         |
| `pnpm typecheck`      | Kiểm tra kiểu dữ liệu TypeScript cho ứng dụng web.                     |
| `pnpm test`           | Unit & component tests frontend (Vitest + Mock API integration).       |
| `pnpm test:api`       | Integration & unit tests backend .NET 10 với PostgreSQL 18 thật.       |
| `pnpm test:python`    | Unit tests Python cho script tài liệu/báo cáo (xem thêm `pumi-agent`). |
| `pnpm test:e2e`       | Kiểm thử Playwright ở chế độ Sandbox.                                  |
| `pnpm test:e2e:api`   | Kiểm thử API mode qua Vite và máy chủ HTTP giả lập cục bộ.             |
| `pnpm format:check`   | Kiểm tra định dạng Prettier.                                           |
| `pnpm docs:check`     | Kiểm tra JSDoc/docstring AST và liên kết Markdown qua Pandoc.          |
| `pnpm report:build`   | Xuất bản xem trước báo cáo học phần từ Markdown.                       |
| `pnpm submission:zip` | Xuất PDF qua Chromium và đóng gói hồ sơ nộp bài vào `submissions/`.    |

Xem thêm [hướng dẫn đóng gói](docs/guides/submission-guide.md).

</details>
