# Thiết kế kiến trúc

## Sơ đồ kiến trúc

Pumo gồm ứng dụng Web, API nghiệp vụ, dịch vụ Pumi Agent, các thư viện dùng chung và cơ sở dữ liệu PostgreSQL. Nhánh Web dùng chung mã React cho Web Desktop và Web Mobile (PWA). Dưới nhánh API, mỗi module nghiệp vụ quản lý một schema cùng tên trong cơ sở dữ liệu `pumo`.

![Cây phân rã Pumo theo chiều dọc từ hệ thống đến thành phần và schema](assets/vn-38-decomposition.png)

Sơ đồ kiến trúc dưới đây thể hiện đường đi của một yêu cầu: giao diện gọi API qua HTTPS, request đi qua middleware rồi vào lớp điều khiển, lớp dịch vụ, lớp truy cập dữ liệu của module tương ứng, cuối cùng đọc ghi PostgreSQL.

![Sơ đồ kiến trúc hệ thống Pumo theo tầng client, server và cơ sở dữ liệu](assets/vn-39-architecture-layers.png)

### Tổng quan kiến trúc

Pumo sử dụng mô hình Client-Server. Hệ thống gồm 3 tầng chính:

- Tầng client: giao diện Web, PWA và ứng dụng di động, cùng các thành phần gọi API.
- Tầng server: `Pumo.Api` xác thực yêu cầu, xử lý nghiệp vụ của 5 Epic và điều phối dịch vụ bên ngoài.
- Tầng cơ sở dữ liệu: PostgreSQL lưu tài khoản, ví, giao dịch, ngân sách, lịch định kỳ, thông báo và bản nháp Pumi.

Ứng dụng Web/PWA (React, Vite) là phía client, gọi API `Pumo.Api` qua HTTPS với tiền tố `/api/v1/*` sử dụng cookie phiên `HttpOnly` giới hạn đúng host (hoặc JWT Bearer cho client tích hợp và kiểm thử). Phía server giữ toàn bộ quy định nghiệp vụ, kiểm tra quyền sở hữu dữ liệu theo người dùng và là nơi duy nhất đọc ghi PostgreSQL.

Nhóm chọn mô hình này vì số dư ví và lịch sử giao dịch phải nhất quán trên mọi thiết bị của cùng một người dùng. Khi quy định như "số dư ví nguồn không âm" hay "không sửa số tiền trên ví liên kết" nằm ở server, client không thể vượt qua dù gọi API trực tiếp. Client chỉ lo hiển thị và nhập liệu nên một mã React dùng được cho cả Web Desktop lẫn Web Mobile (PWA).

Toàn bộ mã nằm trong một repository: `apps/web` cho giao diện, `apps/modules/*` và `apps/building-blocks/*` cho backend, `apps/xepay` cho ngân hàng mô phỏng phát triển, `Dockerfile` cho triển khai API trên cloud, `tests/` cho kiểm thử và `docs/` cho báo cáo. Phần TypeScript quản lý bằng pnpm workspace, phần .NET gom trong `Pumo.slnx`, còn `apphost.cs` (.NET Aspire) khởi động cùng lúc PostgreSQL, API, XePay và Web ở môi trường cục bộ.

Với nhóm bốn người, một repository giúp một thay đổi hợp đồng API và phần giao diện dùng nó nằm chung một pull request, CI kiểm tra cả hai cùng lúc. Báo cáo, AI Log và mã nguồn cũng đi cùng lịch sử commit, thuận tiện cho việc xuất báo cáo lịch sử commit theo yêu cầu môn học.

### Tầng Client

Tầng client cung cấp giao diện để người dùng và kiểm duyệt viên tương tác với Pumo. Một mã React (Vite, TypeScript) chạy trên trình duyệt máy tính và cài như PWA trên di động. Tầng client gồm các thành phần chính:

