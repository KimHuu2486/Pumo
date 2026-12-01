# Pumo — Kiến trúc & Hướng dẫn Vận hành Hệ thống

> Xem [README của scaffold](../../README.md) để chạy môi trường hiện tại và kiểm tra phạm vi các use case còn TODO.

**Pumo** là ứng dụng quản lý tài chính cá nhân đa nền tảng (Web / PWA / Android / iOS), hỗ trợ quản lý ví nguồn & ví mục đích, sổ giao dịch thu/chi/chuyển khoản, lập ngân sách theo kỳ, mục tiêu tiết kiệm, lịch thu/chi định kỳ, thông báo, quản trị kiểm duyệt (Moderation), trợ lý nhập liệu thông minh (**Pumi**) và mô phỏng liên kết ngân hàng (**XePay**).

## 1. Bức tranh toàn cảnh & Điều phối hệ thống (`apphost.cs`)

Aspire chạy web, API và PostgreSQL 18 (hoặc bỏ qua container PostgreSQL cục bộ khi có `ConnectionStrings__Pumo` trỏ tới Cloud DB như Supabase). Web dùng sandbox trong trình duyệt. Khi bật `VITE_PUMO_API_MODE=true`, Vite chuyển request `/api` đến API. AppHost dùng database `pumo` và bật migration lúc khởi động. Bootstrap Moderator và dịch vụ giả lập XePay hiện dành cho giai đoạn tích hợp.

```mermaid
graph LR
    Web["React / Vite :5173"] -->|API mode| API["Pumo.Api :3001"]
    API --> DB[("PostgreSQL 18 / Supabase")]
    API -. "HTTPS 443" .-> Brevo["Brevo Email API"]
    API -. "OAuth 2.0 + Webhook" .-> SePay["SePay Open Banking"]
```

## 2. Kiến trúc backend và trách nhiệm của sáu module

Bảng dưới đây mô tả phạm vi nghiệp vụ của từng module. Trên scaffold, các use case còn TODO trả HTTP 501 và các worker nghiệp vụ đang tắt.

Thay vì gom chung toàn bộ code vào các thư mục kỹ thuật (`Controllers/`, `Services/`, `Models/`) hay tách sớm thành nhiều Microservices phức tạp, `Pumo.Api` áp dụng kiến trúc **Modular Monolith**: triển khai đơn giản như một ứng dụng duy nhất (`apps/Program.cs`), nhưng bên trong chia thành **6 Bounded Context (Module nghiệp vụ độc lập)** nằm tại `apps/modules/`:

| Module              | Trách nhiệm cốt lõi                                                                                                                                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**      | Tài khoản, đăng ký + OTP qua Brevo HTTPS (`IEmailSender`), đăng nhập mật khẩu/Google OAuth ID Token, JWT, quản lý danh sách thiết bị đang đăng nhập (`DeviceLabel`, thu hồi từng phiên), theo dõi thiết bị đã biết (`KnownDevices`), và cổng kiểm duyệt (Mod khóa/mở khóa tài khoản, lịch sử kiểm duyệt). |
| **`Ledger`**        | **Sổ cái tài chính (Module lõi).** Quản lý ví nguồn (tiền mặt, ngân hàng liên kết SePay Open Banking & XePay), ví mục đích (phân loại chi tiêu), giao dịch thu/chi, chuyển khoản nội bộ, giữ lại giao dịch đã xóa mềm, tự xử lý ví hết hạn lưu trữ (`ArchiveExpiryWorker`) và báo cáo dòng tiền.          |
| **`Planning`**      | Kế hoạch ngân sách theo kỳ (Budget Periods), phân bổ tiền vào ví mục đích, tự động xử lý kế hoạch đến hạn (`BudgetPlanWorker`), và mục tiêu tiết kiệm (Goals).                                                                                                                                            |
| **`Recurring`**     | Lịch thu/chi định kỳ (Schedules), tự động sinh kỳ (`RecurringWorker`) và xử lý các kỳ phát sinh (Occurrences — xác nhận + ghi sổ, bỏ qua kỳ, hoặc gắn với mục tiêu).                                                                                                                                      |
| **`Notifications`** | Trung tâm thông báo trong app (chống trùng lặp bằng `DeduplicationKey`), cài đặt nhận email theo loại, hàng đợi gửi email (`EmailDeliveryWorker`) và gộp nhắc giao dịch chưa phân loại (`UnclassifiedDigestWorker`).                                                                                      |
| **`Pumi`**          | Trợ lý tài chính AI: bóc tách giao dịch từ **văn bản** và **ảnh hóa đơn (Gemini OCR)** thành bản nháp (`Draft`), trả lời truy vấn số dư/thu chi, so sánh hai kỳ, gợi ý điều chỉnh ngân sách (`PumiAssistantService`, bảng `pumi.interactions`) và kiểm soát hạn mức chung trong ngày.                     |

### Cấu trúc 5 tầng chuẩn trong MỖI Module

Cả 6 module đều tuân thủ cùng một khuôn mẫu gồm 5 project `.csproj` (Clean Architecture thu nhỏ bên trong từng module):

```text
<Module>/
├── <Module>.Domain          # Thực thể (Entities) & luật nghiệp vụ cốt lõi. Không phụ thuộc framework nào.
├── <Module>.Contracts       # "Mặt tiền" công khai: DTOs, Facade Interfaces, Integration Events cho module khác dùng.
├── <Module>.Application     # UseCases (xử lý nghiệp vụ), Validators (FluentValidation), Event Handlers.
├── <Module>.Infrastructure  # EF Core DbContext, Migrations (schema riêng), Repository, Background Workers, triển khai Facade.
└── <Module>.API             # ASP.NET Core Minimal APIs (*Endpoints.cs) nhận HTTP Request và gọi xuống Application.
```

### Hàng rào bảo vệ kiến trúc (`ArchitectureFitnessTests.cs`)

Ranh giới giữa các module không chỉ là quy ước miệng mà được **ép buộc tự động bằng Reflection Test** trong `tests/api/ArchitectureFitnessTests.cs`:

- `Domain` và `Contracts` **tuyệt đối sạch**: cấm tham chiếu EF Core, Npgsql, ASP.NET Core hay bất kỳ module nào khác.

