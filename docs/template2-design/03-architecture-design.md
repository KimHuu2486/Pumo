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

Toàn bộ mã nằm trong một repository: `apps/web` cho giao diện, `apps/modules/*` và `apps/building-blocks/*` cho backend, `apps/xepay` cho ngân hàng mô phỏng, `tests/` cho kiểm thử và `docs/` cho báo cáo. Phần TypeScript quản lý bằng pnpm workspace, phần .NET gom trong `Pumo.slnx`, còn `apphost.cs` (.NET Aspire) khởi động cùng lúc PostgreSQL, API, XePay và Web.

Với nhóm bốn người, một repository giúp một thay đổi hợp đồng API và phần giao diện dùng nó nằm chung một pull request, CI kiểm tra cả hai cùng lúc. Báo cáo, AI Log và mã nguồn cũng đi cùng lịch sử commit, thuận tiện cho việc xuất báo cáo lịch sử commit theo yêu cầu môn học.

### Tầng Client

Tầng client cung cấp giao diện để người dùng và kiểm duyệt viên tương tác với Pumo. Một mã React (Vite, TypeScript) chạy trên trình duyệt, cài như PWA và đóng gói thành ứng dụng Android, iOS bằng Capacitor. Tầng client gồm các thành phần chính:

1. Giao diện theo tính năng: mỗi nhóm màn hình nằm trong `src/features`, gồm tài khoản và xác thực, ví và giao dịch, ngân sách và thống kê, định kỳ và thông báo, trợ lý Pumi, Mod Portal.
2. WorkspaceProvider và WorkspaceGateway: lớp trung gian theo kiểu cổng và bộ chuyển đổi. `HttpWorkspaceGateway` gọi API thật và gom dữ liệu từ các module Ledger, Planning, Recurring, Notifications thành một trạng thái chung cho giao diện; `LocalSandboxGateway` chạy dữ liệu mẫu ngay trên trình duyệt khi chưa bật server.
3. API Client: mỗi module server có một client HTTP riêng (`identity-api`, `ledger-api`, `planning-api`, `recurring-api`, `notifications-api`, `pumi-api`), gửi JWT trong header và nhận JSON. Thông báo được làm mới bằng cách hỏi lại server mỗi 15 giây và khi người dùng quay lại tab.

### Tầng Server

Tầng server là `Pumo.Api`, chạy .NET 10 với ASP.NET Core Minimal APIs. Mọi request đi qua middleware trước khi vào module nghiệp vụ:

- Xử lý ngoại lệ: lỗi kiểm tra dữ liệu và vi phạm quy định nghiệp vụ trả về HTTP 422 kèm thông báo tiếng Việt, lỗi khác trả về HTTP 500.
- CORS: chỉ cho phép nguồn của ứng dụng Web và ứng dụng di động.
- Xác thực: `IdentityAuthentication` kiểm tra JWT và đối chiếu phiên trong token còn hiệu lực, đúng vai trò User hoặc Mod.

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

| Module        | Epic   | Trách nhiệm                                                                                         |
| ------------- | ------ | --------------------------------------------------------------------------------------------------- |
| Identity      | Epic 1 | Đăng ký bằng OTP, đăng nhập email hoặc Google, phiên và thiết bị, hồ sơ, kiểm duyệt tài khoản.      |
| Ledger        | Epic 2 | Ví nguồn, ví mục đích, giao dịch thu chi, chuyển tiền nội bộ, đồng bộ ngân hàng, báo cáo dòng tiền. |
| Planning      | Epic 3 | Kỳ ngân sách, phân bổ hạn mức, kế hoạch tự động, mục tiêu tiết kiệm, cảnh báo ngưỡng.               |
| Recurring     | Epic 4 | Lịch thu chi định kỳ, sinh kỳ đến hạn, xác nhận hoặc bỏ qua kỳ.                                     |
| Notifications | Epic 4 | Thông báo trong ứng dụng, cài đặt nhận email, hàng đợi gửi email.                                   |
| Pumi          | Epic 5 | Nhận diện câu nhập và ảnh hóa đơn thành bản nháp, xác nhận để ghi sổ.                               |

Trong mỗi module, request đi qua ba lớp giống mô hình phân lớp quen thuộc:

1. Lớp điều khiển (tầng `API`): các lớp `*Endpoints` nhận request, đọc danh tính người dùng từ JWT và gọi lớp dịch vụ.
2. Lớp dịch vụ (tầng `Application`): service, workflow và handler xử lý nghiệp vụ, kiểm tra quy định, phát sự kiện cho module khác.
3. Lớp truy cập dữ liệu (tầng `Infrastructure`): repository cài đặt bằng EF Core, `DbContext` riêng của module và bộ chuyển đổi tới dịch vụ ngoài như XePay, Gemini, SMTP.

Ngoài request của người dùng, server chạy các tác vụ nền: `ArchiveExpiryWorker` xóa ví đã lưu trữ quá 30 ngày, `BudgetPlanWorker` tạo kỳ ngân sách mới theo kế hoạch, `RecurringWorker` sinh kỳ định kỳ, `EmailDeliveryWorker` gửi email mỗi 10 giây và `UnclassifiedDigestWorker` nhắc giao dịch chưa phân loại mỗi ngày.

Các mẫu thiết kế chính được áp dụng ở tầng server:

| Mẫu thiết kế                       | Vị trí áp dụng trong Pumo                                                                             | Lý do chọn                                                                                                           |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Unit of Work                       | `PostgresUnitOfWork` mở một giao dịch PostgreSQL cho mọi `DbContext` trong cùng một request.          | Ghi giao dịch, cập nhật số dư và đánh giá ngân sách phải cùng thành công hoặc cùng hoàn tác.                         |
| Repository                         | `ILedgerStore`, `IPlanningStore`, `IRecurringStore` ở tầng Application, cài đặt bằng EF Core.         | Use case không phụ thuộc EF Core, dễ thay bằng bản giả khi viết unit test.                                           |
| Facade                             | `ILedgerQueryFacade`, `ILedgerCommandFacade`, `IPlanningCommandFacade` đặt trong `Contracts`.         | Module khác chỉ gọi qua một cửa, không đọc thẳng bảng của Ledger, giữ nguyên các quy định của Epic 2.                |
| Publish-Subscribe trong tiến trình | `InProcessIntegrationEventBus` với `FinancialStateChangedEvent`, `LedgerEntryRemovedEvent`...         | Ledger không cần biết Planning hay Recurring phản ứng thế nào; sự kiện chạy trước khi commit nên không lệch dữ liệu. |
| Adapter (Ports and Adapters)       | `IBankGateway` cho XePay, `IPumiTextRecognizer` cho Gemini hoặc bộ quy tắc, `WorkspaceGateway` ở Web. | Đổi nhà cung cấp ngân hàng, mô hình AI hay chạy chế độ sandbox mà không sửa use case và giao diện.                   |
| Outbox                             | Bảng `movements` của XePay và `email_deliveries` của Notifications, kèm worker gửi lại.               | Webhook và email không bị mất khi mạng lỗi; worker đọc bản ghi chưa gửi và gửi lại.                                  |

Ngoài ra, các thao tác ghi giao dịch, phân bổ ngân sách và tạo bản nháp Pumi nhận `requestId` để chống ghi trùng khi người dùng bấm hai lần hoặc client gửi lại. Các use case làm thay đổi số dư đều lấy khóa `pg_advisory_xact_lock` theo người dùng để các yêu cầu đồng thời không làm số dư âm.

### Tầng Cơ sở dữ liệu

Tầng này dùng PostgreSQL 18 với cơ sở dữ liệu `pumo`, chia sáu schema theo module để mỗi module chỉ đọc ghi bảng của mình:

- `identity`: tài khoản, phiên đăng nhập, mã OTP, thiết bị đã biết, lịch sử kiểm duyệt.
- `ledger`: ví nguồn, ví mục đích, giao dịch.
- `planning`: kỳ ngân sách, phân bổ, kế hoạch, mục tiêu tiết kiệm và các khoản nạp, rút, chi.
- `recurring`: lịch định kỳ và các kỳ phát sinh.
- `notifications`: thông báo, cài đặt nhận email, lượt gửi email.
- `pumi`: bản nháp giao dịch.

Mỗi module quản lý migration riêng bằng EF Core. Khi một thao tác cần ghi vào nhiều schema, các `DbContext` dùng chung một kết nối và một giao dịch PostgreSQL nên dữ liệu luôn nhất quán. XePay dùng một cơ sở dữ liệu riêng vì chỉ đóng vai ngân hàng mô phỏng. Cấu trúc chi tiết của từng bảng được trình bày ở mục Thiết kế dữ liệu.