1. Giao diện theo tính năng: mỗi nhóm màn hình nằm trong `src/features`, gồm tài khoản và xác thực (kèm quản lý thiết bị đang đăng nhập), ví và giao dịch, ngân sách và thống kê, định kỳ và thông báo, trợ lý Pumi, Mod Portal. Trang nhận kết quả ủy quyền SePay OAuth (`sepay-callback.html` và `sepay-callback.js`) tách kịch bản ra tệp riêng để tuân thủ chặt chẽ CSP `script-src 'self'` và chuyển kết quả về tab chính qua `BroadcastChannel` kết hợp đối chiếu `localStorage`.
2. WorkspaceProvider và WorkspaceGateway: lớp trung gian theo kiểu cổng và bộ chuyển đổi. `HttpWorkspaceGateway` gọi API thật, tự kiểm tra sức khỏe đăng ký webhook SePay khi khởi động phiên và gom dữ liệu từ các module Ledger, Planning, Recurring, Notifications thành một trạng thái chung cho giao diện; `LocalSandboxGateway` chạy dữ liệu mẫu ngay trên trình duyệt khi chưa bật server.
3. API Client: mỗi module server có một client HTTP riêng (`identity-api`, `ledger-api`, `planning-api`, `recurring-api`, `notifications-api`, `pumi-api`), gửi JWT kèm nhãn thiết bị trong header và nhận JSON. Khi tab ứng dụng đang hiển thị, giao diện kiểm tra nhẹ đầu sổ cái mỗi 8 giây (`pollLiveLedger`) để tự cập nhật biến động webhook mới mà không cần tải lại trang, đồng thời làm mới thông báo mỗi 15 giây và ngay khi người dùng quay lại tab.

### Tầng Server

Tầng server là `Pumo.Api`, chạy .NET 10 với ASP.NET Core Minimal APIs. Mọi request đi qua middleware trước khi vào module nghiệp vụ:

- Bảo mật truyền tải & giới hạn tần suất: `UseForwardedHeaders` (`ForwardLimit = 2`) đọc đúng IP/HTTPS thật qua mạng nội bộ container và dải IP Cloudflare chính thức (cho phép bổ sung hoặc thay thế qua `Security:KnownProxyNetworks` / `Security:ReplaceDefaultProxyNetworks`); middleware gắn bộ header phòng thủ OWASP (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` trên Production HTTPS, đồng bộ cùng `_headers` CSP trên Cloudflare Pages). `RateLimiter` xoay vòng bộ nhớ bucket mỗi phút (gom tiền tố IPv6 `/64`) gồm policy `"auth"` trên 7 endpoint xác thực và đổi mật khẩu (mặc định 10 lượt/phút trên Production) và policy `"pumi-ai"` theo người dùng/IP cho các endpoint AI/OCR của Pumi (mặc định 12 lượt/phút trên Production), trả về HTTP 429 `ProblemDetails`. Trên Production, khi bật SePay, hệ thống bắt buộc tách riêng `SePay:TokenEncryptionKey` khác `SePay:ClientSecret` (fail-fast khi khởi động).
- Xử lý ngoại lệ: dữ liệu thân yêu cầu sai cú pháp JSON hoặc vượt giới hạn kích thước trả về HTTP 400/413 `ProblemDetails`; lỗi kiểm tra dữ liệu (gồm chặn ký tự điều khiển `NUL`) và vi phạm quy định nghiệp vụ trả về HTTP 422 kèm thông báo tiếng Việt; lỗi dịch vụ bên ngoài tạm thời không khả dụng hoặc quá thời gian (như Brevo Email, Google OAuth, SePay, Gemini) trả về HTTP 502/503; kết nối do client đóng sớm ghi nhận HTTP 499; các lỗi hệ thống khác trả về HTTP 500.
- CORS: chỉ cho phép các nguồn hợp lệ được cấu hình qua `Cors:AllowedOrigins` (Azure Static Web Apps cho production, Cloudflare Pages cho staging và môi trường dev cục bộ).
- Xác thực & quản lý phiên: `IdentityAuthentication` kiểm tra JWT và đối chiếu phiên trong bảng `identity.sessions` còn hiệu lực, đúng vai trò User hoặc Mod; hỗ trợ khóa tạm 15 phút sau 5 lần nhập sai mật khẩu đối với User (miễn trừ khóa DoS cho Mod), đếm riêng cho thiết bị đã biết để người lạ không làm khóa chủ tài khoản, kiểm tra mật khẩu constant-time chống dò tài khoản, nhận diện thiết bị cross-origin qua `X-Pumo-Device` băm theo từng tài khoản, ghi nhận nhãn thiết bị (`DeviceLabel`) cùng thời điểm đăng nhập và cung cấp các endpoint liệt kê, thu hồi từng thiết bị hoặc toàn bộ các thiết bị khác (`/api/v1/identity/sessions`).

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

| Module        | Epic   | Trách nhiệm                                                                                                                                                                                                                                                                                                                   |
| ------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity      | Epic 1 | Đăng ký bằng OTP, đăng nhập email hoặc Google, phiên và danh sách thiết bị đăng nhập, hồ sơ, kiểm duyệt tài khoản.                                                                                                                                                                                                            |
| Ledger        | Epic 2 | Ví nguồn, ví mục đích, giao dịch thu chi, chuyển tiền nội bộ, đồng bộ ngân hàng, báo cáo dòng tiền.                                                                                                                                                                                                                           |
| Planning      | Epic 3 | Kỳ ngân sách, phân bổ hạn mức, kế hoạch tự động, mục tiêu tiết kiệm, cảnh báo ngưỡng.                                                                                                                                                                                                                                         |
| Recurring     | Epic 4 | Lịch thu chi định kỳ, sinh kỳ đến hạn, xác nhận hoặc bỏ qua kỳ.                                                                                                                                                                                                                                                               |
| Notifications | Epic 4 | Thông báo trong ứng dụng, cài đặt nhận email, hàng đợi gửi email.                                                                                                                                                                                                                                                             |
| Pumi          | Epic 5 | Nhận diện câu nhập và ảnh hóa đơn thành bản nháp, xác nhận ghi sổ; vòng lặp Agentic gồm 15 công cụ đọc (số dư, thu chi, so sánh kỳ, tìm giao dịch lẻ/chưa phân loại, lịch định kỳ sắp đến hạn, khả năng chi, phát hiện chi bất thường, dự báo, lập kế hoạch, streak, gợi ý ngân sách) kèm kiểm duyệt số liệu `PumiFactSheet`. |

Trong mỗi module, request đi qua ba lớp giống mô hình phân lớp quen thuộc:

1. Lớp điều khiển (tầng `API`): các lớp `*Endpoints` nhận request, đọc danh tính người dùng từ JWT và gọi lớp dịch vụ.
2. Lớp dịch vụ (tầng `Application`): service, workflow và handler xử lý nghiệp vụ, kiểm tra quy định, phát sự kiện cho module khác.
3. Lớp truy cập dữ liệu (tầng `Infrastructure`): repository cài đặt bằng EF Core, `DbContext` riêng của module và bộ chuyển đổi tới dịch vụ ngoài như SePay Open Banking (OAuth 2.0, mã hóa AES-256-GCM, tự đăng ký webhook theo toàn bộ hoặc từng tài khoản ngân hàng và đối chiếu cả tài khoản ảo `subAccount`), XePay (mô phỏng dev), Google OAuth, Gemini AI/OCR và Brevo Email API qua HTTPS cổng 443.

Ngoài request của người dùng, server chạy các tác vụ nền: `ArchiveExpiryWorker` xóa ví đã lưu trữ quá 30 ngày, `BudgetPlanWorker` tạo kỳ ngân sách mới theo kế hoạch, `RecurringWorker` sinh kỳ định kỳ trước 7 ngày, `EmailDeliveryWorker` gửi email mỗi 10 giây, `UnclassifiedDigestWorker` nhắc giao dịch chưa phân loại mỗi ngày và `PumiForecastWorker` gửi thông báo dự báo ngân sách khi được bật.

Các mẫu thiết kế chính được áp dụng ở tầng server:

| Mẫu thiết kế                       | Vị trí áp dụng trong Pumo                                                                                                                                                                                                                                                                                | Lý do chọn                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unit of Work                       | `PostgresUnitOfWork` mở một giao dịch PostgreSQL cho mọi `DbContext` trong cùng một request.                                                                                                                                                                                                             | Ghi giao dịch, cập nhật số dư và đánh giá ngân sách phải cùng thành công hoặc cùng hoàn tác.                                      |
| Repository                         | `IIdentityStore`, `ILedgerStore`, `IPlanningStore`, `IRecurringStore`, `INotificationStore`, `IDraftStore` ở tầng Application, cài đặt bằng EF Core.                                                                                                                                                     | Use case không phụ thuộc EF Core, dễ thay bằng bản giả khi viết unit test.                                                        |
| Facade                             | `ILedgerQueryFacade`, `ILedgerCommandFacade`, `IPlanningQueryFacade`, `IPlanningCommandFacade`, `IRecurringQueryFacade`, `INotificationPublisher` đặt trong `Contracts`.                                                                                                                                 | Module khác chỉ gọi qua một cửa, không đọc thẳng bảng của module khác, giữ nguyên bất biến từng Epic.                             |
| Publish-Subscribe trong tiến trình | `InProcessIntegrationEventBus` với `FinancialStateChangedEvent`, `PurposeWalletPausedEvent`, `SourceWalletArchivedEvent`, `LedgerEntryRemovedEvent`.                                                                                                                                                     | Ledger không cần biết Planning hay Recurring phản ứng thế nào; sự kiện chạy trước khi commit nên không lệch dữ liệu.              |
| Adapter (Ports and Adapters)       | `IGoogleTokenVerifier` cho Google OAuth, `ISePayOAuthClient` và `ITokenProtector` cho SePay OAuth 2.0, `IBankGateway` cho XePay (dev), `IEmailSender` (`BrevoEmailSender` qua HTTPS 443), `IPumiTextRecognizer`, `IReceiptRecognizer` & `IPumiAssistantAi` cho Gemini/quy tắc, `WorkspaceGateway` ở Web. | Đổi nhà cung cấp ngân hàng, dịch vụ email, xác thực ngoài, mô hình AI hay chạy chế độ sandbox mà không sửa use case và giao diện. |
| Outbox                             | Bảng `movements` của XePay và `email_deliveries` của Notifications, kèm worker gửi lại có khóa thuê bao tạm (`LeaseUntil`).                                                                                                                                                                              | Webhook và email không bị mất khi mạng lỗi; worker đọc bản ghi chưa gửi và gửi lại.                                               |

Ngoài ra, các thao tác ghi giao dịch, phân bổ ngân sách và tạo bản nháp Pumi nhận `requestId` để chống ghi trùng khi người dùng bấm hai lần hoặc client gửi lại. Các use case làm thay đổi số dư đều lấy khóa `pg_advisory_xact_lock` theo người dùng để các yêu cầu đồng thời không làm số dư âm.

### Tầng Cơ sở dữ liệu

Tầng này dùng PostgreSQL 18 với cơ sở dữ liệu `pumo`, chia sáu schema theo module để mỗi module chỉ đọc ghi bảng của mình:

- `identity`: tài khoản, phiên đăng nhập (kèm nhãn thiết bị), mã OTP, thiết bị đã biết, lịch sử kiểm duyệt.
- `ledger`: ví nguồn, ví mục đích, giao dịch và kết nối ngân hàng SePay (`bank_connections` lưu access/refresh token mã hóa AES-256-GCM cùng `WebhookSecret` riêng theo từng người dùng).
- `planning`: kỳ ngân sách, phân bổ, kế hoạch, mục tiêu tiết kiệm và các khoản nạp, rút, chi.
- `recurring`: lịch định kỳ và các kỳ phát sinh.
- `notifications`: thông báo, cài đặt nhận email, lượt gửi email.
- `pumi`: bản nháp giao dịch và lịch sử tương tác trợ lý.

Mỗi module quản lý bộ migration riêng bằng EF Core theo từng schema và tự động áp dụng khi khởi động API nếu bật `Database:MigrateOnStartup=true`. Khi một thao tác cần ghi vào nhiều schema, các `DbContext` dùng chung một kết nối và một giao dịch PostgreSQL nên dữ liệu luôn nhất quán; ngay khi kết thúc giao dịch, `ScopedDatabaseSession` giải phóng kết nối vật lý về Npgsql pool trước khi gọi các dịch vụ HTTP bên ngoài (Brevo, Gemini) và xóa `ChangeTracker` nếu hoàn tác. Hạ tầng hỗ trợ cả PostgreSQL 18 cục bộ qua .NET Aspire lẫn PostgreSQL cloud trên Supabase (chuẩn hóa URI `postgresql://`, `SSL Mode=Require` và tương thích transaction pooler cổng `6543` / `pgbouncer=true`). XePay dùng cơ sở dữ liệu riêng chỉ trong môi trường phát triển/mô phỏng. Cấu trúc chi tiết của từng bảng được trình bày ở mục Thiết kế dữ liệu.

### Công nghệ sử dụng

| Thành phần            | Công nghệ                                                                                                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Giao diện             | React 19, TypeScript, Vite 8, Tailwind CSS 4; Web/PWA (Desktop & Mobile). Production trên Azure Static Web Apps (`pumo.uk`, `mod.pumo.uk`); Staging trên Cloudflare Pages (`staging.pumo.uk`, `mod.staging.pumo.uk`).             |
| API nghiệp vụ         | .NET 10, ASP.NET Core Minimal APIs, FluentValidation, OpenAPI & Scalar; đóng gói Docker chung loopback Pumi Agent. Production trên Azure Container Apps Consumption (`api.pumo.uk`); Staging trên Render (`api-staging.pumo.uk`). |
| Dịch vụ Pumi Agent    | Python 3.12, FastAPI, LangGraph, Pydantic v2 (`apps/pumi-agent`); giao tiếp nội bộ qua hợp đồng HTTP v1 có phiên bản, xác thực `PUMI_SERVICE_TOKEN` và giới hạn deadline tuyệt đối.                                               |
| Truy cập dữ liệu      | Entity Framework Core với Npgsql; mỗi module một `DbContext` và bộ migration riêng theo schema.                                                                                                                                   |
| Cơ sở dữ liệu         | PostgreSQL 18 (cục bộ & Supabase cloud), cơ sở dữ liệu `pumo` chia 6 schema (23 bảng) theo module.                                                                                                                                |
| Xác thực & Bảo mật    | JWT Bearer (claim `sub`, `sid`), Google OAuth 2.0 (`Google.Apis.Auth`), mã hóa token ngân hàng bằng AES-256-GCM.                                                                                                                  |
| Dịch vụ bên ngoài     | SePay Open Banking (OAuth 2.0 đa người dùng & Webhook Apikey riêng); Brevo Transactional Email API (HTTPS 443); Google Gemini API (văn bản & OCR hóa đơn); XePay (giả lập dev qua HMAC-SHA256).                                   |
| Điều phối và kiểm thử | .NET Aspire điều phối cục bộ; xUnit cho kiểm thử tích hợp & kiểm thử kiến trúc (`ArchitectureFitnessTests`).                                                                                                                      |

### Mô hình C4

#### Ngữ cảnh hệ thống (Context)

Người dùng quản lý tài chính cá nhân và duyệt các giao dịch do Pumi gợi ý. Kiểm duyệt viên dùng Mod Portal để quản lý tài khoản. SePay Open Banking cho phép từng người dùng ủy quyền qua OAuth 2.0, gửi biến động tức thời qua webhook (kèm `Apikey` riêng) và cung cấp lịch sử để Pumo đối soát các giao dịch còn thiếu.

![C4 Context của Pumo với hai tác nhân và bốn hệ thống bên ngoài](assets/vn-38-c4-context.png)

#### Các khối triển khai (Container)

Web/PWA (Production trên Azure Static Web Apps, Staging trên Cloudflare Pages) gọi `Pumo.Api` đóng gói Docker chung `.NET 10` và loopback Python Pumi Agent (Production trên Azure Container Apps Consumption tại `api.pumo.uk`, Staging trên Render tại `api-staging.pumo.uk`) qua HTTPS/JSON dùng cookie phiên `HttpOnly` giới hạn theo host hoặc JWT Bearer. API xử lý nghiệp vụ, mã hóa token ngân hàng bằng AES-256-GCM, chạy các tác vụ nền và đọc ghi PostgreSQL 18 (Supabase). API tích hợp Google OAuth 2.0 cho đăng nhập, Google Gemini API để nhận diện câu nhập và OCR ảnh hóa đơn, SePay Open Banking cho đồng bộ tài khoản ngân hàng đa người dùng và Brevo Transactional Email API qua HTTPS cổng 443 để gửi mã OTP và email thông báo từ `noreply@pumo.uk` (tránh bị chặn cổng SMTP 25/465/587 trên hạ tầng PaaS).

![C4 Container của Pumo với hai ứng dụng khách, API, PostgreSQL và các kết nối ngoài](assets/vn-38-c4-container.png)

Ở môi trường phát triển cục bộ không có khóa dịch vụ ngoài, nhóm vẫn giữ `XePay` làm ngân hàng giả lập, bộ phân tích tiếng Việt cục bộ làm fallback cho Pumi khi chưa cấu hình Gemini, và `LocalSandboxGateway` trên trình duyệt cho phép trải nghiệm ngoại tuyến.

#### Thành phần bên trong API (Component)

`Pumo.Api` triển khai theo kiến trúc **Modular Monolith**. Sáu module chạy trong cùng tiến trình và công bố hợp đồng qua project `Contracts`. Sơ đồ thể hiện các tương tác tiêu biểu. Chẳng hạn, khi người dùng xác nhận nháp Pumi hoặc ghi giao dịch mới cho một kỳ định kỳ, module tương ứng gọi Ledger để ghi sổ. Planning nhận sự kiện thay đổi tài chính và yêu cầu Notifications phát cảnh báo khi ngân sách đạt ngưỡng.

![C4 Component của Pumo.Api với sáu module nghiệp vụ và các luồng ghi sổ, cảnh báo, xác thực](assets/vn-38-c4-component.png)

Mỗi module có `DbContext` và bộ migration riêng. Với thao tác liên quan đến nhiều module, các `DbContext` tham gia cùng một giao dịch PostgreSQL. Ví dụ, khi người dùng duyệt nháp Pumi, việc tạo bút toán trong Ledger và đánh dấu nháp đã ghi sổ cùng thành công hoặc cùng hoàn tác. Cách tổ chức này giữ trách nhiệm dữ liệu theo module và bảo đảm sổ giao dịch nhất quán khi một bước xử lý gặp lỗi.

## Sơ đồ lớp

Sơ đồ lớp tổng dưới đây thể hiện các lớp xử lý chính của `Pumo.Api` theo ba tầng dọc trên sáu cột module nghiệp vụ:

- **Controller Layer (`*.API`):** `Program` khởi tạo pipeline middleware rồi định tuyến yêu cầu tới các lớp endpoint tĩnh của từng module (`IdentityEndpoints`, `LedgerEndpoints`, `SePayEndpoints`, `XePayEndpoints`, `PlanningEndpoints`, `RecurringEndpoints`, `NotificationsEndpoints`, `PumiEndpoints`) để trích xuất danh tính người gọi và ánh xạ hợp đồng HTTP.
- **Service Layer (`*.Application`):** Gồm các lớp dịch vụ, luồng điều phối và bộ xử lý sự kiện/tác vụ nền (`SessionService`, `VerificationService`, `AccountService`, `ModerationService`; `WalletService`, `LedgerService`, `LedgerTransfers`, `BankSynchronization`, `SePayConnectionService`, `LedgerReports`; `PlanningWorkflow`, `PlanningService`, `GoalService`, `BudgetPlanProcessor` cùng các handler cân bằng ngân sách; `OccurrenceWorkflow`, `RecurringService`; `NotificationService`, `EmailDeliveryProcessor`, `UnclassifiedDigestProcessor`; `DraftWorkflow`, `DraftService`, `PumiAssistantService`). Tầng này kiểm soát toàn bộ bất biến và hạn mức ứng dụng (như tối đa 20 ví nguồn / 100 ví tổng, 200 giao dịch thủ công/ngày, 15 lượt Pumi/ngày, tối đa 3 mã OTP/15 phút) trước khi ghi sổ trong giao dịch chung của `IUnitOfWork`.
- **Data Access Layer (`*.Infrastructure`):** Gồm các cổng lưu trữ `IIdentityStore`, `ILedgerStore`, `IPlanningStore`, `IRecurringStore`, `INotificationStore`, `IDraftStore`, `IPumiInteractionStore` được cài đặt bằng EF Core (`Ef*Store`) trên `DbContext` của từng schema, cùng các adapter tích hợp dịch vụ ngoài (`SePayOAuthClient`, `AesGcmTokenProtector`, `XePayGateway`, `BrevoEmailSender`, `GeminiRecognizer`, `GoogleTokenVerifier`). Cấu trúc bảng, kiểu dữ liệu, khóa và ràng buộc lưu trữ của các thực thể được đặc tả chi tiết ở mục Thiết kế dữ liệu.

![Sơ đồ lớp hệ thống Pumo theo Controller Layer, Service Layer và Data Access Layer](assets/vn-40-class-overview.png)