- `Application` và `Infrastructure` của Module A **chỉ được phép** tham chiếu vào `<ModuleB>.Contracts` — cấm đụng trực tiếp vào `Domain`, `Application`, `Infrastructure` hay `API` của Module B.

- `*.API` **bị cấm** tham chiếu `Infrastructure`, `EF Core` và các module khác (nhưng vẫn có thể dùng `Application`, `Contracts` và `Domain` **của chính module mình**).

- Mọi phương thức `public` trên tất cả kiểu được export trong `Contracts` và `Application` (bao gồm cả `class` và `interface`) **bị cấm** làm rò rỉ `DbContext` hay `DbTransaction` ra tham số trực tiếp.

### Nguyên tắc bắt buộc khi phát triển (DDD, Clean Architecture & Modular Monolith)

Mọi thay đổi mới ở cả Backend và Frontend đều **bắt buộc** tuân thủ các nguyên tắc dưới đây (được kiểm tra qua code review và `ArchitectureFitnessTests.cs`):

1. **DDD Domain Modeling — Cấm Primitive Obsession cho trạng thái nghiệp vụ:**
   - Mọi trạng thái hoặc chế độ có ý nghĩa nghiệp vụ trong `*.Domain` **bắt buộc** mô hình hóa bằng **strongly-typed `enum`** đi kèm lớp mapper `static class *Codes` (`Format` / `FromCode` / `Parse`) và cấu hình EF Core `.HasConversion(...)` ở `*.Infrastructure` (vẫn lưu cột `text` dễ đọc trên PostgreSQL). **Không dùng `const string` hay `string.Equals(...)`** để lưu hoặc rẽ nhánh state nghiệp vụ trong Entity/Aggregate.
   - Các mẫu chuẩn đã áp dụng thống nhất trong repo: `AccountRole` / `AccountRoleCodes` (`Identity`), `GoalStatus` / `GoalStatusCodes` (`Planning`), `ScheduleStatus` / `ScheduleStatusCodes` (`Recurring`), `EmailDeliveryStatus` / `EmailDeliveryStatusCodes` (`Notifications`).
   - **Rich Aggregate Root & Encapsulation:** Thuộc tính trạng thái và số dư trong Aggregate phải dùng `private set`, chỉ thay đổi qua phương thức nghiệp vụ có kiểm tra bất biến (`Link`, `Unlink`, `ApplyManualBalanceChange`, `UpdateBalanceFromMovement`, `ReconcileBalance`, `ChangeStatus`, …) và ném `DomainRuleException` của module (`LedgerRuleException`, `IdentityRuleException`, …) khi vi phạm.
   - **Domain thuần khiết:** `*.Domain` không phụ thuộc framework và không gọi trực tiếp `DateTimeOffset.Now` / `DateTime.UtcNow`; mọi mốc thời gian phải được truyền từ `TimeProvider`.

2. **Clean Architecture & Ports/Adapters:**
   - Chiều phụ thuộc đi một chiều vào trong (`API` → `Application` → `Domain` + `Contracts`; `Infrastructure` → `Application` + `Domain` + `Contracts`).
   - Mọi thao tác I/O, cơ sở dữ liệu, mã hóa và gọi dịch vụ ngoài (SePay, Brevo, Gemini, Google) phải đi qua **Port (`interface`)** ở `Application` hoặc `Contracts` (`ILedgerStore`, `IBankGateway`, `ISePayOAuthClient`, `ITokenProtector`, `IEmailSender`, `IReceiptRecognizer`), triển khai bằng Adapter ở `Infrastructure`.
   - Ở Frontend (`apps/web`), các màn hình trong `src/features/*` không gọi `fetch` hay raw API path trực tiếp; mọi tương tác dữ liệu đi qua `IWorkspaceGateway` và adapter HTTP theo module (`src/app/adapters/http/*-api.ts`).

3. **Modular Monolith & Cô lập Bounded Context:**
   - Mỗi module sở hữu schema PostgreSQL riêng (`identity`, `ledger`, `planning`, `recurring`, `notifications`, `pumi`); tuyệt đối không query/JOIN sang bảng của module khác.
   - Giao tiếp xuyên module chỉ đi qua `*.Contracts` (Query/Command Facade hoặc `IIntegrationEvent`).

4. **Transaction, Concurrency, Idempotency & Bất biến kế toán:**
   - **Cấm gọi HTTP ra ngoài bên trong DB Transaction hoặc khi đang giữ Advisory Lock:** Luôn hoàn tất gọi HTTP ngoài (SePay, Brevo, Gemini, Google) trước rồi mới mở `IUnitOfWork.ExecuteInTransactionAsync(...)` cùng `AcquireOwnerLockAsync` / `AcquireKeyLockAsync`.
   - **Idempotency bắt buộc:** Mọi luồng ghi, webhook và đồng bộ phải an toàn khi retry (`RequestId` cho giao dịch thủ công, `ProviderEventId` cho biến động ngân hàng, `DeduplicationKey` cho thông báo).
   - **Toàn vẹn sổ cái:** Không xóa cứng lịch sử tài chính có tham chiếu; không cho chỉnh tay số dư ví ngân hàng sau khi đã liên kết. Do các ngân hàng trên API SePay không cung cấp số dư tài khoản thực qua trường `accumulated`, Pumo bỏ qua `accumulated`: khi liên kết tài khoản SePay, người dùng chỉ nhập số dư khởi tạo **một lần duy nhất lúc liên kết** (hoặc xác nhận số dư hiện có khi nâng cấp ví thủ công), sau đó hệ thống tự động cộng/trừ theo các biến động mới phát sinh sau mốc `LinkedAt`. Cổng ngân hàng giả lập `XePay` dùng cho kiểm thử đối chiếu snapshot số dư xác nhận.

5. **Bảo mật & Cổng kiểm chứng bắt buộc:**
   - Không đưa secrets/API keys/credentials vào frontend, log ứng dụng hoặc Git; OAuth token bên thứ ba lưu trong DB bắt buộc mã hóa `AES-256-GCM` qua `ITokenProtector`.
   - Mọi PR lên `main` bắt buộc đạt toàn bộ bộ kiểm tra tự động: `check-documentation.mjs` (JSDoc/XML doc), ESLint, Prettier, `tsc --noEmit`, Vitest, `dotnet test`, Vite build và Playwright E2E.