### Công nghệ sử dụng

| Thành phần            | Công nghệ                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| Giao diện             | React 19, TypeScript, Vite 8, Tailwind CSS 4; Capacitor 8 đóng gói Android, iOS; hỗ trợ PWA.    |
| API nghiệp vụ         | .NET 10, ASP.NET Core Minimal APIs, FluentValidation, tài liệu API sinh bằng OpenAPI và Scalar. |
| Truy cập dữ liệu      | Entity Framework Core với Npgsql; mỗi module một `DbContext` và bộ migration riêng.             |
| Cơ sở dữ liệu         | PostgreSQL 18, cơ sở dữ liệu `pumo` chia sáu schema theo module.                                |
| Xác thực              | JWT Bearer (claim `sub`, `sid`), đăng nhập Google qua Google.Apis.Auth.                         |
| Dịch vụ bên ngoài     | Gemini cho Pumi; XePay mô phỏng ngân hàng qua webhook ký HMAC-SHA256; SMTP gửi email.           |
| Điều phối và kiểm thử | .NET Aspire khởi động toàn hệ thống; xUnit cho kiểm thử backend, kể cả kiểm thử kiến trúc.      |

### Mô hình C4

Theo gợi ý tham khảo C4 Model của biểu mẫu, kiến trúc được mô tả thêm ở ba mức: ngữ cảnh hệ thống, các khối triển khai và thành phần bên trong API.

#### Ngữ cảnh hệ thống (Context)

Người dùng quản lý tài chính cá nhân và duyệt các giao dịch do Pumi gợi ý. Kiểm duyệt viên dùng Mod Portal để quản lý tài khoản. SePay gửi biến động qua webhook và cung cấp lịch sử để Pumo đối soát các giao dịch còn thiếu.

![C4 Context của Pumo với hai tác nhân và bốn hệ thống bên ngoài](assets/vn-38-c4-context.png)

[Sơ đồ Context dạng SVG](assets/vn-38-c4-context.svg)

#### Các khối triển khai (Container)

Web và ứng dụng di động gọi cùng một API qua HTTPS. API xử lý nghiệp vụ, chạy các tác vụ nền và đọc ghi PostgreSQL. Trong thiết kế mục tiêu, API dùng Google OAuth cho đăng nhập, Gemini để nhận diện nội dung cho Pumi, SePay để đồng bộ ví liên kết và dịch vụ email để gửi OTP, thông báo.

![C4 Container của Pumo với hai ứng dụng khách, API, PostgreSQL và các kết nối ngoài](assets/vn-38-c4-container.png)

[Sơ đồ Container dạng SVG](assets/vn-38-c4-container.svg)

Trong prototype, XePay mô phỏng cổng ngân hàng. Pumi đã tạo được nháp từ văn bản bằng bộ phân tích cục bộ. Nhận diện ảnh hóa đơn mẫu và đăng nhập Google được mô phỏng trên giao diện sandbox.

#### Thành phần bên trong API (Component)

`Pumo.Api` triển khai theo kiến trúc **Modular Monolith**. Sáu module chạy trong cùng tiến trình và công bố hợp đồng qua project `Contracts`. Sơ đồ thể hiện các tương tác tiêu biểu. Chẳng hạn, khi người dùng xác nhận nháp Pumi hoặc ghi giao dịch mới cho một kỳ định kỳ, module tương ứng gọi Ledger để ghi sổ. Planning nhận sự kiện thay đổi tài chính và yêu cầu Notifications phát cảnh báo khi ngân sách đạt ngưỡng.

![C4 Component của Pumo.Api với sáu module nghiệp vụ và các luồng ghi sổ, cảnh báo, xác thực](assets/vn-38-c4-component.png)

[Sơ đồ Component dạng SVG](assets/vn-38-c4-component.svg)

Mỗi module có `DbContext` và migration riêng. Với thao tác liên quan đến nhiều module, các `DbContext` tham gia cùng một giao dịch PostgreSQL. Ví dụ, khi người dùng duyệt nháp Pumi, việc tạo bút toán trong Ledger và đánh dấu nháp đã ghi sổ cùng thành công hoặc cùng hoàn tác. Cách tổ chức này giữ trách nhiệm dữ liệu theo module và bảo đảm sổ giao dịch nhất quán khi một bước xử lý gặp lỗi.
