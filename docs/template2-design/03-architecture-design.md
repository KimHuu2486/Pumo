# Thiết kế kiến trúc

## Sơ đồ kiến trúc

Mục này trình bày cây phân rã hệ thống, sơ đồ kiến trúc theo tầng, sau đó mô tả từng tầng, công nghệ sử dụng và mô hình C4 của Pumo.

Pumo gồm ứng dụng Web, API nghiệp vụ, các thư viện dùng chung và cơ sở dữ liệu PostgreSQL. Nhánh Web dùng chung mã React cho trình duyệt, PWA và ứng dụng di động đóng gói bằng Capacitor. Dưới nhánh API, mỗi module nghiệp vụ quản lý một schema cùng tên trong cơ sở dữ liệu `pumo`.

![Cây phân rã Pumo theo chiều dọc từ hệ thống đến thành phần và schema](assets/vn-38-decomposition.png)

[Cây phân rã dạng SVG](assets/vn-38-decomposition.svg)

Sơ đồ kiến trúc dưới đây thể hiện đường đi của một yêu cầu: giao diện gọi API qua HTTPS, request đi qua middleware rồi vào lớp điều khiển, lớp dịch vụ, lớp truy cập dữ liệu của module tương ứng, cuối cùng đọc ghi PostgreSQL.

![Sơ đồ kiến trúc hệ thống Pumo theo tầng client, server và cơ sở dữ liệu](assets/vn-39-architecture-layers.png)

[Sơ đồ kiến trúc theo tầng dạng SVG](assets/vn-39-architecture-layers.svg)

### Tổng quan kiến trúc

Pumo sử dụng mô hình Client-Server. Hệ thống gồm 3 tầng chính:

- Tầng client: giao diện Web, PWA và ứng dụng di động, cùng các thành phần gọi API.
- Tầng server: `Pumo.Api` xác thực yêu cầu, xử lý nghiệp vụ của 5 Epic và điều phối dịch vụ bên ngoài.
- Tầng cơ sở dữ liệu: PostgreSQL lưu tài khoản, ví, giao dịch, ngân sách, lịch định kỳ, thông báo và bản nháp Pumi.

Ứng dụng Web (React, Vite) và ứng dụng di động đóng gói bằng Capacitor là phía client. Cả hai gọi chung một API `Pumo.Api` qua HTTPS với tiền tố `/api/v1/*` và gửi kèm JWT. Phía server giữ toàn bộ quy định nghiệp vụ, kiểm tra quyền sở hữu dữ liệu theo người dùng và là nơi duy nhất đọc ghi PostgreSQL.

Nhóm chọn mô hình này vì số dư ví và lịch sử giao dịch phải nhất quán trên mọi thiết bị của cùng một người dùng. Khi quy định như "số dư ví nguồn không âm" hay "không sửa số tiền trên ví liên kết" nằm ở server, client không thể vượt qua dù gọi API trực tiếp. Client chỉ lo hiển thị và nhập liệu nên một mã React dùng được cho trình duyệt, PWA và di động.

Toàn bộ mã nằm trong một repository: `apps/web` cho giao diện, `apps/modules/*` và `apps/building-blocks/*` cho backend, `apps/xepay` cho ngân hàng mô phỏng phát triển, `Dockerfile` cho triển khai API trên cloud, `tests/` cho kiểm thử và `docs/` cho báo cáo. Phần TypeScript quản lý bằng pnpm workspace, phần .NET gom trong `Pumo.slnx`, còn `apphost.cs` (.NET Aspire) khởi động cùng lúc PostgreSQL, API, XePay và Web ở môi trường cục bộ.

Với nhóm bốn người, một repository giúp một thay đổi hợp đồng API và phần giao diện dùng nó nằm chung một pull request, CI kiểm tra cả hai cùng lúc. Báo cáo, AI Log và mã nguồn cũng đi cùng lịch sử commit, thuận tiện cho việc xuất báo cáo lịch sử commit theo yêu cầu môn học.

### Tầng Client

Tầng client cung cấp giao diện để người dùng và kiểm duyệt viên tương tác với Pumo. Một mã React (Vite, TypeScript) chạy trên trình duyệt, cài như PWA và đóng gói thành ứng dụng Android, iOS bằng Capacitor. Tầng client gồm các thành phần chính:

1. Giao diện theo tính năng: mỗi nhóm màn hình nằm trong `src/features`, gồm tài khoản và xác thực, ví và giao dịch, ngân sách và thống kê, định kỳ và thông báo, trợ lý Pumi, Mod Portal.
2. WorkspaceProvider và WorkspaceGateway: lớp trung gian theo kiểu cổng và bộ chuyển đổi. `HttpWorkspaceGateway` gọi API thật và gom dữ liệu từ các module Ledger, Planning, Recurring, Notifications thành một trạng thái chung cho giao diện; `LocalSandboxGateway` chạy dữ liệu mẫu ngay trên trình duyệt khi chưa bật server.
3. API Client: mỗi module server có một client HTTP riêng (`identity-api`, `ledger-api`, `planning-api`, `recurring-api`, `notifications-api`, `pumi-api`), gửi JWT trong header và nhận JSON. Thông báo được làm mới bằng cách hỏi lại server mỗi 15 giây và khi người dùng quay lại tab.

### Tầng Server

Tầng server là `Pumo.Api`, chạy .NET 10 với ASP.NET Core Minimal APIs. Mọi request đi qua middleware trước khi vào module nghiệp vụ:

- Bảo mật truyền tải & giới hạn tần suất: `UseForwardedHeaders` (`ForwardLimit = 2`) đọc đúng IP/HTTPS thật qua mạng nội bộ container và dải IP Cloudflare chính thức (cho phép bổ sung hoặc thay thế qua `Security:KnownProxyNetworks` / `Security:ReplaceDefaultProxyNetworks`); middleware gắn bộ header phòng thủ OWASP (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` trên Production HTTPS, đồng bộ cùng `_headers` CSP trên Cloudflare Pages). `RateLimiter` xoay vòng bộ nhớ bucket mỗi phút (gom tiền tố IPv6 `/64`) gồm policy `"auth"` trên 7 endpoint xác thực và đổi mật khẩu (mặc định 10 lượt/phút trên Production) và policy `"pumi-ai"` theo người dùng/IP cho các endpoint AI/OCR của Pumi (mặc định 12 lượt/phút trên Production), trả về HTTP 429 `ProblemDetails`. Trên Production, khi bật SePay, hệ thống bắt buộc tách riêng `SePay:TokenEncryptionKey` khác `SePay:ClientSecret` (fail-fast khi khởi động).
- Xử lý ngoại lệ: dữ liệu thân yêu cầu sai cú pháp JSON hoặc vượt giới hạn kích thước trả về HTTP 400/413 `ProblemDetails`; lỗi kiểm tra dữ liệu (gồm chặn ký tự điều khiển `NUL`) và vi phạm quy định nghiệp vụ trả về HTTP 422 kèm thông báo tiếng Việt; lỗi dịch vụ bên ngoài tạm thời không khả dụng hoặc quá thời gian (như Brevo Email, Google OAuth, SePay, Gemini) trả về HTTP 502/503; kết nối do client đóng sớm ghi nhận HTTP 499; các lỗi hệ thống khác trả về HTTP 500.
- CORS: chỉ cho phép các nguồn hợp lệ được cấu hình qua `Cors:AllowedOrigins` (Azure Static Web Apps, Cloudflare Pages, ứng dụng di động Capacitor và môi trường dev cục bộ).
- Xác thực & quản lý phiên: `IdentityAuthentication` kiểm tra JWT và đối chiếu phiên trong bảng `identity.sessions` còn hiệu lực, đúng vai trò User hoặc Mod; hỗ trợ khóa tạm 15 phút sau 5 lần nhập sai mật khẩu đối với User (miễn trừ khóa DoS cho Mod), kiểm tra mật khẩu constant-time chống dò tài khoản, nhận diện thiết bị cross-origin qua `X-Pumo-Device` băm theo từng tài khoản và các endpoint quản lý/thu hồi phiên (`/api/v1/identity/sessions`).

`Pumo.Api` chạy trong một tiến trình nhưng chia thành sáu module theo nghiệp vụ: Identity, Ledger, Planning, Recurring, Notifications và Pumi. Mỗi module có năm project theo thứ tự phụ thuộc từ ngoài vào trong:

| Tầng             | Trách nhiệm                                                                      |
| ---------------- | -------------------------------------------------------------------------------- |
| `API`            | Khai báo endpoint (Minimal API), đọc danh tính người dùng, gọi tầng Application. |
| `Application`    | Use case, kiểm tra dữ liệu bằng FluentValidation, xử lý sự kiện từ module khác.  |
| `Contracts`      | DTO, interface facade và sự kiện tích hợp mà module khác được phép dùng.         |
| `Domain`         | Thực thể và quy tắc nghiệp vụ, không phụ thuộc framework.                        |
| `Infrastructure` | `DbContext`, migration của schema riêng, repository và các tác vụ nền.           |

Module A chỉ được tham chiếu `Contracts` của module B. Quy tắc này được kiểm tra tự động trong `ArchitectureFitnessTests`, nên vi phạm ranh giới sẽ làm bộ kiểm thử thất bại. Mỗi module sở hữu một schema trong cơ sở dữ liệu `pumo` (ví dụ Ledger dùng schema `ledger`).

Nhóm không tách microservice vì quy mô đồ án và thời gian cài đặt khoảng ba tuần không đủ để vận hành nhiều dịch vụ, nhiều cơ sở dữ liệu và hàng đợi tin nhắn. Ngược lại, nếu gom hết vào một khối không ranh giới thì bốn thành viên dễ sửa chồng lên phần của nhau. Modular Monolith giữ việc triển khai đơn giản như một ứng dụng, nhưng mỗi Epic có module riêng: Epic 2 tương ứng Ledger, Epic 3 tương ứng Planning, Epic 4 gồm Recurring và Notifications, Epic 5 là Pumi, Epic 1 là Identity.

Bảng dưới cho biết trách nhiệm của từng module và Epic tương ứng.

| Module        | Epic   | Trách nhiệm                                                                                                              |
| ------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| Identity      | Epic 1 | Đăng ký bằng OTP, đăng nhập email hoặc Google, phiên và thiết bị, hồ sơ, kiểm duyệt tài khoản.                           |
| Ledger        | Epic 2 | Ví nguồn, ví mục đích, giao dịch thu chi, chuyển tiền nội bộ, đồng bộ ngân hàng, báo cáo dòng tiền.                      |
| Planning      | Epic 3 | Kỳ ngân sách, phân bổ hạn mức, kế hoạch tự động, mục tiêu tiết kiệm, cảnh báo ngưỡng.                                    |
| Recurring     | Epic 4 | Lịch thu chi định kỳ, sinh kỳ đến hạn, xác nhận hoặc bỏ qua kỳ.                                                          |
| Notifications | Epic 4 | Thông báo trong ứng dụng, cài đặt nhận email, hàng đợi gửi email.                                                        |
| Pumi          | Epic 5 | Nhận diện câu nhập và ảnh hóa đơn thành bản nháp, xác nhận ghi sổ; hỏi đáp số dư/thu chi, so sánh kỳ và gợi ý ngân sách. |

Trong mỗi module, request đi qua ba lớp giống mô hình phân lớp quen thuộc:

1. Lớp điều khiển (tầng `API`): các lớp `*Endpoints` nhận request, đọc danh tính người dùng từ JWT và gọi lớp dịch vụ.
2. Lớp dịch vụ (tầng `Application`): service, workflow và handler xử lý nghiệp vụ, kiểm tra quy định, phát sự kiện cho module khác.
3. Lớp truy cập dữ liệu (tầng `Infrastructure`): repository cài đặt bằng EF Core, `DbContext` riêng của module và bộ chuyển đổi tới dịch vụ ngoài như SePay Open Banking (OAuth 2.0 + mã hóa AES-256-GCM), XePay (mô phỏng dev), Google OAuth, Gemini AI/OCR và Brevo Email API qua HTTPS cổng 443.

Ngoài request của người dùng, server chạy các tác vụ nền: `ArchiveExpiryWorker` xóa ví đã lưu trữ quá 30 ngày, `BudgetPlanWorker` tạo kỳ ngân sách mới theo kế hoạch, `RecurringWorker` sinh kỳ định kỳ, `EmailDeliveryWorker` gửi email mỗi 10 giây và `UnclassifiedDigestWorker` nhắc giao dịch chưa phân loại mỗi ngày.

Các mẫu thiết kế chính được áp dụng ở tầng server:

| Mẫu thiết kế                       | Vị trí áp dụng trong Pumo                                                                                                                                                                                                                                                                                | Lý do chọn                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unit of Work                       | `PostgresUnitOfWork` mở một giao dịch PostgreSQL cho mọi `DbContext` trong cùng một request.                                                                                                                                                                                                             | Ghi giao dịch, cập nhật số dư và đánh giá ngân sách phải cùng thành công hoặc cùng hoàn tác.                                      |
| Repository                         | `ILedgerStore`, `IPlanningStore`, `IRecurringStore` ở tầng Application, cài đặt bằng EF Core.                                                                                                                                                                                                            | Use case không phụ thuộc EF Core, dễ thay bằng bản giả khi viết unit test.                                                        |
| Facade                             | `ILedgerQueryFacade`, `ILedgerCommandFacade`, `IPlanningCommandFacade` đặt trong `Contracts`.                                                                                                                                                                                                            | Module khác chỉ gọi qua một cửa, không đọc thẳng bảng của Ledger, giữ nguyên các quy định của Epic 2.                             |
| Publish-Subscribe trong tiến trình | `InProcessIntegrationEventBus` với `FinancialStateChangedEvent`, `LedgerEntryRemovedEvent`...                                                                                                                                                                                                            | Ledger không cần biết Planning hay Recurring phản ứng thế nào; sự kiện chạy trước khi commit nên không lệch dữ liệu.              |
| Adapter (Ports and Adapters)       | `IGoogleTokenVerifier` cho Google OAuth, `ISePayOAuthClient` và `ITokenProtector` cho SePay OAuth 2.0, `IBankGateway` cho XePay (dev), `IEmailSender` (`BrevoEmailSender` qua HTTPS 443), `IPumiTextRecognizer`, `IReceiptRecognizer` & `IPumiAssistantAi` cho Gemini/quy tắc, `WorkspaceGateway` ở Web. | Đổi nhà cung cấp ngân hàng, dịch vụ email, xác thực ngoài, mô hình AI hay chạy chế độ sandbox mà không sửa use case và giao diện. |
| Outbox                             | Bảng `movements` của XePay và `email_deliveries` của Notifications, kèm worker gửi lại.                                                                                                                                                                                                                  | Webhook và email không bị mất khi mạng lỗi; worker đọc bản ghi chưa gửi và gửi lại.                                               |

Ngoài ra, các thao tác ghi giao dịch, phân bổ ngân sách và tạo bản nháp Pumi nhận `requestId` để chống ghi trùng khi người dùng bấm hai lần hoặc client gửi lại. Các use case làm thay đổi số dư đều lấy khóa `pg_advisory_xact_lock` theo người dùng để các yêu cầu đồng thời không làm số dư âm.

### Tầng Cơ sở dữ liệu

Tầng này dùng PostgreSQL 18 với cơ sở dữ liệu `pumo`, chia sáu schema theo module để mỗi module chỉ đọc ghi bảng của mình:

- `identity`: tài khoản, phiên đăng nhập, mã OTP, thiết bị đã biết, lịch sử kiểm duyệt.
- `ledger`: ví nguồn, ví mục đích, giao dịch và kết nối ngân hàng SePay (`bank_connections` lưu access/refresh token mã hóa AES-256-GCM cùng `webhook_api_key` riêng theo từng người dùng).
- `planning`: kỳ ngân sách, phân bổ, kế hoạch, mục tiêu tiết kiệm và các khoản nạp, rút, chi.
- `recurring`: lịch định kỳ và các kỳ phát sinh.
- `notifications`: thông báo, cài đặt nhận email, lượt gửi email.
- `pumi`: bản nháp giao dịch và lịch sử tương tác trợ lý.

Mỗi module quản lý một migration khởi tạo riêng bằng EF Core và tự động áp dụng khi khởi động API nếu bật `Database:MigrateOnStartup=true`. Khi một thao tác cần ghi vào nhiều schema, các `DbContext` dùng chung một kết nối và một giao dịch PostgreSQL nên dữ liệu luôn nhất quán; ngay khi kết thúc giao dịch, `ScopedDatabaseSession` giải phóng kết nối vật lý về Npgsql pool trước khi gọi các dịch vụ HTTP bên ngoài (Brevo, Gemini) và xóa `ChangeTracker` nếu hoàn tác. Hạ tầng hỗ trợ cả PostgreSQL 18 cục bộ qua .NET Aspire lẫn PostgreSQL cloud trên Supabase (chuẩn hóa URI `postgresql://`, `SSL Mode=Require` và tương thích transaction pooler cổng `6543` / `pgbouncer=true`). XePay dùng cơ sở dữ liệu riêng chỉ trong môi trường phát triển/mô phỏng. Cấu trúc chi tiết của từng bảng được trình bày ở mục Thiết kế dữ liệu.

### Công nghệ sử dụng

| Thành phần            | Công nghệ                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Giao diện             | React 19, TypeScript, Vite 8, Tailwind CSS 4; triển khai Web/PWA trên Cloudflare Pages; Capacitor 8 đóng gói Android, iOS.                                                                      |
| API nghiệp vụ         | .NET 10, ASP.NET Core Minimal APIs, FluentValidation, OpenAPI & Scalar; đóng gói Docker triển khai trên Render.                                                                                 |
| Truy cập dữ liệu      | Entity Framework Core với Npgsql; mỗi module một `DbContext` và migration khởi tạo riêng theo schema.                                                                                           |
| Cơ sở dữ liệu         | PostgreSQL 18 (cục bộ & Supabase cloud), cơ sở dữ liệu `pumo` chia 6 schema (23 bảng) theo module.                                                                                              |
| Xác thực & Bảo mật    | JWT Bearer (claim `sub`, `sid`), Google OAuth 2.0 (`Google.Apis.Auth`), mã hóa token ngân hàng bằng AES-256-GCM.                                                                                |
| Dịch vụ bên ngoài     | SePay Open Banking (OAuth 2.0 đa người dùng & Webhook Apikey riêng); Brevo Transactional Email API (HTTPS 443); Google Gemini API (văn bản & OCR hóa đơn); XePay (giả lập dev qua HMAC-SHA256). |
| Điều phối và kiểm thử | .NET Aspire điều phối cục bộ; xUnit cho kiểm thử tích hợp & kiểm thử kiến trúc (`ArchitectureFitnessTests`).                                                                                    |

### Mô hình C4

Theo gợi ý tham khảo C4 Model của biểu mẫu, kiến trúc được mô tả thêm ở ba mức: ngữ cảnh hệ thống, các khối triển khai và thành phần bên trong API.

#### Ngữ cảnh hệ thống (Context)

Người dùng quản lý tài chính cá nhân và duyệt các giao dịch do Pumi gợi ý. Kiểm duyệt viên dùng Mod Portal để quản lý tài khoản. SePay Open Banking cho phép từng người dùng ủy quyền qua OAuth 2.0, gửi biến động tức thời qua webhook (kèm `Apikey` riêng) và cung cấp lịch sử để Pumo đối soát các giao dịch còn thiếu.

![C4 Context của Pumo với hai tác nhân và bốn hệ thống bên ngoài](assets/vn-38-c4-context.png)

[Sơ đồ Context dạng SVG](assets/vn-38-c4-context.svg)

#### Các khối triển khai (Container)

Web/PWA (triển khai trên Cloudflare Pages) và ứng dụng di động (Capacitor) gọi cùng một API `Pumo.Api` (đóng gói Docker `.NET 10` triển khai trên Render) qua HTTPS/JSON kèm JWT Bearer. API xử lý nghiệp vụ, mã hóa token ngân hàng bằng AES-256-GCM, chạy các tác vụ nền và đọc ghi PostgreSQL 18 (Supabase). API tích hợp Google OAuth 2.0 cho đăng nhập, Google Gemini API để nhận diện câu nhập và OCR ảnh hóa đơn, SePay Open Banking cho đồng bộ tài khoản ngân hàng đa người dùng và Brevo Transactional Email API qua HTTPS cổng 443 để gửi mã OTP và email thông báo (tránh bị chặn cổng SMTP 25/465/587 trên hạ tầng PaaS).

![C4 Container của Pumo với hai ứng dụng khách, API, PostgreSQL và các kết nối ngoài](assets/vn-38-c4-container.png)

[Sơ đồ Container dạng SVG](assets/vn-38-c4-container.svg)

Ở môi trường phát triển cục bộ không có khóa dịch vụ ngoài, nhóm vẫn giữ `XePay` làm ngân hàng giả lập, bộ phân tích tiếng Việt cục bộ làm fallback cho Pumi khi chưa cấu hình Gemini, và `LocalSandboxGateway` trên trình duyệt cho phép trải nghiệm ngoại tuyến.

#### Thành phần bên trong API (Component)

`Pumo.Api` triển khai theo kiến trúc **Modular Monolith**. Sáu module chạy trong cùng tiến trình và công bố hợp đồng qua project `Contracts`. Sơ đồ thể hiện các tương tác tiêu biểu. Chẳng hạn, khi người dùng xác nhận nháp Pumi hoặc ghi giao dịch mới cho một kỳ định kỳ, module tương ứng gọi Ledger để ghi sổ. Planning nhận sự kiện thay đổi tài chính và yêu cầu Notifications phát cảnh báo khi ngân sách đạt ngưỡng.

![C4 Component của Pumo.Api với sáu module nghiệp vụ và các luồng ghi sổ, cảnh báo, xác thực](assets/vn-38-c4-component.png)

[Sơ đồ Component dạng SVG](assets/vn-38-c4-component.svg)

Mỗi module có `DbContext` và migration riêng. Với thao tác liên quan đến nhiều module, các `DbContext` tham gia cùng một giao dịch PostgreSQL. Ví dụ, khi người dùng duyệt nháp Pumi, việc tạo bút toán trong Ledger và đánh dấu nháp đã ghi sổ cùng thành công hoặc cùng hoàn tác. Cách tổ chức này giữ trách nhiệm dữ liệu theo module và bảo đảm sổ giao dịch nhất quán khi một bước xử lý gặp lỗi.

## Sơ đồ lớp

Sơ đồ lớp tổng thể hiện các lớp xử lý của `Pumo.Api` theo ba lớp. `Program` khởi tạo ứng dụng và middleware; middleware chuyển request tới lớp endpoint của module; endpoint gọi các service; service truy cập repository. Mỗi cột là một module. Lời gọi giữa các module qua facade và sự kiện đã trình bày ở mục Tầng Server.

![Sơ đồ lớp hệ thống Pumo theo Controller Layer, Service Layer và Data Access Layer](assets/vn-40-class-overview.png)

[Sơ đồ lớp tổng dạng SVG](assets/vn-40-class-overview.svg)

## Đặc tả các lớp

Mục này đặc tả các lớp endpoint, service và repository của từng module, theo thứ tự từ Epic 1 đến Epic 5. Thuộc tính của service là các thành phần được tiêm qua hàm khởi tạo.

### Lớp IdentityEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/identity` cho người dùng và `/api/v1/mod` cho kiểm duyệt viên.

Phương thức:

| STT | Thao tác                                         | Phạm vi | Ràng buộc                      | Mô tả                                                                                          |
| --- | ------------------------------------------------ | ------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| 1   | /registration/request, /registration/confirm     | public  | POST                           | Gửi và xác nhận mã đăng ký.                                                                    |
| 2   | /password/reset/request, /password/reset/confirm | public  | POST                           | Gửi và xác nhận mã khôi phục mật khẩu.                                                         |
| 3   | /login, /google                                  | public  | POST                           | Đăng nhập bằng email hoặc tài khoản Google, trả về JWT.                                        |
| 4   | /google/config                                   | public  | GET                            | Trả về Google OAuth `clientId` công khai cho client khởi tạo đăng nhập.                        |
| 5   | /logout                                          | public  | POST, Auth Required            | Đăng xuất, thu hồi phiên hiện tại hoặc mọi phiên.                                              |
| 6   | /sessions, /sessions/{id}                        | public  | GET, DELETE, Auth Required     | Liệt kê phiên đang hoạt động (đánh dấu phiên hiện tại) và thu hồi một phiên hoặc mọi thiết bị. |
| 7   | /profile                                         | public  | GET, PUT, Auth Required        | Xem và sửa hồ sơ.                                                                              |
| 8   | /password                                        | public  | PUT, Auth Required, Rate Limit | Đổi mật khẩu (áp dụng giới hạn tần suất `"auth"`).                                             |
| 9   | /api/v1/mod/accounts, /api/v1/mod/history        | public  | GET, vai trò Mod               | Tìm tài khoản và xem lịch sử kiểm duyệt.                                                       |
| 10  | /api/v1/mod/accounts/{id}/lock                   | public  | PUT, vai trò Mod               | Khóa hoặc mở khóa tài khoản.                                                                   |

### Lớp IdentityAuthentication

Lớp tĩnh cấu hình xác thực JWT cho toàn bộ API.

Phương thức:

| STT | Thao tác                                  | Phạm vi | Ràng buộc | Mô tả                                                                                    |
| --- | ----------------------------------------- | ------- | --------- | ---------------------------------------------------------------------------------------- |
| 1   | AddPumoAuthentication(services, key, ...) | public  | static    | Đăng ký JWT Bearer; mỗi request kiểm tra phiên trong token còn hiệu lực và đúng vai trò. |
| 2   | AddBearerDocumentation(options)           | public  | static    | Khai báo cơ chế Bearer cho tài liệu API.                                                 |

### Lớp SessionService

Xử lý đăng nhập và vòng đời phiên.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store         | private | Not Null, kiểu `IIdentityStore`         | Repository đọc ghi dữ liệu của module.           |
| 3   | clock         | private | Not Null, kiểu `TimeProvider`           | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 4   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.         |
| 5   | hasher        | private | Not Null, kiểu `IPasswordHasherPort`    | Băm và kiểm tra mật khẩu, mã OTP.                |

Phương thức:

| STT | Thao tác                                             | Phạm vi | Ràng buộc                            | Mô tả                                                                                                  |
| --- | ---------------------------------------------------- | ------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| 1   | LoginAsync(email, password, moderator, deviceId)     | public  | Tài khoản đúng vai trò, chưa bị khóa | Kiểm tra mật khẩu, tạo phiên (30 ngày với User, 1 ngày với Mod), ghi thiết bị mới và báo `new-device`. |
| 2   | LoginGoogleAsync(subject, email, displayName, ...)   | public  | Chỉ vai trò User                     | Đăng nhập Google; tạo tài khoản mới nếu email chưa có.                                                 |
| 3   | IsActiveAsync(accountId, sessionId, role)            | public  |                                      | Kiểm tra phiên còn hiệu lực.                                                                           |
| 4   | ListActiveAsync(accountId, currentSessionId)         | public  |                                      | Liệt kê các phiên đang hoạt động kèm nhãn thiết bị, thời điểm đăng nhập và cờ phiên hiện tại.          |
| 5   | RevokeAsync(accountId, sessionId), RevokeOthersAsync | public  |                                      | Thu hồi một phiên chỉ định, các thiết bị khác hoặc toàn bộ thiết bị của tài khoản.                     |

### Lớp VerificationService

Gửi và xác nhận mã OTP khi đăng ký và khôi phục mật khẩu.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store         | private | Not Null, kiểu `IIdentityStore`         | Repository đọc ghi dữ liệu của module.           |
| 3   | clock         | private | Not Null, kiểu `TimeProvider`           | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 4   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.         |
| 5   | hasher        | private | Not Null, kiểu `IPasswordHasherPort`    | Băm và kiểm tra mật khẩu, mã OTP.                |
| 6   | sessions      | private | Not Null, kiểu `SessionService`         | Tạo và thu hồi phiên đăng nhập.                  |

Phương thức:

| STT | Thao tác                                    | Phạm vi | Ràng buộc                             | Mô tả                                                    |
| --- | ------------------------------------------- | ------- | ------------------------------------- | -------------------------------------------------------- |
| 1   | RequestCodeAsync(email, purpose, ...)       | public  | Tối đa 3 mã trong 15 phút             | Sinh mã 6 chữ số, hết hạn sau 5 phút, rồi gửi email.     |
| 2   | ConfirmCodeAsync(email, purpose, code, ...) | public  | Mã còn hạn, sai quá 3 lần thì khóa mã | Tạo tài khoản hoặc đặt lại mật khẩu và thu hồi phiên cũ. |

### Lớp AccountService

Quản lý hồ sơ và mật khẩu của người dùng.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store         | private | Not Null, kiểu `IIdentityStore`         | Repository đọc ghi dữ liệu của module.           |
| 3   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.         |
| 4   | hasher        | private | Not Null, kiểu `IPasswordHasherPort`    | Băm và kiểm tra mật khẩu, mã OTP.                |
| 5   | sessions      | private | Not Null, kiểu `SessionService`         | Tạo và thu hồi phiên đăng nhập.                  |

Phương thức:

| STT | Thao tác                                       | Phạm vi | Ràng buộc        | Mô tả                                                      |
| --- | ---------------------------------------------- | ------- | ---------------- | ---------------------------------------------------------- |
| 1   | ProfileAsync(id, name)                         | public  |                  | Xem hồ sơ, cập nhật tên hiển thị nếu có.                   |
| 2   | ChangePasswordAsync(id, previous, replacement) | public  | Mật khẩu cũ đúng | Đổi mật khẩu, thu hồi mọi phiên và báo `password-changed`. |

### Lớp ModerationService

Nghiệp vụ của kiểm duyệt viên.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                            | Mô tả                                            |
| --- | ---------- | ------- | ------------------------------------ | ------------------------------------------------ |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`         | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store      | private | Not Null, kiểu `IIdentityStore`      | Repository đọc ghi dữ liệu của module.           |
| 3   | clock      | private | Not Null, kiểu `TimeProvider`        | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 4   | sessions   | private | Not Null, kiểu `SessionService`      | Tạo và thu hồi phiên đăng nhập.                  |
| 5   | hasher     | private | Not Null, kiểu `IPasswordHasherPort` | Băm và kiểm tra mật khẩu, mã OTP.                |

Phương thức:

| STT | Thao tác                                    | Phạm vi | Ràng buộc             | Mô tả                                                              |
| --- | ------------------------------------------- | ------- | --------------------- | ------------------------------------------------------------------ |
| 1   | SearchAsync(query)                          | public  | Vai trò Mod           | Tìm tài khoản người dùng.                                          |
| 2   | SetLockAsync(modId, userId, locked, reason) | public  | Vai trò Mod, có lý do | Khóa hoặc mở khóa, ghi lịch sử kiểm duyệt, thu hồi phiên khi khóa. |
| 3   | ModHistoryAsync()                           | public  | Vai trò Mod           | Xem lịch sử kiểm duyệt.                                            |
| 4   | EnsureBootstrapModeratorAsync(...)          | public  | Chạy khi khởi động    | Tạo tài khoản kiểm duyệt viên mặc định nếu chưa có.                |

### Lớp IIdentityStore

Interface repository của Identity, được `EfIdentityStore` cài đặt bằng EF Core trên schema `identity`.

Phương thức:

| STT | Thao tác                                                                     | Phạm vi | Ràng buộc               | Mô tả                                 |
| --- | ---------------------------------------------------------------------------- | ------- | ----------------------- | ------------------------------------- |
| 1   | FindAccountByEmailAsync, FindAccountByIdAsync, FindByGoogleSubjectAsync      | public  |                         | Tìm tài khoản.                        |
| 2   | AddAccountAsync(account), EmailExistsAsync(email)                            | public  | Email không trùng       | Thêm tài khoản, kiểm tra trùng email. |
| 3   | AddChallengeAsync, FindLatestActiveChallengeAsync, CountChallengesSinceAsync | public  |                         | Lưu, tìm và đếm mã OTP.               |
| 4   | AddSessionAsync, IsSessionActiveAsync, RevokeSessionsAsync                   | public  |                         | Tạo, kiểm tra, thu hồi phiên.         |
| 5   | FindKnownDeviceAsync, AddKnownDeviceAsync                                    | public  |                         | Tra cứu và ghi thiết bị đã biết.      |
| 6   | SearchUsersAsync, AddModActionAsync, ListModHistoryAsync                     | public  |                         | Phục vụ kiểm duyệt.                   |
| 7   | SaveChangesAsync()                                                           | public  | Trong giao dịch đang mở | Lưu thay đổi xuống PostgreSQL.        |

### Lớp LedgerEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/ledger`; mọi endpoint yêu cầu JWT vai trò User. Cùng tầng API của module Ledger còn có `SePayEndpoints` cho tích hợp ngân hàng thực tế SePay Open Banking (OAuth 2.0 đa người dùng và webhook có `Apikey` riêng) và `XePayEndpoints` cho ngân hàng mô phỏng cục bộ (webhook ký HMAC-SHA256 trong header `X-XePay-Signature`).

Phương thức:

| STT | Thao tác                                               | Phạm vi | Ràng buộc         | Mô tả                                                         |
| --- | ------------------------------------------------------ | ------- | ----------------- | ------------------------------------------------------------- |
| 1   | /source-wallets                                        | public  | GET, POST         | Xem danh sách hoặc tạo ví nguồn.                              |
| 2   | /source-wallets/{id}                                   | public  | PUT               | Sửa thông tin ví nguồn.                                       |
| 3   | /source-wallets/{id}/archive, /restore                 | public  | POST              | Lưu trữ hoặc khôi phục ví nguồn.                              |
| 4   | /source-wallets/{id}/unlink                            | public  | POST              | Ngắt liên kết ngân hàng.                                      |
| 5   | /purpose-wallets, /purpose-wallets/{id}                | public  | GET, POST, PUT    | Xem, tạo, sửa ví mục đích.                                    |
| 6   | /purpose-wallets/{id}/status                           | public  | PUT               | Tạm dừng hoặc mở lại ví mục đích.                             |
| 7   | /transactions                                          | public  | GET, POST         | Xem lịch sử hoặc ghi giao dịch thủ công.                      |
| 8   | /transactions/{id}                                     | public  | PUT, DELETE       | Sửa hoặc xóa giao dịch thủ công.                              |
| 9   | /transactions/{id}/classification                      | public  | PUT               | Duyệt phân loại giao dịch đồng bộ.                            |
| 10  | /internal-transfers/manual, /pair, /manual-counterpart | public  | POST              | Chuyển tiền nội bộ và ghép giao dịch chuyển.                  |
| 11  | /report                                                | public  | GET               | Báo cáo dòng tiền theo khoảng ngày.                           |
| 12  | /api/v1/xepay/accounts, /links, /links/{walletId}/sync | public  | GET, POST         | Liên kết tài khoản ngân hàng mô phỏng XePay và đồng bộ (dev). |
| 13  | /api/v1/xepay/webhook                                  | public  | POST, chữ ký HMAC | Nhận biến động số dư từ ngân hàng mô phỏng XePay (dev).       |

### Lớp SePayEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/sepay` phục vụ kết nối ngân hàng thực tế theo từng người dùng qua SePay OAuth 2.0 Popup và nhận biến động qua webhook.

Phương thức:

| STT | Thao tác                                  | Phạm vi | Ràng buộc                                      | Mô tả                                                                                               |
| --- | ----------------------------------------- | ------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | /status                                   | public  | GET, Auth Required                             | Kiểm tra cấu hình SePay và trạng thái kết nối OAuth hiện tại của người dùng.                        |
| 2   | /oauth/start, /oauth/complete             | public  | POST, Auth Required                            | Sinh URL ủy quyền OAuth kèm `state` chống CSRF và đổi `code` lấy token truy cập.                    |
| 3   | /connection                               | public  | DELETE, Auth Required                          | Ngắt kết nối OAuth SePay của người dùng và thu hồi/xóa token đã mã hóa.                             |
| 4   | /accounts, /links, /links/{walletId}/sync | public  | GET, POST, Auth Required                       | Liệt kê tài khoản ngân hàng trên SePay, liên kết vào ví nguồn và đồng bộ thủ công.                  |
| 5   | /oauth/mobile-callback                    | public  | GET, AllowAnonymous                            | Trang cầu nối chuyển hướng deep-link `vn.pumo.finance://oauth/sepay` về ứng dụng di động Capacitor. |
| 6   | /webhook/{userId}                         | public  | POST, header `Authorization: Apikey <userKey>` | Nhận biến động giao dịch thực tế từ SePay, xác thực khóa riêng theo `userId`.                       |

### Lớp WalletService

Quản lý vòng đời ví nguồn và ví mục đích.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                                   | Mô tả                                                     |
| --- | ---------- | ------- | ------------------------------------------- | --------------------------------------------------------- |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng.          |
| 2   | store      | private | Not Null, kiểu `ILedgerStore`               | Repository đọc ghi dữ liệu của module.                    |
| 3   | events     | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.                    |
| 4   | clock      | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.            |
| 5   | calendar   | private | Not Null, kiểu `IWalletBudgetCalendar`      | Lấy ngày kết thúc kỳ ngân sách khi khôi phục ví liên kết. |

Phương thức:

| STT | Thao tác                                        | Phạm vi | Ràng buộc                                          | Mô tả                                                                                 |
| --- | ----------------------------------------------- | ------- | -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | CreateWalletAsync(userId, name, openingBalance) | public  | Tối đa 20 ví nguồn, 100 ví tất cả; tên không trùng | Tạo ví nguồn thủ công với số dư ban đầu.                                              |
| 2   | CreatePurposeAsync(userId, name)                | public  | Tên không trùng                                    | Tạo ví mục đích.                                                                      |
| 3   | UpdateSourceAsync, UpdatePurposeAsync           | public  | Ví thuộc người dùng                                | Đổi tên, màu, biểu tượng.                                                             |
| 4   | SetPurposeStatusAsync(userId, id, active)       | public  |                                                    | Tạm dừng hoặc mở lại ví mục đích; khi tạm dừng phát `PurposeWalletPausedEvent`.       |
| 5   | ArchiveAsync(owner, id)                         | public  |                                                    | Xóa hẳn ví chưa có giao dịch và số dư bằng 0; ví đã có giao dịch chuyển sang lưu trữ. |
| 6   | RestoreAsync(owner, id, name)                   | public  | Trong 30 ngày kể từ lúc lưu trữ                    | Khôi phục ví đã lưu trữ.                                                              |
| 7   | UnlinkAsync(owner, id, accountId, balance)      | public  | Ví đã đối soát, số dư khớp                         | Ngắt liên kết ngân hàng, ví trở về dạng thủ công.                                     |

### Lớp LedgerService

Ghi nhận, sửa, xóa, phân loại giao dịch và cung cấp facade cho module khác.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                                   | Mô tả                                            |
| --- | ---------- | ------- | ------------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store      | private | Not Null, kiểu `ILedgerStore`               | Repository đọc ghi dữ liệu của module.           |
| 3   | clock      | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 4   | events     | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.           |

Phương thức:

| STT | Thao tác                                         | Phạm vi | Ràng buộc                                                                 | Mô tả                                                                   |
| --- | ------------------------------------------------ | ------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | RecordAsync(userId, requestId, walletId, ...)    | public  | Ví nguồn thủ công, số dư không âm, tối đa 200 giao dịch thủ công mỗi ngày | Ghi khoản thu hoặc chi thủ công và cập nhật số dư.                      |
| 2   | ChangeManualAsync(userId, id, ..., remove)       | public  | Chỉ giao dịch của ví thủ công                                             | Sửa hoặc xóa giao dịch, hoàn chênh lệch vào đúng ví nguồn.              |
| 3   | ClassifyAsync(userId, entryId, purposeId)        | public  | Giao dịch đồng bộ, ví mục đích đang hoạt động                             | Gắn ví mục đích cho giao dịch trong hàng đợi chờ duyệt.                 |
| 4   | ListEntriesAsync(userId, limit, offset)          | public  | limit từ 1 đến 200                                                        | Lấy lịch sử giao dịch theo trang.                                       |
| 5   | RecordManualEntryInTransactionAsync(cmd)         | public  | Gọi trong giao dịch đang mở                                               | Cài đặt `ILedgerCommandFacade`, dùng cho Recurring và Pumi ghi sổ.      |
| 6   | GetConfirmedBalanceAsync, GetPeriodSnapshotAsync | public  |                                                                           | Cài đặt `ILedgerQueryFacade`, cung cấp số dư và số đã chi cho Planning. |

### Lớp LedgerTransfers

Xử lý chuyển tiền nội bộ giữa các ví nguồn.

Thuộc tính:

| STT | Tên              | Phạm vi | Ràng buộc                                   | Mô tả                                                |
| --- | ---------------- | ------- | ------------------------------------------- | ---------------------------------------------------- |
| 1   | unitOfWork       | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng.     |
| 2   | store            | private | Not Null, kiểu `ILedgerStore`               | Repository đọc ghi dữ liệu của module.               |
| 3   | ledger           | private | Not Null, kiểu `LedgerService`              | Dùng chung kiểm tra hạn mức giao dịch thủ công.      |
| 4   | recurringQueries | private | Not Null, kiểu `IRecurringQueryFacade`      | Kiểm tra giao dịch có đang gắn với kỳ định kỳ không. |
| 5   | clock            | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.       |
| 6   | events           | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.               |

Phương thức:

| STT | Thao tác                                                            | Phạm vi | Ràng buộc                                 | Mô tả                                                                       |
| --- | ------------------------------------------------------------------- | ------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| 1   | TransferManualAsync(userId, requestId, fromId, toId, amount, ...)   | public  | Hai ví nguồn thủ công, ví chuyển đủ số dư | Tạo một chân chi và một chân thu cùng `TransferId`; tổng tài sản không đổi. |
| 2   | PairTransferAsync(userId, outgoingId, incomingId)                   | public  | Hai giao dịch chưa thuộc lượt chuyển nào  | Ghép hai giao dịch đồng bộ thành một lượt chuyển nội bộ.                    |
| 3   | CreateManualCounterpartAsync(userId, linkedEntryId, manualWalletId) | public  | Giao dịch đồng bộ chưa gắn mục tiêu       | Tạo chân đối ứng trên ví thủ công cho giao dịch của ví liên kết.            |

### Lớp BankSynchronization

Liên kết ví với ngân hàng và đồng bộ biến động.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                                   | Mô tả                                            |
| --- | ---------- | ------- | ------------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store      | private | Not Null, kiểu `ILedgerStore`               | Repository đọc ghi dữ liệu của module.           |
| 3   | wallets    | private | Not Null, kiểu `WalletService`              | Kiểm tra hạn mức số ví khi liên kết ví mới.      |
| 4   | clock      | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 5   | notices    | private | Not Null, kiểu `INotificationPublisher`     | Phát thông báo lỗi đồng bộ (`sync-error`).       |
| 6   | events     | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.           |

Phương thức:

| STT | Thao tác                                                | Phạm vi | Ràng buộc                                                                         | Mô tả                                                               |
| --- | ------------------------------------------------------- | ------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | LinkAsync(userId, provider, account, ...)               | public  | Tài khoản và tên ví chưa được liên kết                                            | Tạo ví liên kết mới hoặc chuyển ví thủ công thành ví liên kết.      |
| 2   | ApplyMovementAsync(provider, movement, expectedOwnerId) | public  | Bỏ qua biến động trùng hoặc trước lúc liên kết; lọc theo `expectedOwnerId` nếu có | Ghi giao dịch chưa phân loại từ webhook và cập nhật số dư.          |
| 3   | SynchronizeAsync(owner, walletId, provider, gateway)    | public  | Liên kết không đổi trong lúc đồng bộ                                              | Đọc lịch sử từ ngân hàng, bổ sung biến động còn thiếu rồi đối soát. |
| 4   | ReconcileAsync(userId, provider, account)               | public  | Ví liên kết thuộc người dùng                                                      | Cập nhật số dư theo ngân hàng và đóng thông báo lỗi đồng bộ.        |
| 5   | NotifySyncFailureAsync(userId, walletId)                | public  | Ví liên kết                                                                       | Đánh dấu ví chờ đối soát và gửi thông báo.                          |

### Lớp SePayConnectionService

Điều phối kết nối SePay OAuth 2.0 đa người dùng, tự động làm mới token, cấp cổng ngân hàng theo phiên người dùng và xác thực khóa webhook riêng.

Thuộc tính:

| STT | Tên         | Phạm vi | Ràng buộc                          | Mô tả                                                    |
| --- | ----------- | ------- | ---------------------------------- | -------------------------------------------------------- |
| 1   | unitOfWork  | private | Not Null, kiểu `IUnitOfWork`       | Mở giao dịch PostgreSQL và khóa theo người dùng.         |
| 2   | store       | private | Not Null, kiểu `ILedgerStore`      | Đọc ghi `BankConnection` trong bảng `bank_connections`.  |
| 3   | clock       | private | Not Null, kiểu `TimeProvider`      | Kiểm tra hạn access token và thời gian đồng bộ.          |
| 4   | protector   | private | Nullable, kiểu `ITokenProtector`   | Mã hóa và giải mã access/refresh token bằng AES-256-GCM. |
| 5   | oauthClient | private | Nullable, kiểu `ISePayOAuthClient` | Gọi SePay OAuth/Open Banking API và đăng ký webhook.     |

Phương thức:

| STT | Thao tác                                                 | Phạm vi | Ràng buộc                                   | Mô tả                                                                                             |
| --- | -------------------------------------------------------- | ------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | GetStatusAsync(userId, xePayEnabled)                     | public  |                                             | Trả về trạng thái cấu hình SePay/XePay và thông tin kết nối hiện có của người dùng.               |
| 2   | BuildAuthorizeUrl(redirectUri, state)                    | public  | Đã cấu hình SePay `ClientId`/`ClientSecret` | Sinh URL ủy quyền OAuth 2.0 trên SePay kèm `state` đã ký chống CSRF.                              |
| 3   | CompleteOAuthAsync(userId, code, redirectUri, ...)       | public  | `code` hợp lệ                               | Đổi `code` lấy token, mã hóa AES-256-GCM, xoay hoặc đăng ký `webhookApiKey` riêng và lưu kết nối. |
| 4   | DisconnectAsync(userId)                                  | public  |                                             | Thu hồi webhook từ xa (nếu có) và xóa kết nối OAuth SePay khỏi `ledger.bank_connections`.         |
| 5   | GetValidAccessTokenAsync(userId), CreateUserGateway(...) | public  | Người dùng đã kết nối SePay                 | Tự làm mới access token trước khi hết hạn và tạo `IBankGateway` cô lập theo từng người dùng.      |
| 6   | VerifyWebhookSecretAsync(userId, suppliedSecret)         | public  | So sánh constant-time                       | Xác thực khóa `Apikey` trên webhook gửi tới `/api/v1/sepay/webhook/{userId}`.                     |

### Lớp LedgerReports

Tính báo cáo dòng tiền theo khoảng ngày.

Thuộc tính:

| STT | Tên   | Phạm vi | Ràng buộc                     | Mô tả                                  |
| --- | ----- | ------- | ----------------------------- | -------------------------------------- |
| 1   | store | private | Not Null, kiểu `ILedgerStore` | Repository đọc ghi dữ liệu của module. |

Phương thức:

| STT | Thao tác                        | Phạm vi | Ràng buộc          | Mô tả                                                |
| --- | ------------------------------- | ------- | ------------------ | ---------------------------------------------------- |
| 1   | ReportAsync(userId, start, end) | public  | Khoảng ngày hợp lệ | Tổng hợp thu chi theo ví mục đích trong khoảng ngày. |

### Lớp ILedgerStore

Interface repository của Ledger, được `EfLedgerStore` cài đặt bằng EF Core trên schema `ledger`.

Phương thức:

| STT | Thao tác                                                              | Phạm vi | Ràng buộc               | Mô tả                                                             |
| --- | --------------------------------------------------------------------- | ------- | ----------------------- | ----------------------------------------------------------------- |
| 1   | FindSourceWalletAsync, FindPurposeWalletAsync                         | public  | Lọc theo người dùng     | Lấy ví nguồn chưa lưu trữ, ví mục đích.                           |
| 2   | FindEntryAsync, FindEntryIncludingDeletedByRequestAsync               | public  | Lọc theo người dùng     | Lấy giao dịch; tìm theo mã yêu cầu để chống ghi trùng.            |
| 3   | ProviderMovementExistsAsync(walletId, providerEventId)                | public  |                         | Kiểm tra biến động ngân hàng đã được ghi chưa.                    |
| 4   | CountWalletsAsync, CountManualEntriesCreatedInRangeAsync              | public  |                         | Đếm số ví và số giao dịch thủ công để kiểm tra hạn mức.           |
| 5   | AddEntryAsync, AddSourceWalletAsync, AddPurposeWalletAsync            | public  |                         | Thêm giao dịch hoặc ví mới.                                       |
| 6   | FindBankConnectionAsync, AddBankConnectionAsync, RemoveBankConnection | public  | Lọc theo `userId`       | Quản lý kết nối SePay OAuth trong bảng `ledger.bank_connections`. |
| 7   | SaveChangesAsync()                                                    | public  | Trong giao dịch đang mở | Lưu thay đổi xuống PostgreSQL.                                    |

### Lớp IBankGateway

Interface cổng ngân hàng dùng chung cho `BankSynchronization`, được `XePayGateway` cài đặt cho môi trường phát triển/mô phỏng và adapter theo phiên OAuth SePay cho từng người dùng.

Phương thức:

| STT | Thao tác               | Phạm vi | Ràng buộc                       | Mô tả                                                                      |
| --- | ---------------------- | ------- | ------------------------------- | -------------------------------------------------------------------------- |
| 1   | ListAccountsAsync()    | public  |                                 | Lấy danh sách tài khoản bên ngân hàng để người dùng chọn liên kết.         |
| 2   | ReadAccountAsync(id)   | public  | Tài khoản tồn tại bên ngân hàng | Đọc số dư hiện tại và thời điểm xác nhận số dư.                            |
| 3   | ListMovementsAsync(id) | public  |                                 | Lấy lịch sử biến động để bổ sung giao dịch còn thiếu khi đồng bộ thủ công. |

### Lớp ISePayOAuthClient

Interface giao tiếp trực tiếp với SePay Open Banking API qua HTTPS, được `SePayOAuthClient` cài đặt bằng `HttpClient`.

Phương thức:

| STT | Thao tác                               | Phạm vi | Ràng buộc                     | Mô tả                                                                                              |
| --- | -------------------------------------- | ------- | ----------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | BuildAuthorizeUrl, ExchangeCodeAsync   | public  | `code` hợp lệ từ SePay OAuth  | Tạo URL ủy quyền OAuth và đổi authorization code lấy cặp `access_token`, `refresh_token`.          |
| 2   | RefreshTokenAsync(refreshToken)        | public  | `refreshToken` còn hiệu lực   | Làm mới `access_token` khi sắp hết hạn.                                                            |
| 3   | ListAccountsAsync, ListMovementsAsync  | public  | Bearer `access_token`         | Đọc danh sách tài khoản ngân hàng và phân trang lịch sử giao dịch (tối đa 500 dòng, khử trùng ID). |
| 4   | EnsureWebhookAsync, DeleteWebhookAsync | public  | `PublicWebhookBaseUrl` hợp lệ | Tự động tạo, cập nhật xoay khóa `PATCH` hoặc xóa webhook đẩy biến động về `Pumo.Api`.              |

### Lớp ITokenProtector

Interface bảo vệ khóa bí mật tại tầng lưu trữ, được `AesGcmTokenProtector` cài đặt bằng thuật toán mã hóa xác thực **AES-256-GCM** (khóa dẫn xuất từ cấu hình bảo mật server).

Phương thức:

| STT | Thao tác              | Phạm vi | Ràng buộc                | Mô tả                                                           |
| --- | --------------------- | ------- | ------------------------ | --------------------------------------------------------------- |
| 1   | Protect(plaintext)    | public  | Chuỗi không rỗng         | Mã hóa OAuth token cùng nonce ngẫu nhiên và authentication tag. |
| 2   | Unprotect(ciphertext) | public  | Bản mã hợp lệ, đúng khóa | Giải mã và kiểm tra toàn vẹn token trước khi gọi SePay API.     |

### Lớp PlanningEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/planning`, yêu cầu JWT vai trò User.

Phương thức:

| STT | Thao tác                                             | Phạm vi | Ràng buộc         | Mô tả                                            |
| --- | ---------------------------------------------------- | ------- | ----------------- | ------------------------------------------------ |
| 1   | /plan                                                | public  | GET, PUT          | Xem và lưu kế hoạch phân bổ lặp lại.             |
| 2   | /periods, /periods/{id}, /period-bundles             | public  | GET, POST         | Xem và tạo kỳ ngân sách.                         |
| 3   | /periods/process                                     | public  | POST              | Xử lý kỳ đến hạn theo kế hoạch.                  |
| 4   | /periods/{id}/allocations                            | public  | GET, POST         | Xem lịch sử và điều chỉnh phân bổ.               |
| 5   | /periods/{id}/automatic-grants                       | public  | GET               | Xem phân bổ tự động.                             |
| 6   | /goals, /goals/{id}                                  | public  | GET, POST, PUT    | Xem, tạo, sửa mục tiêu tiết kiệm.                |
| 7   | /goals/{id}/savings, /goals/{id}/close               | public  | POST              | Nạp, rút tiền để dành; đóng mục tiêu.            |
| 8   | /goals/{id}/expenses, /goals/{id}/expenses/{entryId} | public  | POST, PUT, DELETE | Ghi, sửa, xóa khoản chi từ mục tiêu.             |
| 9   | /goals/{id}/linked-expenses/{entryId}                | public  | PUT               | Gắn khoản chi đồng bộ từ ngân hàng với mục tiêu. |

### Lớp PlanningWorkflow

Điều phối các thao tác ghi của Planning trong một giao dịch cơ sở dữ liệu.

Thuộc tính:

| STT | Tên            | Phạm vi | Ràng buộc                                   | Mô tả                                            |
| --- | -------------- | ------- | ------------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork     | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | planning       | private | Not Null, kiểu `PlanningService`            | Đọc và ghi kỳ ngân sách, phân bổ.                |
| 3   | goals          | private | Not Null, kiểu `GoalService`                | Đọc và ghi mục tiêu tiết kiệm.                   |
| 4   | processor      | private | Not Null, kiểu `BudgetPlanProcessor`        | Xử lý kỳ theo kế hoạch.                          |
| 5   | ledgerQueries  | private | Not Null, kiểu `ILedgerQueryFacade`         | Đọc số dư và số đã chi từ module Ledger.         |
| 6   | ledgerCommands | private | Not Null, kiểu `ILedgerCommandFacade`       | Ghi giao dịch vào module Ledger.                 |
| 7   | clock          | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 8   | events         | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.           |

Phương thức:

| STT | Thao tác                                                            | Phạm vi | Ràng buộc                                           | Mô tả                                                        |
| --- | ------------------------------------------------------------------- | ------- | --------------------------------------------------- | ------------------------------------------------------------ |
| 1   | SavePlanAsync(owner, plan)                                          | public  |                                                     | Lưu kế hoạch phân bổ lặp lại.                                |
| 2   | CreatePeriodAsync(owner, startOn, cycle)                            | public  | Không chồng kỳ cũ                                   | Tạo kỳ ngân sách theo tuần hoặc tháng.                       |
| 3   | ChangeAllocationAsync(owner, periodId, requestId, from, to, amount) | public  | Không vượt quỹ chưa phân bổ, ví đích đang hoạt động | Chuyển hạn mức giữa các ví mục đích và phát cảnh báo ngưỡng. |
| 4   | ChangeGoalSavingsAsync, RecordGoalExpenseAsync                      | public  | Trong số tiền có thể dùng                           | Nạp, rút và ghi khoản chi của mục tiêu.                      |
| 5   | CloseGoalAsync(owner, goalId, completed)                            | public  |                                                     | Hoàn thành hoặc hủy mục tiêu.                                |

### Lớp PlanningService

Đọc và ghi kỳ ngân sách, kế hoạch, phân bổ; hiện thực `IWalletBudgetCalendar` cho Ledger.

Thuộc tính:

| STT | Tên    | Phạm vi | Ràng buộc                             | Mô tả                                          |
| --- | ------ | ------- | ------------------------------------- | ---------------------------------------------- |
| 1   | store  | private | Not Null, kiểu `IPlanningStore`       | Repository đọc ghi dữ liệu của module.         |
| 2   | clock  | private | Not Null, kiểu `TimeProvider`         | Cung cấp thời gian hiện tại theo giờ Việt Nam. |
| 3   | ledger | private | Not Null, kiểu `ILedgerCommandFacade` | Ghi giao dịch vào module Ledger.               |

Phương thức:

| STT | Thao tác                                             | Phạm vi | Ràng buộc                      | Mô tả                                              |
| --- | ---------------------------------------------------- | ------- | ------------------------------ | -------------------------------------------------- |
| 1   | GetPlanAsync(userId, asOf), SavePlanAsync(...)       | public  |                                | Đọc và lưu kế hoạch có hiệu lực theo ngày.         |
| 2   | CreatePeriodAsync, ListPeriodsAsync, ReadPeriodAsync | public  | Ngày kết thúc sau ngày bắt đầu | Tạo và xem kỳ ngân sách.                           |
| 3   | SummarizeAsync(...)                                  | public  |                                | Tính Đã dùng / Hạn mức và quỹ chưa phân bổ của kỳ. |
| 4   | HistoryAsync, AutomaticHistoryAsync                  | public  |                                | Lịch sử phân bổ thủ công và tự động.               |
| 5   | CurrentPeriodEndAsync(owner)                         | public  |                                | Trả ngày kết thúc kỳ hiện tại cho Ledger.          |

### Lớp GoalService

Nghiệp vụ mục tiêu tiết kiệm; hiện thực `IPlanningQueryFacade` và `IPlanningCommandFacade`.

Thuộc tính:

| STT | Tên    | Phạm vi | Ràng buộc                                   | Mô tả                                          |
| --- | ------ | ------- | ------------------------------------------- | ---------------------------------------------- |
| 1   | store  | private | Not Null, kiểu `IPlanningStore`             | Repository đọc ghi dữ liệu của module.         |
| 2   | clock  | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam. |
| 3   | events | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.         |

Phương thức:

| STT | Thao tác                                | Phạm vi | Ràng buộc                                 | Mô tả                                                                                 |
| --- | --------------------------------------- | ------- | ----------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | CreateAsync, UpdateAsync, ListAsync     | public  | Tên 1 đến 100 ký tự, số tiền mục tiêu > 0 | Tạo, sửa, xem mục tiêu.                                                               |
| 2   | ChangeSavingsAsync(...)                 | public  | Không rút quá số đã để dành               | Nạp hoặc rút tiền để dành.                                                            |
| 3   | CloseAsync(userId, id, completed)       | public  | Mục tiêu đang hoạt động                   | Đóng mục tiêu và giải phóng tiền để dành.                                             |
| 4   | IsGoalActiveAsync(userId, goalId)       | public  |                                           | Cài đặt `IPlanningQueryFacade`.                                                       |
| 5   | ApplyGoalExpenseInTransactionAsync(...) | public  | Gọi trong giao dịch đang mở               | Ghi khoản chi từ mục tiêu: trừ trước vào tiền đã để dành, phần thiếu tính là bù thêm. |

### Lớp BudgetPlanProcessor

Tạo kỳ mới theo kế hoạch và cấp phân bổ tự động; `BudgetPlanWorker` gọi lớp này mỗi phút.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                                   | Mô tả                                            |
| --- | ------------- | ------- | ------------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`                | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | planning      | private | Not Null, kiểu `PlanningService`            | Đọc và ghi kỳ ngân sách, phân bổ.                |
| 3   | goals         | private | Not Null, kiểu `GoalService`                | Đọc và ghi mục tiêu tiết kiệm.                   |
| 4   | ledgerQueries | private | Not Null, kiểu `ILedgerQueryFacade`         | Đọc số dư và số đã chi từ module Ledger.         |
| 5   | clock         | private | Not Null, kiểu `TimeProvider`               | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 6   | notifications | private | Not Null, kiểu `INotificationPublisher`     | Phát hoặc đóng thông báo cho người dùng.         |
| 7   | events        | private | Not Null, kiểu `IIntegrationEventPublisher` | Phát sự kiện tích hợp cho module khác.           |

Phương thức:

| STT | Thao tác            | Phạm vi | Ràng buộc           | Mô tả                                                                           |
| --- | ------------------- | ------- | ------------------- | ------------------------------------------------------------------------------- |
| 1   | ProcessAsync(owner) | public  | Chạy khi đến kỳ mới | Tạo kỳ theo kế hoạch, cấp phân bổ tự động và báo thiếu tiền nếu số dư không đủ. |

### Lớp FinancialNotificationEventHandler

Xử lý sự kiện thay đổi tài chính để cảnh báo ngân sách.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                          |
| --- | ------------- | ------- | --------------------------------------- | ---------------------------------------------- |
| 1   | planning      | private | Not Null, kiểu `PlanningService`        | Đọc và ghi kỳ ngân sách, phân bổ.              |
| 2   | goals         | private | Not Null, kiểu `GoalService`            | Đọc và ghi mục tiêu tiết kiệm.                 |
| 3   | ledgerQueries | private | Not Null, kiểu `ILedgerQueryFacade`     | Đọc số dư và số đã chi từ module Ledger.       |
| 4   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.       |
| 5   | clock         | private | Not Null, kiểu `TimeProvider`           | Cung cấp thời gian hiện tại theo giờ Việt Nam. |

Phương thức:

| STT | Thao tác                                | Phạm vi | Ràng buộc             | Mô tả                                                                        |
| --- | --------------------------------------- | ------- | --------------------- | ---------------------------------------------------------------------------- |
| 1   | HandleAsync(FinancialStateChangedEvent) | public  | Chạy trước khi commit | Đánh giá ngân sách và phát hoặc đóng cảnh báo 80%, 100%, thiếu tiền phân bổ. |

### Lớp ReclaimAllocationOnPurposePausedHandler

Xử lý sự kiện ví mục đích bị tạm dừng.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                           | Mô tả                                          |
| --- | ------------- | ------- | ----------------------------------- | ---------------------------------------------- |
| 1   | planning      | private | Not Null, kiểu `PlanningService`    | Đọc và ghi kỳ ngân sách, phân bổ.              |
| 2   | goals         | private | Not Null, kiểu `GoalService`        | Đọc và ghi mục tiêu tiết kiệm.                 |
| 3   | ledgerQueries | private | Not Null, kiểu `ILedgerQueryFacade` | Đọc số dư và số đã chi từ module Ledger.       |
| 4   | clock         | private | Not Null, kiểu `TimeProvider`       | Cung cấp thời gian hiện tại theo giờ Việt Nam. |

Phương thức:

| STT | Thao tác                              | Phạm vi | Ràng buộc             | Mô tả                                                       |
| --- | ------------------------------------- | ------- | --------------------- | ----------------------------------------------------------- |
| 1   | HandleAsync(PurposeWalletPausedEvent) | public  | Chạy trước khi commit | Thu hồi phần hạn mức chưa tiêu của ví đó trong kỳ hiện tại. |

### Lớp RebalanceOnSourceArchive

Xử lý sự kiện ví nguồn bị lưu trữ.

Thuộc tính:

| STT | Tên      | Phạm vi | Ràng buộc                           | Mô tả                                          |
| --- | -------- | ------- | ----------------------------------- | ---------------------------------------------- |
| 1   | planning | private | Not Null, kiểu `PlanningService`    | Đọc và ghi kỳ ngân sách, phân bổ.              |
| 2   | goals    | private | Not Null, kiểu `GoalService`        | Đọc và ghi mục tiêu tiết kiệm.                 |
| 3   | ledger   | private | Not Null, kiểu `ILedgerQueryFacade` | Đọc số dư và số đã chi từ module Ledger.       |
| 4   | clock    | private | Not Null, kiểu `TimeProvider`       | Cung cấp thời gian hiện tại theo giờ Việt Nam. |

Phương thức:

| STT | Thao tác                               | Phạm vi | Ràng buộc             | Mô tả                                          |
| --- | -------------------------------------- | ------- | --------------------- | ---------------------------------------------- |
| 1   | HandleAsync(SourceWalletArchivedEvent) | public  | Chạy trước khi commit | Cân lại ngân sách khi ví bị lưu trữ còn số dư. |

### Lớp IPlanningStore

Interface repository của Planning, được `EfPlanningStore` cài đặt bằng EF Core trên schema `planning`.

Phương thức:

| STT | Thao tác                                                                                           | Phạm vi | Ràng buộc               | Mô tả                                         |
| --- | -------------------------------------------------------------------------------------------------- | ------- | ----------------------- | --------------------------------------------- |
| 1   | FindLatestPlanAsync, UpsertFuturePlanVersionAsync                                                  | public  |                         | Đọc và lưu phiên bản kế hoạch.                |
| 2   | AddPeriodAsync, FindPeriodAsync, ListPeriodsAsync, ListOpenPeriodsAsync, HasOverlappingPeriodAsync | public  | Kỳ không chồng nhau     | Quản lý và lọc kỳ ngân sách đang mở tại CSDL. |
| 3   | AddAllocationsAsync, ListAllocationsAsync, SumPeriodAllocationsAsync                               | public  |                         | Ghi và tổng hợp phân bổ.                      |
| 4   | AddGoalAsync, FindGoalAsync, ListGoalsAsync, SumReservedGoalsAsync                                 | public  |                         | Quản lý mục tiêu tiết kiệm.                   |
| 5   | AddGoalMovementAsync, AddGoalExpenseAsync, RemoveGoalExpenseAsync                                  | public  |                         | Ghi nạp, rút và khoản chi của mục tiêu.       |
| 6   | SaveChangesAsync()                                                                                 | public  | Trong giao dịch đang mở | Lưu thay đổi xuống PostgreSQL.                |

### Lớp RecurringEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/recurring`, yêu cầu JWT vai trò User.

Phương thức:

| STT | Thao tác                                | Phạm vi | Ràng buộc   | Mô tả                                             |
| --- | --------------------------------------- | ------- | ----------- | ------------------------------------------------- |
| 1   | /schedules                              | public  | GET, POST   | Xem và tạo lịch thu chi định kỳ.                  |
| 2   | /schedules/{id}, /schedules/{id}/status | public  | PUT         | Sửa lịch, tạm dừng, chạy lại hoặc xóa lịch.       |
| 3   | /occurrences, /occurrences/generate     | public  | GET, POST   | Xem và sinh các kỳ phát sinh.                     |
| 4   | /occurrences/{id}/skip                  | public  | POST        | Bỏ qua kỳ.                                        |
| 5   | /occurrences/{id}/confirmation          | public  | PUT, DELETE | Xác nhận bằng giao dịch có sẵn hoặc hủy xác nhận. |
| 6   | /occurrences/{id}/record-and-confirm    | public  | POST        | Ghi giao dịch và xác nhận kỳ.                     |

### Lớp OccurrenceWorkflow

Điều phối việc xác nhận kỳ cần gọi sang Ledger và Planning.

Thuộc tính:

| STT | Tên              | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ---------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork       | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | recurring        | private | Not Null, kiểu `RecurringService`       | Nghiệp vụ lịch và kỳ định kỳ.                    |
| 3   | ledgerQueries    | private | Not Null, kiểu `ILedgerQueryFacade`     | Đọc số dư và số đã chi từ module Ledger.         |
| 4   | ledgerCommands   | private | Not Null, kiểu `ILedgerCommandFacade`   | Ghi giao dịch vào module Ledger.                 |
| 5   | planningQueries  | private | Not Null, kiểu `IPlanningQueryFacade`   | Kiểm tra mục tiêu tiết kiệm bên module Planning. |
| 6   | planningCommands | private | Not Null, kiểu `IPlanningCommandFacade` | Ghi khoản chi từ mục tiêu bên module Planning.   |

Phương thức:

| STT | Thao tác                                                                  | Phạm vi | Ràng buộc                                       | Mô tả                                                           |
| --- | ------------------------------------------------------------------------- | ------- | ----------------------------------------------- | --------------------------------------------------------------- |
| 1   | ValidateScheduleReferencesAsync, CreateScheduleAsync, UpdateScheduleAsync | public  | Ví và mục tiêu thuộc người dùng, đang hoạt động | Kiểm tra tham chiếu và tạo/sửa lịch trong cùng khóa chủ sở hữu. |
| 2   | ConfirmExistingAsync(...)                                                 | public  | Cùng loại thu/chi, đúng mục tiêu bắt buộc       | Xác nhận kỳ bằng một giao dịch đã có.                           |
| 3   | RecordAndConfirmAsync(owner, occurrenceId, ...)                           | public  | Trong một giao dịch cơ sở dữ liệu               | Ghi giao dịch qua `ILedgerCommandFacade` rồi xác nhận kỳ.       |

### Lớp RecurringService

Quản lý lịch và các kỳ phát sinh; hiện thực `IRecurringQueryFacade`.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store         | private | Not Null, kiểu `IRecurringStore`        | Repository đọc ghi dữ liệu của module.           |
| 3   | clock         | private | Not Null, kiểu `TimeProvider`           | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |
| 4   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.         |

Phương thức:

| STT | Thao tác                                        | Phạm vi | Ràng buộc                                                                          | Mô tả                                                   |
| --- | ----------------------------------------------- | ------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | CreateAsync, UpdateAsync                        | public  | Tên 1 đến 100 ký tự, số tiền > 0, interval 1 đến 365, tần suất ngày/tuần/tháng/năm | Tạo và sửa lịch.                                        |
| 2   | SetStatusAsync(userId, id, status)              | public  | Lịch chưa xóa                                                                      | Tạm dừng, chạy lại hoặc xóa lịch.                       |
| 3   | GenerateAsync(userId)                           | public  | Sinh trước 7 ngày                                                                  | Sinh các kỳ đến hạn và nhắc người dùng.                 |
| 4   | ListSchedulesAsync, ListAsync                   | public  |                                                                                    | Xem lịch và các kỳ phát sinh.                           |
| 5   | SkipAsync, UndoAsync                            | public  | Bỏ qua chỉ khi kỳ chưa xác nhận                                                    | Bỏ qua kỳ hoặc hủy xác nhận.                            |
| 6   | HasLinkedOccurrenceAsync(userId, transactionId) | public  |                                                                                    | Cho Ledger biết giao dịch có đang gắn với kỳ nào không. |

### Lớp UnlinkOccurrenceOnEntryRemovedHandler

Xử lý sự kiện giao dịch bị xóa bên Ledger.

Thuộc tính:

| STT | Tên   | Phạm vi | Ràng buộc                        | Mô tả                                  |
| --- | ----- | ------- | -------------------------------- | -------------------------------------- |
| 1   | store | private | Not Null, kiểu `IRecurringStore` | Repository đọc ghi dữ liệu của module. |

Phương thức:

| STT | Thao tác                             | Phạm vi | Ràng buộc             | Mô tả                                                        |
| --- | ------------------------------------ | ------- | --------------------- | ------------------------------------------------------------ |
| 1   | HandleAsync(LedgerEntryRemovedEvent) | public  | Chạy trước khi commit | Gỡ giao dịch khỏi kỳ đã xác nhận để người dùng xác nhận lại. |

### Lớp ClearArchivedScheduleSource

Xử lý sự kiện ví nguồn bị lưu trữ, đặt ở tầng Infrastructure.

Thuộc tính:

| STT | Tên   | Phạm vi | Ràng buộc                           | Mô tả                                          |
| --- | ----- | ------- | ----------------------------------- | ---------------------------------------------- |
| 1   | db    | private | Not Null, kiểu `RecurringDbContext` | Truy cập trực tiếp bảng lịch.                  |
| 2   | clock | private | Not Null, kiểu `TimeProvider`       | Cung cấp thời gian hiện tại theo giờ Việt Nam. |

Phương thức:

| STT | Thao tác                               | Phạm vi | Ràng buộc             | Mô tả                                         |
| --- | -------------------------------------- | ------- | --------------------- | --------------------------------------------- |
| 1   | HandleAsync(SourceWalletArchivedEvent) | public  | Chạy trước khi commit | Gỡ ví nguồn đã lưu trữ khỏi các lịch định kỳ. |

### Lớp IRecurringStore

Interface repository của Recurring, được `EfRecurringStore` cài đặt bằng EF Core trên schema `recurring`.

Phương thức:

| STT | Thao tác                                                      | Phạm vi | Ràng buộc                    | Mô tả                                  |
| --- | ------------------------------------------------------------- | ------- | ---------------------------- | -------------------------------------- |
| 1   | AddScheduleAsync, FindScheduleAsync, ListSchedulesAsync       | public  |                              | Quản lý lịch.                          |
| 2   | FindDueActiveSchedulesAsync, ListOwnersDueAsync               | public  |                              | Tìm lịch đang chạy đã đến hạn sinh kỳ. |
| 3   | AddOccurrenceAsync, FindOccurrenceAsync, ListOccurrencesAsync | public  | Mỗi lịch chỉ một kỳ mỗi ngày | Quản lý kỳ phát sinh.                  |
| 4   | HasLinkedOccurrenceAsync, UnlinkTransactionAsync              | public  | Một giao dịch chỉ gắn một kỳ | Tra cứu và gỡ giao dịch đã gắn.        |
| 5   | SaveChangesAsync()                                            | public  | Trong giao dịch đang mở      | Lưu thay đổi xuống PostgreSQL.         |

### Lớp NotificationsEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/notifications`, yêu cầu JWT vai trò User.

Phương thức:

| STT | Thao tác                          | Phạm vi | Ràng buộc | Mô tả                                      |
| --- | --------------------------------- | ------- | --------- | ------------------------------------------ |
| 1   | /api/v1/notifications             | public  | GET       | Danh sách thông báo theo trang.            |
| 2   | /read                             | public  | PUT       | Đánh dấu một hoặc tất cả thông báo đã đọc. |
| 3   | /preferences, /preferences/{kind} | public  | GET, PUT  | Xem và bật tắt email theo loại thông báo.  |
| 4   | /email-deliveries                 | public  | GET       | Xem trạng thái các lượt gửi email.         |

### Lớp NotificationService

Quản lý hộp thông báo, cài đặt email; hiện thực `INotificationPublisher` cho các module khác.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                           | Mô tả                                            |
| --- | ---------- | ------- | ----------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`        | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | store      | private | Not Null, kiểu `INotificationStore` | Repository đọc ghi dữ liệu của module.           |
| 3   | clock      | private | Not Null, kiểu `TimeProvider`       | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |

Phương thức:

| STT | Thao tác                                   | Phạm vi | Ràng buộc                                  | Mô tả                                                       |
| --- | ------------------------------------------ | ------- | ------------------------------------------ | ----------------------------------------------------------- |
| 1   | ListAsync(owner, limit, offset)            | public  | limit từ 1 đến 200                         | Xem thông báo theo trang.                                   |
| 2   | MarkReadAsync(owner, id)                   | public  |                                            | Đánh dấu đã đọc.                                            |
| 3   | PreferencesAsync, SetPreferenceAsync       | public  | Một trong 11 loại thông báo                | Xem và bật tắt email theo loại; tắt thì hủy email đang chờ. |
| 4   | PublishAsync(request)                      | public  | Unique theo người dùng và khóa chống trùng | Tạo thông báo chống trùng, xếp email nếu người dùng bật.    |
| 5   | ResolveAsync(userId, targetType, targetId) | public  |                                            | Đóng cảnh báo khi nguyên nhân đã hết và hủy email chưa gửi. |
| 6   | DeliveriesAsync(owner)                     | public  |                                            | Xem các lượt gửi email gần đây.                             |

### Lớp EmailDeliveryProcessor

Gửi email thông báo ngoài giao dịch cơ sở dữ liệu; `EmailDeliveryWorker` gọi lớp này mỗi 10 giây.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                           | Mô tả                                               |
| --- | ---------- | ------- | ----------------------------------- | --------------------------------------------------- |
| 1   | unitOfWork | private | Not Null, kiểu `IUnitOfWork`        | Mở giao dịch PostgreSQL và khóa theo người dùng.    |
| 2   | store      | private | Not Null, kiểu `INotificationStore` | Repository đọc ghi dữ liệu của module.              |
| 3   | sender     | private | Not Null, kiểu `IEmailSender`       | Gửi email giao dịch qua Brevo HTTPS API (cổng 443). |
| 4   | recipients | private | Not Null, kiểu `IIdentityDirectory` | Tra email người nhận từ Identity.                   |
| 5   | clock      | private | Not Null, kiểu `TimeProvider`       | Cung cấp thời gian hiện tại theo giờ Việt Nam.      |

Phương thức:

| STT | Thao tác           | Phạm vi | Ràng buộc                                                     | Mô tả                                                                                                         |
| --- | ------------------ | ------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | ProcessNextAsync() | public  | Đã cấu hình Brevo `ApiKey`; khóa tạm 2 phút; tối đa 8 lần thử | Giữ một lượt gửi đến hạn bằng `FOR UPDATE SKIP LOCKED`, gửi email, lỗi thì hẹn thử lại giãn dần tối đa 1 giờ. |

### Lớp UnclassifiedDigestProcessor

Gộp nhắc giao dịch chưa phân loại; `UnclassifiedDigestWorker` gọi lớp này mỗi phút.

Thuộc tính:

| STT | Tên           | Phạm vi | Ràng buộc                               | Mô tả                                            |
| --- | ------------- | ------- | --------------------------------------- | ------------------------------------------------ |
| 1   | unitOfWork    | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng. |
| 2   | ledgerQueries | private | Not Null, kiểu `ILedgerQueryFacade`     | Đọc số dư và số đã chi từ module Ledger.         |
| 3   | notifications | private | Not Null, kiểu `INotificationPublisher` | Phát hoặc đóng thông báo cho người dùng.         |
| 4   | clock         | private | Not Null, kiểu `TimeProvider`           | Cung cấp thời gian hiện tại theo giờ Việt Nam.   |

Phương thức:

| STT | Thao tác                                                  | Phạm vi | Ràng buộc                                | Mô tả                                                                                                                               |
| --- | --------------------------------------------------------- | ------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | ListOwnersAsync, ProcessOwnerAsync(owner), ProcessAsync() | public  | Sau 09:00 giờ Việt Nam, mỗi ngày một lần | Đếm giao dịch ngân hàng chưa phân loại trên ví đang hoạt động (cô lập giao dịch theo từng chủ ví) và phát hoặc đóng thông báo nhắc. |

### Lớp INotificationStore

Interface repository của Notifications, được `EfNotificationStore` cài đặt bằng EF Core trên schema `notifications`.

Phương thức:

| STT | Thao tác                                                                                | Phạm vi | Ràng buộc             | Mô tả                                |
| --- | --------------------------------------------------------------------------------------- | ------- | --------------------- | ------------------------------------ |
| 1   | ListAsync, MarkReadAsync                                                                | public  |                       | Đọc và đánh dấu thông báo.           |
| 2   | GetSavedPreferencesAsync, UpsertPreferenceAsync                                         | public  |                       | Đọc và lưu cài đặt email.            |
| 3   | UpsertDeduplicatedNotificationAsync, ResolveByTargetAsync                               | public  | Chống trùng theo khóa | Tạo hoặc đóng thông báo.             |
| 4   | ClaimNextDueDeliveryAsync, GetClaimedDeliveryContextAsync, CompleteDeliveryAttemptAsync | public  |                       | Giữ, đọc và cập nhật lượt gửi email. |
| 5   | ListDeliveriesAsync                                                                     | public  |                       | Xem các lượt gửi email.              |

### Lớp IEmailSender

Interface gửi email của Notifications (cũng được Identity dùng để gửi mã OTP đăng ký và khôi phục mật khẩu), được `BrevoEmailSender` cài đặt bằng `HttpClient` gọi **Brevo Transactional Email REST API** (`POST https://api.brevo.com/v3/smtp/email` qua HTTPS cổng 443, khắc phục giới hạn chặn cổng SMTP 25/465/587 trên môi trường PaaS).

Thuộc tính:

| STT | Tên          | Phạm vi | Ràng buộc | Mô tả                                                                                     |
| --- | ------------ | ------- | --------- | ----------------------------------------------------------------------------------------- |
| 1   | IsConfigured | public  | Chỉ đọc   | Cho biết đã cấu hình `Email:ApiKey` và địa chỉ `Email:From` chưa; chưa có thì bỏ qua gửi. |

Phương thức:

| STT | Thao tác                                           | Phạm vi | Ràng buộc                  | Mô tả                                                              |
| --- | -------------------------------------------------- | ------- | -------------------------- | ------------------------------------------------------------------ |
| 1   | SendAsync(deliveryId, recipient, subject, message) | public  | Đã cấu hình Brevo `ApiKey` | Gửi email giao dịch (OTP hoặc thông báo) tới người nhận qua HTTPS. |

### Lớp PumiEndpoints

Lớp tĩnh khai báo endpoint dưới `/api/v1/pumi`, yêu cầu JWT vai trò User.

Phương thức:

| STT | Thao tác                  | Phạm vi | Ràng buộc | Mô tả                                                           |
| --- | ------------------------- | ------- | --------- | --------------------------------------------------------------- |
| 1   | /drafts/text              | public  | POST      | Nhận diện câu nhập thành bản nháp.                              |
| 2   | /drafts/receipt           | public  | POST      | Nhận diện ảnh hóa đơn thành bản nháp.                           |
| 3   | /drafts/{id}              | public  | GET       | Xem bản nháp.                                                   |
| 4   | /drafts/{id}/confirmation | public  | PUT       | Xác nhận và ghi sổ.                                             |
| 5   | /drafts/{id}/cancel       | public  | POST      | Hủy bản nháp.                                                   |
| 6   | /usage/today              | public  | GET       | Xem số lượt đã dùng hôm nay (gồm cả bản nháp và tương tác).     |
| 7   | /assistant/query          | public  | POST      | Hỏi đáp số dư, thu chi, so sánh kỳ hoặc gợi ý ngân sách.        |
| 8   | /assistant/compare        | public  | POST      | So sánh chi tiêu giữa hai khoảng ngày theo phạm vi ví/mục đích. |

### Lớp DraftWorkflow

Điều phối nhận diện và xác nhận bản nháp cần gọi sang Ledger, Planning.

Thuộc tính:

| STT | Tên              | Phạm vi | Ràng buộc                               | Mô tả                                               |
| --- | ---------------- | ------- | --------------------------------------- | --------------------------------------------------- |
| 1   | unitOfWork       | private | Not Null, kiểu `IUnitOfWork`            | Mở giao dịch PostgreSQL và khóa theo người dùng.    |
| 2   | drafts           | private | Not Null, kiểu `DraftService`           | Đọc và ghi bản nháp Pumi.                           |
| 3   | ledgerQueries    | private | Not Null, kiểu `ILedgerQueryFacade`     | Đọc số dư và số đã chi từ module Ledger.            |
| 4   | ledgerCommands   | private | Not Null, kiểu `ILedgerCommandFacade`   | Ghi giao dịch vào module Ledger.                    |
| 5   | planningCommands | private | Not Null, kiểu `IPlanningCommandFacade` | Ghi khoản chi từ mục tiêu bên module Planning.      |
| 6   | receipts         | private | Nullable, kiểu `IReceiptRecognizer`     | Bộ nhận diện ảnh hóa đơn OCR tiêm qua hàm khởi tạo. |

Phương thức:

| STT | Thao tác                                                   | Phạm vi | Ràng buộc                                            | Mô tả                                                                                 |
| --- | ---------------------------------------------------------- | ------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | RecognizeAsync(userId, requestId, text)                    | public  | Người dùng có ví nguồn thủ công                      | Nhận diện câu nhập thành bản nháp.                                                    |
| 2   | RecognizeReceiptAsync(userId, requestId, mime, bytes, ...) | public  | Ảnh JPEG/PNG tối đa 5 MB                             | Nhận diện ảnh hóa đơn; bản nháp hết hạn sau 24 giờ.                                   |
| 3   | ConfirmAsync(userId, draftId, sourceWalletId, ...)         | public  | Bản nháp chưa hủy, trong một giao dịch cơ sở dữ liệu | Ghi giao dịch qua `ILedgerCommandFacade`, gắn mục tiêu nếu có, rồi xác nhận bản nháp. |
| 4   | CancelAsync(userId, draftId)                               | public  | Bản nháp chưa xác nhận                               | Hủy bản nháp.                                                                         |

### Lớp DraftService

Lưu bản nháp và kiểm soát hạn mức sử dụng Pumi.

Thuộc tính:

| STT | Tên        | Phạm vi | Ràng buộc                            | Mô tả                                          |
| --- | ---------- | ------- | ------------------------------------ | ---------------------------------------------- |
| 1   | store      | private | Not Null, kiểu `IDraftStore`         | Repository đọc ghi dữ liệu của module.         |
| 2   | recognizer | private | Not Null, kiểu `IPumiTextRecognizer` | Gemini hoặc bộ phân tích theo quy tắc.         |
| 3   | clock      | private | Not Null, kiểu `TimeProvider`        | Cung cấp thời gian hiện tại theo giờ Việt Nam. |

Phương thức:

| STT | Thao tác                                       | Phạm vi | Ràng buộc                                               | Mô tả                             |
| --- | ---------------------------------------------- | ------- | ------------------------------------------------------- | --------------------------------- |
| 1   | RecognizeAsync(userId, requestId, input)       | public  | Tối đa 15 lượt mỗi ngày, requestId không trùng nội dung | Gọi bộ nhận diện và lưu bản nháp. |
| 2   | ReadAsync(userId, id), CountTodayAsync(userId) | public  |                                                         | Xem bản nháp và số lượt đã dùng.  |
| 3   | ConfirmAsync(userId, id, transactionId)        | public  | Bản nháp còn hạn                                        | Đánh dấu bản nháp đã ghi sổ.      |
| 4   | CancelAsync(userId, id)                        | public  |                                                         | Hủy bản nháp.                     |

### Lớp IDraftStore

Interface repository của Pumi, được `EfDraftStore` cài đặt bằng EF Core trên schema `pumi`.

Phương thức:

| STT | Thao tác                                                                    | Phạm vi | Ràng buộc | Mô tả                                                 |
| --- | --------------------------------------------------------------------------- | ------- | --------- | ----------------------------------------------------- |
| 1   | FindDraftAsync(userId, draftId), FindDraftByRequestAsync(userId, requestId) | public  |           | Tìm bản nháp; tìm theo mã yêu cầu để chống gửi trùng. |
| 2   | CountDraftsOnDateAsync(userId, businessDate)                                | public  |           | Đếm lượt dùng trong ngày.                             |
| 3   | AddDraftAsync(draft)                                                        | public  |           | Thêm bản nháp.                                        |
| 4   | SaveChangesAsync()                                                          | public  |           | Lưu thay đổi xuống PostgreSQL.                        |

### Lớp IPumiTextRecognizer

Interface nhận diện câu nhập của Pumi. Có hai lớp cài đặt: `GeminiRecognizer` gọi Google Gemini API khi đã cấu hình `Pumi:GeminiKey`, `LocalHeuristicTextRecognizer` phân tích theo quy tắc tiếng Việt khi chưa cấu hình.

Phương thức:

| STT | Thao tác             | Phạm vi | Ràng buộc | Mô tả                                                                                                   |
| --- | -------------------- | ------- | --------- | ------------------------------------------------------------------------------------------------------- |
| 1   | RecognizeAsync(text) | public  |           | Trả về số tiền và loại thu/chi nhận diện được; không nhận diện được thì để trống để người dùng tự nhập. |

### Lớp IReceiptRecognizer

Interface nhận diện ảnh hóa đơn (OCR) của Pumi, được `GeminiRecognizer` cài đặt bằng Gemini Multimodal API để trích xuất thông tin giao dịch từ ảnh chụp hóa đơn.

Phương thức:

| STT | Thao tác                               | Phạm vi | Ràng buộc                | Mô tả                                                                               |
| --- | -------------------------------------- | ------- | ------------------------ | ----------------------------------------------------------------------------------- |
| 1   | RecognizeReceiptAsync(mimeType, bytes) | public  | Ảnh JPEG/PNG tối đa 5 MB | Phân tích ảnh hóa đơn trả về số tiền, loại giao dịch và ghi chú gợi ý cho bản nháp. |

### Lớp PumiAssistantService

Điều phối các luồng trợ lý mở rộng U502–U505 (hỏi đáp số dư/thu chi, so sánh chi tiêu hai kỳ, đề xuất điều chỉnh ngân sách), dùng chung hạn mức 15 lượt/ngày và idempotency với `DraftService`, chỉ gửi ngữ cảnh tối thiểu không chứa PII sang `IPumiAssistantAi` (do `GeminiRecognizer` cài đặt) và lưu lịch sử qua `IPumiInteractionStore` (`EfPumiInteractionStore` trên bảng `pumi.interactions`).

Phương thức:

| STT | Thao tác                                                                       | Phạm vi | Ràng buộc                                       | Mô tả                                                                                                              |
| --- | ------------------------------------------------------------------------------ | ------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1   | QueryAsync(userId, requestId, input)                                           | public  | Chung hạn mức 15 lượt/ngày, chống trùng request | Phân loại ý định tiếng Việt, truy vấn số liệu qua `ILedgerQueryFacade`/`IPlanningQueryFacade` và sinh câu trả lời. |
| 2   | CompareAsync(userId, requestId, firstFrom, firstTo, secondFrom, secondTo, ...) | public  | Hai khoảng ngày hợp lệ, chung hạn mức 15 lượt   | So sánh chi tiêu giữa hai kỳ theo toàn bộ ví hoặc lọc theo ví nguồn/ví mục đích.                                   |