## 3. Bản đồ API Endpoints

Toàn bộ API được xây dựng bằng **ASP.NET Core Minimal APIs**. Các route nghiệp vụ được lắp ráp tại Composition Root (`apps/Program.cs`), còn trong prototype, các route mô phỏng ngân hàng được đăng ký ở host `Pumo.XePay` riêng (`apps/xepay/Program.cs`):

| Host                       | Module / Nhóm      | Base Route                      | Chức năng chính                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Pumo.Api`** (`:3001`)   | **Identity**       | `/api/v1/identity/*`            | Đăng ký + OTP qua Brevo HTTPS, đăng nhập mật khẩu & Google (`/google/config`, `/google`), quản lý & thu hồi thiết bị đang đăng nhập (`/sessions`), đăng xuất, đổi mật khẩu, cập nhật hồ sơ.                                                                                     |
| **`Pumo.Api`** (`:3001`)   | **Moderation**     | `/api/v1/mod/*`                 | Danh sách tài khoản, lịch sử kiểm duyệt, khóa/mở khóa tài khoản.                                                                                                                                                                                                                |
| **`Pumo.Api`** (`:3001`)   | **Ledger**         | `/api/v1/ledger/*`              | Quản lý ví nguồn (tạo, lưu trữ, khôi phục, hủy liên kết), ví mục đích, giao dịch, chuyển khoản nội bộ, báo cáo.                                                                                                                                                                 |
| **`Pumo.Api`** (`:3001`)   | **Ledger (XePay)** | `/api/v1/xepay/*`               | Liên kết tài khoản ngân hàng XePay, đồng bộ giao dịch thủ công, nhận webhook (`/webhook`). _(Xem điều kiện bật bên dưới)_                                                                                                                                                       |
| **`Pumo.Api`** (`:3001`)   | **Ledger (SePay)** | `/api/v1/sepay/*`               | Kết nối SePay OAuth 2.0 theo từng user (`/status`, `/oauth/start`, `/oauth/complete`, `/oauth/mobile-callback`, `/connection`), danh sách/liên kết/đồng bộ tài khoản ngân hàng thật và webhook riêng `/webhook/{userId}`.                                                       |
| **`Pumo.Api`** (`:3001`)   | **Planning**       | `/api/v1/planning/*`            | Kế hoạch ngân sách, xử lý kỳ ngân sách, phân bổ tiền, mục tiêu tiết kiệm & chi tiêu từ mục tiêu.                                                                                                                                                                                |
| **`Pumo.Api`** (`:3001`)   | **Recurring**      | `/api/v1/recurring/*`           | Tạo/sửa lịch định kỳ, sinh kỳ phát sinh, bỏ qua hoặc xác nhận + ghi sổ giao dịch.                                                                                                                                                                                               |
| **`Pumo.Api`** (`:3001`)   | **Notifications**  | `/api/v1/notifications/*`       | Đọc thông báo, đánh dấu đã đọc, bật/tắt nhận email theo loại, xem trạng thái gửi email.                                                                                                                                                                                         |
| **`Pumo.Api`** (`:3001`)   | **Pumi**           | `/api/v1/pumi/*`                | Tạo nháp từ văn bản (`POST /drafts/text`) và ảnh hóa đơn (`POST /drafts/receipt`), truy vấn & so sánh tài chính (`POST /assistant/query`, `POST /assistant/compare`), xem hạn mức ngày, xác nhận nháp (`PUT /drafts/{id}/confirmation`), hủy nháp (`POST /drafts/{id}/cancel`). |
| **`Pumo.XePay`** (`:3002`) | **XePay Host**     | `/gateway/*`, `/institutions/*` | Mở tài khoản ngân hàng giả lập, nạp/rút/chuyển tiền giả lập, xem lịch sử và bắn lại webhook.                                                                                                                                                                                    |

> **Điều kiện bật route XePay trên `Pumo.Api`:** Endpoint nhận webhook (`POST /api/v1/xepay/webhook`) chỉ được đăng ký khi chạy ở môi trường `Development` và có đủ `ConnectionStrings__Pumo` + `XePay__WebhookKey`. Các route quản lý tài khoản, liên kết và đồng bộ (`/api/v1/xepay/accounts`, `/links`, `/links/{walletId}/sync`) còn yêu cầu thêm `Identity__SigningKey`. AppHost của scaffold để trống khóa XePay mặc định.

## 4. Giao tiếp và transaction xuyên module

Các luồng nghiệp vụ dưới đây dùng prototype làm tham chiếu triển khai. Scaffold giữ các hợp đồng và hạ tầng transaction.

Đây là phần cốt lõi giúp 6 module tách biệt hoàn toàn về code và dùng **6 schema riêng trong cùng database `pumo`** vẫn phối hợp nhịp nhàng như một hệ thống thống nhất. Toàn bộ hạ tầng dùng chung này nằm trong `apps/building-blocks/`.

### 4.1. Giao tiếp ĐỒNG BỘ giữa các Module (Direct Facade qua `.Contracts`)

Khi Module A **cần dữ liệu ngay lập tức** hoặc **cần thực thi một hành động bắt buộc thành công ngay trong luồng hiện tại** ở Module B, nó gọi qua interface đặt trong `<ModuleB>.Contracts`:

- **Đọc dữ liệu (Query Facades):**

  - `ILedgerQueryFacade`: Cho phép `Planning` lấy tổng số dư đã xác nhận (`GetConfirmedBalanceAsync`) hoặc tổng chi tiêu theo từng ví mục đích trong kỳ (`GetPeriodSnapshotAsync`) để tính ngân sách còn lại.

  - `IPlanningQueryFacade`: Kiểm tra mục tiêu tiết kiệm có đang hoạt động không (`IsGoalActiveAsync`).

  - `IRecurringQueryFacade`: Kiểm tra một giao dịch có đang gắn với kỳ định kỳ nào không (`HasLinkedOccurrenceAsync`).

  - `IIdentityDirectory`: Cho phép `Notifications` tra cứu email của user (`FindEmailAsync`) để gửi mail mà không cần truy vấn vào schema của `Identity`.

- **Ghi dữ liệu (Command Facades):**

  - `ILedgerCommandFacade`: Cho phép `Recurring` (khi xác nhận kỳ định kỳ) hoặc `Pumi` (khi xác nhận bản nháp) gọi `RecordManualEntryInTransactionAsync` để ghi thẳng giao dịch vào `Ledger`.

  - `IPlanningCommandFacade`: Cho phép ghi nhận khoản chi trích từ mục tiêu tiết kiệm (`ApplyGoalExpenseInTransactionAsync`).

  - `INotificationPublisher`: Cho phép bất kỳ module nào tạo mới hoặc đóng (resolve) thông báo cho user ngay trong transaction hiện tại.

### 4.2. Giao tiếp qua Sự kiện trong cùng tiến trình (`InProcessIntegrationEventBus`)

Khi một thay đổi ở Module A kéo theo nhiều hệ quả phụ ở các module khác (mà Module A không cần biết ai đang lắng nghe), Module A chỉ cần gọi `_eventBus.Publish(new SomeEvent(...))`.

_(Lưu ý: Hệ thống **không dùng Message Queue ngoài** và **không cần Outbox** ở tầng này vì mọi Event đều được xếp vào `Queue` trong RAM và chạy ngay **trong cùng 1 Database Transaction** trước khi commit — nếu có lỗi sẽ rollback toàn bộ)._

Bảng toàn bộ **Integration Events** hiện có trong hệ thống:

| Integration Event            | Module phát (Publish) | Module nghe (Handle)                                                                  | Hệ quả xử lý                                                                                                                                |
| ---------------------------- | --------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `FinancialStateChangedEvent` | `Ledger`, `Planning`  | `Planning` (`FinancialNotificationEventHandler`)                                      | Đánh giá lại tình trạng ngân sách (sắp hết, vượt mức, thiếu tiền phân bổ) và gọi `INotificationPublisher` để phát/đóng thông báo tương ứng. |
| `PurposeWalletPausedEvent`   | `Ledger`              | `Planning` (`ReclaimAllocationOnPurposePausedHandler`)                                | Khi ví mục đích bị tạm dừng, thu hồi lại phần ngân sách chưa tiêu của ví đó trong kỳ hiện tại.                                              |
| `SourceWalletArchivedEvent`  | `Ledger`              | `Planning` (`RebalanceOnSourceArchive`) & `Recurring` (`ClearArchivedScheduleSource`) | Cân bằng lại ngân sách nếu ví nguồn bị lưu trữ có mang theo số dư; gỡ liên kết ví nguồn đó khỏi các lịch định kỳ.                           |
| `LedgerEntryRemovedEvent`    | `Ledger`              | `Recurring` (`UnlinkOccurrenceOnEntryRemovedHandler`)                                 | Khi giao dịch bị xóa mềm, tự động gỡ liên kết ở kỳ định kỳ (`Occurrence`) tương ứng để user có thể xác nhận lại.                            |

_(Cơ chế chống trùng lặp bằng `HashSet` theo từng lượt giúp gom nhiều event giống nhau chạy 1 lần, đồng thời hỗ trợ event dây chuyền)._

### 4.3. Cơ chế Transaction xuyên Module (`ScopedDatabaseSession` + `PostgresUnitOfWork`)

**Bài toán đặt ra:** 6 module có **6 `DbContext` riêng biệt** và **6 schema riêng** trong cùng database `pumo` (mỗi module tự quản lý bảng `__EFMigrationsHistory` của mình). Làm sao để khi `Recurring` ghi 1 giao dịch sang `Ledger`, rồi `Ledger` phát event để `Planning` nhận và gọi tiếp sang `Notifications` qua `INotificationPublisher`, **tất cả cùng thành công hoặc cùng Rollback nếu có lỗi ở bước cuối?**

Pumo giải quyết bằng bộ 3 trong `Pumo.BuildingBlocks.Infrastructure`:

1. **`ScopedDatabaseSession` (Chia sẻ kết nối theo nhu cầu, nhả về pool ngay sau transaction):** Trong mỗi DI scope (ví dụ một HTTP request hoặc một lượt chạy của Background Worker), toàn bộ các `DbContext` (đều kế thừa `ModuleDbContext`) dùng chung `DbConnection` do `ScopedDatabaseSession` quản lý. Kết nối chỉ được mở khi cần và được trả về connection pool ngay khi transaction kết thúc (`Commit` hoặc `Rollback`, kèm `ChangeTracker.Clear()` khi rollback) để các bước gọi HTTP ra ngoài sau transaction (như gửi OTP qua Brevo) không giữ chiếm kết nối PostgreSQL.

2. **Tự động tham gia Transaction (`Track` & `UseTransaction`):** Ngay khi một `ModuleDbContext` được khởi tạo trong scope, nó tự đăng ký với `ScopedDatabaseSession`. Các `DbContext` tạo **trước `BEGIN`** sẽ được gắn transaction khi `PostgresUnitOfWork` mở transaction; các `DbContext` tạo **sau `BEGIN`** cũng được gắn ngay vào transaction hiện hành tại thời điểm đăng ký.

3. **Tuần tự hóa truy cập đồng thời (Advisory Lock):** Trước khi thay đổi số dư hoặc ngân sách, UseCase gọi `AcquireOwnerLockAsync(userId)`. Bên dưới, PostgreSQL thực thi `SELECT pg_advisory_xact_lock(hashtextextended(@key, @ns))` — tuần tự hóa các thao tác cùng lấy chung một khóa theo `userId` cho tới khi transaction kết thúc.

4. **Commit nguyên tử (Pre-commit Event Dispatch):**

```mermaid
sequenceDiagram
    participant EP as LedgerEndpoints
    participant UC as LedgerUseCases
    participant UoW as PostgresUnitOfWork
    participant DB as ScopedDatabaseSession (PostgreSQL)
    participant Bus as InProcessIntegrationEventBus
    participant Plan as Planning (EventHandler)

    EP->>UC: Ghi nhận giao dịch chi tiêu
    UC->>UoW: ExecuteInTransactionAsync(...)
    UoW->>DB: BeginTransactionAsync() (Gắn cho mọi DbContext trong DI scope)
    UC->>UoW: AcquireOwnerLockAsync(userId)
    UoW->>DB: pg_advisory_xact_lock(userId)
    UC->>DB: Lưu Entry vào schema Ledger (SaveChangesAsync)
    UC->>Bus: Publish(FinancialStateChangedEvent)
    Note over Bus: Event nằm trong Queue, chưa chạy ngay
    UC-->>UoW: Hoàn tất logic chính
    UoW->>Bus: DispatchPendingAsync() (TRƯỚC KHI COMMIT)
    Bus->>Plan: HandleAsync(FinancialStateChangedEvent)
    Plan->>DB: Tính lại ngân sách & gọi INotificationPublisher (cùng Transaction!)
    UoW->>DB: CommitAsync() (Nhả Advisory Lock)
    Note over UoW,DB: Nếu bất kỳ bước nào lỗi -> Clear Queue & Rollback toàn bộ!
```

### 4.4. Giao tiếp giữa `Pumo.Api` và `Pumo.XePay` (Signed Webhook)

Khi có biến động số dư phát sinh trên ngân hàng giả lập `Pumo.XePay` (`POST /institutions/operations`):

1. `SimulatedBank` lưu giao dịch vào DB `xepay` (bảng `movements` với `sent_at = NULL`) để làm hàng đợi giao hàng (tư duy Outbox).

2. `WebhookDispatcher` (`BackgroundService`) lấy các biến động đến lượt gửi để xử lý liên tục (khi chưa có biến động đến lượt, nó chờ **1 giây** rồi kiểm tra lại). Với mỗi biến động, dispatcher serialize thành JSON, rồi dùng khóa **`XePay:WebhookKey`** (được `apphost.cs` sinh và cấp giống nhau cho cả 2 service) để ký **HMAC-SHA256** gắn vào header `X-XePay-Signature`.

3. `WebhookDispatcher` gửi `POST http://127.0.0.1:3001/api/v1/xepay/webhook`.

4. Endpoint `ReceiveWebhookAsync` trong `LedgerEndpoints.cs` xác thực chữ ký HMAC (sai chữ ký trả về `401`), gọi `BankSynchronization.ApplyMovementAsync(...)` để xử lý biến động (ghi giao dịch vào `Ledger` ở trạng thái chưa phân loại và phát sự kiện cập nhật số dư + thông báo), rồi trả về **`HTTP 204 No Content`**. Lưu ý: `204` xác nhận request đã được xử lý thành công, **kể cả khi `Ledger` bỏ qua biến động** vì chưa có ví liên kết, biến động đã nhập trước đó, hoặc xảy ra trước hay đúng mốc liên kết.

5. `WebhookDispatcher` kiểm tra HTTP Status Code trả về: nếu là `2xx` (`204`), `SimulatedBank` cập nhật `sent_at = now()` để chốt đơn; nếu lỗi mạng hoặc nhận `4xx`/`5xx`, nó hẹn `next_attempt_at = now() + 5s` để tự động retry cho tới khi thành công.

### 4.5. Giao tiếp giữa Pumo và AI (Module `Pumi` — Heuristic, Gemini OCR & Truy vấn Tài chính)

Khi người dùng gửi câu hỏi/mô tả giao dịch (`POST /api/v1/pumi/drafts/text`, `POST /api/v1/pumi/assistant/query`), so sánh hai kỳ (`POST /api/v1/pumi/assistant/compare`), hoặc ảnh hóa đơn PNG/JPEG ≤ 5 MB (`POST /api/v1/pumi/drafts/receipt`) vào trợ lý `Pumi`:

1. `PumiEndpoints` áp dụng rate limit `"pumi-ai"` (`12 lượt/phút/người dùng` trên Production), kiểm tra kích thước/magic bytes của ảnh (trả `400`/`413` nếu không hợp lệ), kiểm tra cấu hình `IReceiptRecognizer` (trả `503` nếu chưa bật Gemini), và bọc filter dịch lỗi mạng/HTTP/timeout từ Gemini thành `502 Bad Gateway`. Sau đó request đi qua `DraftWorkflow` hoặc `PumiAssistantService` để kiểm tra hạn mức ngày chung (`15 lượt/ngày` mỗi user trên tổng `drafts` và `interactions`) cùng chống gửi trùng theo `RequestId` **trước khi** mở transaction ghi DB.

2. Tầng Application gọi qua các cổng trừu tượng **`IPumiTextRecognizer`**, **`IReceiptRecognizer`** và **`IPumiAssistantAnalyzer`** (Strategy/Adapter Pattern):

   - **Khi chưa đặt `Pumi:GeminiKey`:** `IPumiTextRecognizer` và `IPumiAssistantAnalyzer` dùng **`LocalHeuristicTextRecognizer`** chạy cục bộ trong `Pumo.Api` cho luồng văn bản/truy vấn; endpoint `/drafts/receipt` trả `503` (trong chế độ sandbox FE dùng ảnh hóa đơn mẫu cục bộ).

   - **Khi cấu hình `Pumi:GeminiKey` + `Pumi:GeminiModel`:** `Pumi.Infrastructure` đăng ký **`GeminiRecognizer`** cho cả 3 cổng, gọi Gemini API với `responseMimeType = "application/json"` và `responseSchema` tường minh; riêng số liệu số dư, thu/chi, so sánh kỳ và trần gợi ý ngân sách luôn do Backend tính xác định từ `ILedgerQueryFacade` và `IPlanningQueryFacade`.

3. Kết quả nhận diện giao dịch được lưu thành bản nháp (`Draft`) trong schema `pumi` (nháp từ ảnh có hạn xác nhận 24 giờ qua `ExpiresAt`; ảnh gốc không lưu lâu dài trên server), còn các lượt hỏi đáp/so sánh/gợi ý được ghi nhận vào bảng `pumi.interactions` để tính chung hạn mức ngày và chống gửi lặp theo `RequestId`.

4. Khi người dùng bấm xác nhận (`PUT /api/v1/pumi/drafts/{id}/confirmation`), `DraftWorkflow` mở `PostgresUnitOfWork` và gọi đồng bộ sang `ILedgerCommandFacade` (ghi giao dịch thật vào `Ledger`) + `IPlanningCommandFacade` (nếu gắn mục tiêu tiết kiệm), rồi đánh dấu bản nháp đã hoàn tất trong cùng 1 Transaction. Nếu không dùng nữa, user hủy nháp qua `POST /api/v1/pumi/drafts/{id}/cancel`.

### 4.6. Cơ chế Thông báo & Gửi Email ngầm (Module `Notifications` — Outbox + Worker)

Module `Notifications` sở hữu schema `notifications` riêng với 3 bảng (`notifications`, `notification_preferences`, `email_deliveries`), hỗ trợ 11 loại cảnh báo (`upcoming`, `due`, `overdue`, `budget-near`, `budget-exceeded`, `allocation-shortfall`, `funds-shortfall`, `sync-error`, `unclassified`, `password-changed`, `new-device`).

**Email qua Brevo HTTPS & OTP.** `BrevoEmailSender` gọi trực tiếp `POST https://api.brevo.com/v3/smtp/email` qua cổng HTTPS 443 (tránh bị cloud host như Render Free chặn cổng SMTP) khi có `Notifications__Email__ApiKey` và `Notifications__Email__From`. Adapter này được dùng chung cho cả hàng đợi thông báo (worker trên scaffold đang tắt chờ triển khai `EmailDeliveryProcessor.ProcessNextAsync`) và luồng gửi mã OTP của `Identity` (`Program.cs` nối callback gửi OTP với timeout 10 giây; endpoint trả `204` khi gửi thành công hoặc `503` khi chưa cấu hình/gửi lỗi).

**Luồng thông báo trong prototype để tham chiếu khi triển khai worker:**

1. **Phát & chống trùng lặp (Trong cùng Transaction):** Các module khác (`Planning`, `Ledger`, `Recurring`, `Identity`) gọi `INotificationPublisher.PublishAsync(...)`. Hệ thống dùng unique index `(UserId, DeduplicationKey)` để tránh spam cùng một cảnh báo. Nếu user đã bật nhận email cho loại thông báo đó, một bản ghi `pending` được ghi thẳng vào bảng `email_deliveries` (mô hình **Outbox**).

2. **Tự đóng thông báo:** Khi nguyên nhân cảnh báo được giải quyết (ví dụ user đã phân loại hết giao dịch), `ResolveAsync(...)` tự động đặt `ConditionActive = false` và chuyển các email chưa gửi sang trạng thái `cancelled`.

3. **Gửi Email ngầm (`EmailDeliveryWorker`):** Một `BackgroundService` chạy định kỳ mỗi **10 giây** (tối đa 20 email/lượt). `EmailDeliveryProcessor` dùng `FOR UPDATE SKIP LOCKED` kèm cơ chế khóa tạm (**Lease 2 phút**) trong PostgreSQL để hạn chế việc hai worker cùng nhận một bản ghi trong thời hạn khóa, sau đó gửi mail qua `BrevoEmailSender`. Nếu gửi thất bại, hệ thống thực hiện **tối đa 8 lượt gửi tính cả lần đầu** theo cơ chế exponential backoff.

4. **Quét tổng hợp định kỳ (`UnclassifiedDigestWorker`):** Một `BackgroundService` khác chạy mỗi **1 phút**, nhưng chỉ bắt đầu xét từ **09:00 UTC+7** và dùng khóa theo ngày để gộp thông báo nhắc các giao dịch chưa phân loại.

5. **Cập nhật lên Frontend:** Phía `apps/web` (`WorkspaceProvider.tsx`) gọi nhẹ 3 đầu mối sổ cái mỗi **8 giây** (`pollLiveLedger`) để tự cập nhật giao dịch webhook mới không cần F5, gọi `GET /api/v1/notifications` bằng **HTTP Polling mỗi 15 giây**, và làm mới tức thời khi người dùng quay lại tab trình duyệt (`window.focus` / `visibilitychange`).

## 5. Vòng đời một HTTP Request trong `Pumo.Api`

Mọi request từ Frontend đi vào `apps/Program.cs` đều đi qua một Middleware Pipeline cố định:

1. **Forwarded Headers & OWASP Security Headers (`UseForwardedHeaders` + middleware bảo mật):** Đọc đúng IP/giao thức thật (`X-Forwarded-For`, `X-Forwarded-Proto`) từ danh sách mạng proxy tin cậy (`Security:KnownProxyNetworks`, hỗ trợ thay thế danh sách mặc định qua `Security:ReplaceDefaultProxyNetworks`), đồng thời gắn `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` và `Strict-Transport-Security` (HSTS trên Production HTTPS).

2. **Global Exception Boundary (`UsePumoExceptionHandling`):** Bọc ngoài cùng phần nghiệp vụ. Tự động chuyển đổi exception thành phản hồi chuẩn:

   - `BadHttpRequestException` → **HTTP 400** (JSON/body không hợp lệ) hoặc **HTTP 413** (vượt kích thước cho phép) theo chuẩn `ProblemDetails`.

   - `FluentValidation.ValidationException` → **HTTP 422** chuẩn RFC 9457 `ValidationProblemDetails` (thông báo lỗi tiếng Việt).

   - `DomainRuleException` (lỗi vi phạm quy tắc nghiệp vụ từ bất kỳ module nào) → **HTTP 422** `ProblemDetails`.

   - `OperationCanceledException` khi client chủ động đóng kết nối → **HTTP 499**; lỗi hệ thống không mong muốn khác → **HTTP 500** (`{ "error": "Internal server error" }`).

3. **CORS (`PumoClients`) & Rate Limiter (`UseRateLimiter`):** Cho phép Web (`localhost:5173`, `4173`), mạng LAN nội bộ khi dev (`192.168.*`, `10.*`), app Mobile Capacitor (`capacitor://localhost`, `ionic://localhost`) và domain cloud (`Cors:AllowedOrigins`). Hệ thống áp dụng các policy giới hạn tần suất (trả `429`): `"auth"` theo IP cửa sổ trượt 1 phút trên 6 endpoint xác thực công khai cùng `PUT /api/v1/identity/password` (mặc định 10 lượt/phút trên Production), và `"pumi-ai"` (mặc định 12 lượt/phút trên mỗi tài khoản người dùng ở Production cho các route AI của `Pumi`), cùng `"avatar-read"` (60 lượt/phút) và `"avatar-write"` (10 lượt/phút) theo tài khoản cho ảnh đại diện. Trên Production, khi bật SePay, hệ thống bắt buộc tách riêng `SePay:TokenEncryptionKey` khác `SePay:ClientSecret` (fail-fast khi khởi động).

4. **Authentication & Authorization:** Xác thực JWT Bearer token kèm kiểm tra phiên hoạt động trong DB (`identity.sessions`), chống Timing Attack khi đăng nhập và khóa tạm 15 phút sau 5 lần nhập sai (`Account.RecordFailedLogin`). Tại các Endpoint, danh tính người dùng và phiên đăng nhập được trích xuất an toàn qua `RequestOwner.GetId(principal)` (claim `sub`) và `RequestOwner.GetSessionId(principal)` (claim `sid`).

5. **Minimal API Endpoint (`*Endpoints.cs`):** Nhận request, gọi UseCase trong `*.Application`, trả về JSON DTO từ `*.Contracts`.

## 6. Kiến trúc Frontend (`apps/web`) — Ports & Adapters + Đa nền tảng

Frontend tổ chức luồng dữ liệu chính đi qua `WorkspaceProvider` theo mô hình **Ports & Adapters (Hexagonal Architecture)**:

```text
UI Components (src/features/*)
       │
       ├──► (Luồng chính) WorkspaceProvider (src/app/WorkspaceProvider.tsx)
       │          │
       │          ▼
       │    WorkspaceGateway [PORT] (src/app/ports/workspace-gateway.ts)
       │          ├──► HttpWorkspaceGateway [ADAPTER]  ──► Gọi Pumo.Api + workspace-assembler.ts
       │          └──► LocalSandboxGateway  [ADAPTER]  ──► Chạy dữ liệu local/demo (không cần Backend)
       │
       └──► (Luồng riêng) PumiPage.tsx ──► Kiểm tra apiMode & gọi trực tiếp adapter HTTP (pumi-api.ts)
```

- **Gom dữ liệu đa module (`adapters/http/`):** Mỗi module Backend có một API client riêng (`identity-api.ts`, `ledger-api.ts`, `planning-api.ts`, `recurring-api.ts`, `notifications-api.ts`, `pumi-api.ts`). Trong đó, hồ sơ `Identity` được tải trước và truyền vào; `workspace-assembler.ts` gom dữ liệu sổ từ 4 module **`Ledger`, `Planning`, `Recurring` và `Notifications`** về thành trạng thái làm việc thống nhất cho UI (riêng `ReportsPage.tsx` gọi bổ sung `GET /api/v1/ledger/report` khi lịch sử giao dịch chạm ngưỡng 5.000 dòng). Trợ lý `Pumi` đi theo luồng riêng (màn hình `PumiPage.tsx` tự kiểm tra `apiMode` để gọi `pumi-api.ts` hoặc xử lý sandbox).

- **Chế độ Sandbox (`adapters/sandbox/`):** Cho phép chạy thử toàn bộ ứng dụng và test logic tài chính trên trình duyệt mà không cần bật Backend/PostgreSQL.

- **Đóng gói Mobile (Capacitor):** Thư mục `android/`, `ios/` và lớp `src/app/platform/` (`native-bridge.ts`, `runtime.ts`, `session-storage.ts`) bọc ứng dụng web thành app di động native.

## 7. Cấu trúc Thư mục & Lộ trình Đọc Code Nhanh

```text
Pumo/
├── Pumo.slnx                        # Solution .NET tổng hợp toàn bộ Backend
├── Dockerfile                       # Multi-stage .NET 10 Docker build cho triển khai Cloud (Render/Railway/VPS)
├── apphost.cs                       # .NET Aspire AppHost điều phối API, web và PostgreSQL (local hoặc Cloud URI)
├── apps/
│   ├── Program.cs & Pumo.Api.csproj # Entry point & Composition Root của Core Backend
│   ├── building-blocks/             # Hạ tầng lõi (UnitOfWork, EventBus, DbSession, RequestOwner)
│   ├── shared/Pumo.Shared/          # Shared Kernel (AccountRoleNames, BusinessCalendar, InputRules)
│   ├── modules/                     # 6 Module nghiệp vụ (Identity, Ledger, Planning, Recurring, Notifications, Pumi)
│   └── web/                         # Frontend React + Vite + Capacitor (Web / PWA / Android / iOS)
└── tests/
    └── api/              # Bộ test kiến trúc (ArchitectureFitnessTests) & integration tests
```

**Lộ trình đọc code từ trên xuống dưới (cho người mới):**

1. **`apphost.cs` & `apps/Program.cs`** — Hiểu cách toàn hệ thống được lắp ráp và khởi chạy.

2. **`apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/`** — Đọc `ScopedDatabaseSession.cs`, `PostgresUnitOfWork.cs`, `InProcessIntegrationEventBus.cs` để nắm cơ chế transaction theo DI scope và event bus.

3. **`tests/api/ArchitectureFitnessTests.cs`** — Xem các luật kiến trúc đang được bảo vệ tự động.

4. **Đọc trọn 1 module nhỏ (`Notifications` hoặc `Pumi`)** theo chiều: `Endpoints -> UseCases -> Entities -> Infrastructure`.

5. **Đọc cặp module lõi `Ledger` & `Planning`** — Xem cách Facade, Integration Events và các Background Worker tương tác thực tế.

6. **[XePay trên nhánh prototype](https://github.com/KimHuu2486/Pumo/tree/0218245/apps/xepay)** — Xem cách mô phỏng ngân hàng và cơ chế ký HMAC webhook.

## 8. Cấu hình Môi trường & Cách chạy Hệ thống

Chạy `pnpm install --frozen-lockfile` rồi `pnpm dev` tại thư mục gốc. Mở [web sandbox](http://127.0.0.1:5173/Pumo/) hoặc [Scalar](http://127.0.0.1:3001/scalar/v1). Các cổng và biến ghi đè được mô tả trong [README của scaffold](../../README.md).

Để gửi email OTP/thông báo thật qua **Brevo HTTPS API** (cổng 443), đặt `Notifications__Email__ApiKey` và `Notifications__Email__From` trong shell hoặc user-secrets của `apps/Pumo.Api.csproj`. Khi cấu hình `ConnectionStrings__Pumo` trỏ tới PostgreSQL cloud (hỗ trợ cả URI `postgresql://...`), AppHost bỏ qua container PostgreSQL cục bộ. Xem chi tiết trong [hướng dẫn cấu hình Brevo và DB Cloud](../../README.md#cấu-hình-email-brevo-https-và-cơ-sở-dữ-liệu-cloud).

### Lệnh Build & Kiểm thử

```bash
# Build cả Backend (.NET) và Frontend (Vite)
pnpm build

# Chạy bộ test kiến trúc & nghiệp vụ Backend (.NET)
dotnet test Pumo.slnx

# Chạy bộ test Frontend (Vitest)
pnpm test
```

## 9. Các thành phần còn thiếu cho Production (Sẽ gắn thêm sau)

Các phương án sau thuộc lộ trình phát triển sau khi nhóm hoàn thiện và kiểm thử nghiệp vụ trên scaffold.

- **Tích hợp dịch vụ ngoài thật (Mở rộng sau khi hoàn thiện use case):**

  - **Mở rộng AI & lưu trữ ảnh hóa đơn cho `Pumi`:** Adapter `GeminiRecognizer` cho văn bản + ảnh hóa đơn đã được gắn sẵn (`Pumi:GeminiKey` / `Pumi:GeminiModel`). Ở giai đoạn Production có thể bổ sung thêm phân loại ví mục đích tự động, lưu ảnh gốc lên Object Storage (S3/R2) nếu nghiệp vụ cần đối chiếu chứng từ dài hạn và fallback sang model dự phòng.

  - **Cổng Open Banking / Aggregator thật:** Adapter `SePayOAuthClient` + `AesGcmTokenProtector` + bảng `ledger.bank_connections` và luồng popup OAuth 2.0 (`/api/v1/sepay/*`, webhook riêng theo `userId`) đã được tích hợp sẵn song song với `XePayGateway`. Giai đoạn Production chỉ cần cấp `SePay:ClientId`/`SePay:ClientSecret` và mở rộng thêm nhà cung cấp Open Banking theo Thông tư 64 nếu cần.

  - **Realtime Push & Mobile Push Notification:** Bổ sung SignalR / SSE để thay thế cơ chế Polling 15 giây trên Web, và tích hợp FCM (Android) / APNs (iOS) vào shell Capacitor cho thông báo đẩy khi đóng app.

  - **Email vận hành:** Đã chuẩn hóa sang **Brevo HTTPS Transactional Email API** (`BrevoEmailSender`, cổng 443) thay cho SMTP cũ để chạy ổn định trên mọi hạ tầng cloud (Render/Cloudflare/VPS). Ở Production chỉ cần xác thực domain gửi riêng (ví dụ `no-reply@pumo.vn`) và dùng API key tách biệt với Staging.

- **Bảo mật & Chống tải (Hardening):**

  - **Distributed Rate Limiting:** ASP.NET Core Rate Limiter trong bộ nhớ đã được gắn sẵn cho xác thực/đổi mật khẩu (`"auth"`) và các route AI của Pumi (`"pumi-ai"`); khi triển khai nhiều instance ở Production có thể nối thêm Redis làm kho chia sẻ và mở rộng cho webhook.

  - **Refresh Token Rotation:** Khung đăng nhập Google OAuth ID Token (`Google.Apis.Auth` + `GoogleLoginButton.tsx`) đã có sẵn; giai đoạn Production nên bổ sung thêm cơ chế xoay vòng Refresh Token kết hợp Access Token ngắn hạn.

- **Giám sát & Vận hành (Observability):**

  - Tích hợp **OpenTelemetry** (Traces, Metrics, Structured Logs) và **Serilog** để theo dõi lỗi xuyên suốt từ `apps/web` → `Pumo.Api` → `PostgreSQL` / AI / Bank API.

## 10. Lộ trình tiến hóa kiến trúc khi Scale hệ thống

Nhờ kiến trúc Modular Monolith và ranh giới `.Contracts` đã được khóa chặt từ đầu, Pumo có thể nâng cấp dần mà không cần đập đi xây lại:

1. **Nâng cấp hệ thống Job Scheduler (Hangfire / Quartz.NET):**

   - Trong prototype, các tác vụ định kỳ chạy qua các `BackgroundService` dựng sẵn trong từng module (`RecurringWorker`, `BudgetPlanWorker`, `ArchiveExpiryWorker`, `EmailDeliveryWorker`, `UnclassifiedDigestWorker`). Khi cần scale nhiều instance, quản lý cron phức tạp hoặc cần giao diện dashboard theo dõi/retry job trực quan, có thể nâng cấp lên Hangfire hoặc Quartz.NET.

2. **Tách dần Module nặng sang Microservice + Transactional Outbox:**

   - Khi lượng người dùng tăng mạnh hoặc cần scale riêng các tác vụ nặng (như `Pumi` xử lý AI/OCR hoặc `Notifications` gửi hàng loạt email/push), có thể nhấc nguyên thư mục `apps/modules/<Module>` ra thành service độc lập.

   - Lúc đó, thay `InProcessIntegrationEventBus` bằng **Transactional Outbox Pattern + Message Broker (RabbitMQ / Kafka)**, và thay các lời gọi Facade nội bộ sang **gRPC / HTTP Client**. Phần lớn luật nghiệp vụ trong `*.Domain` vẫn giữ nguyên, nhưng các luồng ghi xuyên module đang dựa vào một PostgreSQL transaction dùng chung (như `Recurring` ghi giao dịch sang `Ledger` rồi xác nhận kỳ) sẽ cần thiết kế lại cách phối hợp (ví dụ Saga / bù trừ) và xử lý lỗi một phần.

3. **Tối ưu đọc dữ liệu (Caching & Read Replicas):**

   - Gắn **Redis** cache cho các truy vấn đọc nhiều ít đổi (hồ sơ user, danh sách ví, báo cáo tổng hợp theo tháng) và tách riêng Read/Write nếu dữ liệu giao dịch trong `Ledger` phình lớn.
