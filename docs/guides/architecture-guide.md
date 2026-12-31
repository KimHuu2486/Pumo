# Pumo — Kiến trúc & Hướng dẫn Vận hành Hệ thống

> Xem [README gốc](../../README.md) để thiết lập môi trường chạy cục bộ, biến môi trường và các lệnh kiểm tra chất lượng.

**Pumo** là ứng dụng quản lý tài chính cá nhân đa nền tảng (Web / PWA, dùng được trên trình duyệt Android và iOS), hỗ trợ quản lý ví nguồn & ví mục đích, sổ giao dịch thu/chi/chuyển khoản, lập ngân sách theo kỳ, mục tiêu tiết kiệm, lịch thu/chi định kỳ, thông báo, quản trị kiểm duyệt (Moderation), trợ lý nhập liệu thông minh (**Pumi**), Bot **Telegram / Zalo**, và liên kết ngân hàng thật đa người dùng qua **SePay Open Banking (OAuth 2.0 + Webhook)**. Bộ mô phỏng `Pumo.XePay` trước đây đã được lưu trữ trên nhánh prototype (`0218245`), không còn là project riêng trên `main`.

## 1. Bức tranh toàn cảnh & Điều phối hệ thống (`apphost.cs` & `apps/Startup/*`)

![Kiến trúc tổng thể hệ thống Pumo](../assets/pumo-architecture.png)

Aspire chạy web, API và PostgreSQL 18 (hoặc bỏ qua container PostgreSQL cục bộ khi có `ConnectionStrings__Pumo` trỏ tới Cloud DB như Supabase). Web mặc định chạy sandbox trong trình duyệt; khi bật `VITE_PUMO_API_MODE=true`, Vite chuyển tiếp request `/api` đến API. Khi khởi động (`apps/Program.cs` + `apps/Startup/DatabaseStartupExtensions.cs`), `EnsurePumoAdvisoryLockSafety` kiểm tra fail-fast yêu cầu phải có kết nối trực tiếp không qua pool (`ConnectionStrings:PumoDirect`) khi `ConnectionStrings:Pumo` trỏ vào transaction pooler cổng `6543` hoặc `pgbouncer=true` (áp dụng cho cả `Database:MigrateOnStartup=true` lẫn các `LeaderPeriodicWorker` ngoài Development). Nếu bật `Database:MigrateOnStartup=true`, `ApplyPumoMigrationsAsync` áp dụng EF Core migration cho cả 6 schema trên cùng một kết nối trực tiếp `PumoDirect` dưới khóa phiên `PostgresWorkerLeaderLock` (`AdvisoryLockNamespaces.StartupMigration`), sau đó `EnsureBootstrapModeratorAsync` khởi tạo idempotent tài khoản `Mod` nếu cấu hình `Mod:BootstrapEmail` và `Mod:BootstrapPassword`.

```mermaid
graph LR
    Web["React / Vite :5173"] -->|API mode| API["Pumo.Api :3001"]
    API --> DB[("PostgreSQL 18 / Supabase")]
    API -. "HTTPS 443" .-> Brevo["Brevo Email API"]
    API -. "OAuth 2.0 + Webhook" .-> SePay["SePay Open Banking"]
    API -. "HTTPS JSON" .-> Gemini["Gemini API"]
    API -. "ID Token" .-> Google["Google OIDC"]
    API -. "PKCE OAuth" .-> ZaloOAuth["Zalo OAuth 2.0 (+ optional VN Graph Relay)"]
    Telegram -. "Webhook" .-> API
    API -. "Login + Bot API / Alerts" .-> Telegram["Telegram API"]
    ZaloBot -. "Webhook" .-> API
    API -. "Bot API / Opt-in Alerts" .-> ZaloBot["Zalo Bot Platform"]
```

## 2. Kiến trúc backend và trách nhiệm của sáu module

Trên nhánh `main`, cả 6 module nghiệp vụ cùng 5 background worker (`ArchiveExpiryWorker`, `BudgetPlanWorker`, `RecurringWorker`, `EmailDeliveryWorker`, `UnclassifiedDigestWorker`) đều hoạt động đầy đủ. Các worker quét định kỳ theo chủ sở hữu kế thừa `LeaderPeriodicWorker` kết hợp `PostgresWorkerLeaderLock` để chỉ một replica giữ quyền quét tại mỗi thời điểm và cô lập lỗi theo từng người dùng (`ExecutePerOwnerAsync`).

Thay vì gom chung toàn bộ code vào các thư mục kỹ thuật (`Controllers/`, `Services/`, `Models/`) hay tách sớm thành nhiều Microservices phức tạp, `Pumo.Api` áp dụng kiến trúc **Modular Monolith**: triển khai đơn giản như một ứng dụng duy nhất (`apps/Program.cs`), nhưng bên trong chia thành **6 Bounded Context (Module nghiệp vụ độc lập)** nằm tại `apps/modules/`:

| Module              | Trách nhiệm cốt lõi                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**      | Tài khoản, đăng ký + OTP qua Brevo HTTPS (`BrevoOtpEmailSender` nối sang `IEmailSender`), đăng nhập mật khẩu / Google OAuth ID Token / **Zalo OAuth 2.0 v4 (+ PKCE, tùy chọn VN Graph Relay)** / **Telegram Login** (`ZaloSubject`, `TelegramSubject`), JWT, quản lý ảnh đại diện hồ sơ nhị phân (`AccountAvatar` trong `identity.account_avatars`, kiểm tra header và kích thước khung `<= 1024×1024` px, `<= 128 KiB` JPEG/PNG/WebP qua `AvatarImageInspector`), quản lý & thu hồi thiết bị đang đăng nhập (`DeviceLabel`), theo dõi thiết bị đã biết (`KnownDevices`), và cổng kiểm duyệt (Mod khóa/mở khóa).                                                      |
| **`Ledger`**        | **Sổ cái tài chính (Module lõi).** Các dịch vụ chuyên biệt (`WalletService`, `LedgerService`, `LedgerTransfers`, `BankSynchronization`, `SePayConnectionService`, `SePayOAuthStateService`, `SePayWebhookParser`; endpoints tách thành `LedgerEndpoints`, `SePayEndpoints`, `XePayEndpoints`), hỗ trợ đối soát lại mốc số dư `ConfirmedBalanceVnd`, tự phục hồi webhook `POST /api/v1/sepay/heal`, đổi khóa webhook `POST /api/v1/sepay/webhook-secret/rotate`, gỡ liên kết ví SePay kể cả khi `AwaitingReconciliation`, `ArchiveExpiryWorker` (mỗi 1 giờ) và báo cáo dòng tiền.                                                                                      |
| **`Planning`**      | Kế hoạch ngân sách theo kỳ và phân bổ ví mục đích (`PlanningService`, `GoalService`, `BudgetPlanProcessor`, `PlanningWorkflow`, `PlanningQueryFacade`, `PlanningEventHandlers`), `BudgetPlanWorker` (mỗi 10 phút), cân bằng lại ưu tiên chống tràn số bằng `Int128` (`RebalanceOnSourceArchive`), và mục tiêu tiết kiệm có cập nhật metadata an toàn (`Goal.UpdateDetails`).                                                                                                                                                                                                                                                                                          |
| **`Recurring`**     | Lịch thu/chi định kỳ (`RecurringService` quét bù tối đa `MaxCatchUpDays = 14` ngày + nhìn trước 7 ngày, lô tối đa `500` kỳ chờ), `OccurrenceWorkflow` xử lý kỳ phát sinh (xác nhận + ghi sổ, bỏ qua kỳ, hoặc gắn với mục tiêu) và `RecurringWorker` (mỗi 10 phút).                                                                                                                                                                                                                                                                                                                                                                                                    |
| **`Notifications`** | Trung tâm thông báo trong app (chống trùng lặp bằng `DeduplicationKey`, hỗ trợ phát đơn lẻ `PublishAsync` và theo lô `PublishBatchAsync`), cài đặt nhận email theo loại, hàng đợi gửi email (`EmailDeliveryWorker` mỗi 10 giây, tối đa 20 email/lượt) và gộp nhắc giao dịch chưa phân loại (`UnclassifiedDigestWorker` mỗi 15 phút, mở cửa sổ từ 09:00 UTC+7).                                                                                                                                                                                                                                                                                                        |
| **`Pumi`**          | Trợ lý tài chính AI (`DraftService`, `DraftWorkflow`, `PumiAssistantService`, `PumiAgentLoop`, `PumiToolbox` 16 công cụ, `PumiFactSheet`, `GeminiRecognizer` / `LocalHeuristicTextRecognizer`): bóc tách giao dịch từ **văn bản** và **ảnh hóa đơn (Gemini OCR)** thành bản nháp (`Draft`), trả lời truy vấn tài chính (bảng `pumi.interactions` có `ConversationId`, hạn mức 15 lượt/ngày). Tích hợp **Telegram Bot** (1-1 inline drafts, `/sodu`, `/ngansach`, cảnh báo chủ động, chia bill nhóm `/chia`, `/congno`) và **Zalo Bot Platform** (`/ketnoi`, `/sodu`, `/ngansach`, cảnh báo opt-in) qua `BotDelivery` lease 3 phút và `BotQuickCommands` (0 quota AI). |

### Cấu trúc 5 tầng chuẩn trong MỖI Module

Cả 6 module đều tuân thủ cùng một khuôn mẫu gồm 5 project `.csproj` (Clean Architecture thu nhỏ bên trong từng module):

```text
<Module>/
├── <Module>.Domain          # Thực thể (Entities) & luật nghiệp vụ cốt lõi. Không phụ thuộc framework nào.
├── <Module>.Contracts       # "Mặt tiền" công khai: DTOs, Facade Interfaces, Integration Events cho module khác dùng.
├── <Module>.Application     # Application Services (*Service, *Workflow, *UseCases), Validators (FluentValidation), Event Handlers.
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
   - **Idempotency & Resilience bắt buộc:** Mọi luồng ghi, webhook và đồng bộ phải an toàn khi retry (`RequestId` cho giao dịch thủ công, `ProviderEventId` cho biến động ngân hàng, `DeduplicationKey` cho thông báo). Bộ Polly `StandardResilienceHandler` của `LedgerModule` **chỉ tự retry phương thức đọc idempotent `GET`** (không tự retry `POST`), và `SePayConnectionService` tuần tự hóa làm mới OAuth token qua `RefreshLocks` 256 dải kết hợp khóa `AdvisoryLockNamespaces.BankConnection`.
   - **Toàn vẹn sổ cái & đối soát biến động delta:** Không xóa cứng lịch sử tài chính có tham chiếu; không cho chỉnh tay số dư ví ngân hàng sau khi đã liên kết. Do các ngân hàng trên API SePay không cung cấp số dư tài khoản thực qua trường `accumulated`, Pumo bỏ qua `accumulated`: khi liên kết tài khoản SePay, người dùng nhập số dư khởi tạo một lần lúc liên kết (hoặc xác nhận số dư hiện có khi nâng cấp ví thủ công), sau đó hệ thống cộng/trừ theo các biến động mới phát sinh sau mốc `LinkedAt`. Khi biến động chi vượt số dư ước tính, ngắt kết nối OAuth, khôi phục ví lưu trữ lỗi đồng bộ hoặc trang đồng bộ bị cắt `> 500` biến động/lượt, ví bật `AwaitingReconciliation`; chủ sổ có thể xác nhận lại số dư thực tế qua `ConfirmedBalanceVnd` hoặc gỡ liên kết an toàn. Cổng giả lập `XePay` dùng cho kiểm thử đối chiếu snapshot số dư xác nhận.

5. **Bảo mật & Cổng kiểm chứng bắt buộc:**
   - Không đưa secrets/API keys/credentials vào frontend, log ứng dụng hoặc Git; OAuth token bên thứ ba lưu trong DB bắt buộc mã hóa `AES-256-GCM` qua `ITokenProtector`.
   - Mọi PR lên `main` bắt buộc đạt cổng kiểm tra tự động theo phạm vi thay đổi: `pnpm docs:check` (`check-documentation.mjs`, `check-documentation.py`, `report.py check --links`), `pnpm format:check`, cùng các cổng ứng dụng tương ứng (`pnpm lint`, `pnpm typecheck`, Vitest `pnpm test`, `dotnet test` trên PostgreSQL 18 cấm skip test, Vite build cả hai chế độ kèm quét chống rò rỉ tài khoản mẫu sandbox vào bundle API mode, Playwright E2E Sandbox `2 workers` — chạy nhanh `desktop-chromium` trên PR/push thường và ma trận đầy đủ `191` ca desktop + mobile trên `workflow_dispatch`/`deploy-prod.yml` — cùng `pnpm test:e2e:api`, và kiểm tra build `Dockerfile`).

## 3. Bản đồ API Endpoints

Xem [bảng hợp đồng HTTP](api-contract-guide.md) để tra phương thức, dữ liệu gửi và phản hồi của từng route. [Pumo Lab](lab.md) hỗ trợ thử một tập con bằng dữ liệu mẫu.

Toàn bộ API được xây dựng bằng **ASP.NET Core Minimal APIs**. Các route nghiệp vụ và cụm probe sức khỏe (`/health`, `/health/live`, `/health/ready` dùng `DatabaseReadinessProbe` single-flight `SELECT 1`, cache trạng thái khỏe 2 giây, không cache trạng thái lỗi và trả kèm `commit` từ `PUMO_BUILD_COMMIT` khi đóng gói container) được lắp ráp tại Composition Root (`apps/Program.cs` phối hợp cùng `apps/Startup/*`), còn dịch vụ mô phỏng ngân hàng chạy trên host `Pumo.XePay` riêng khi thử nghiệm Development:

| Host                       | Module / Nhóm      | Base Route                      | Chức năng chính                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Pumo.Api`** (`:3001`)   | **Health Probes**  | `/health*`                      | Kiểm tra sống còn (`/health`, `/health/live`) và sẵn sàng kết nối PostgreSQL (`/health/ready`, kèm `commit` ở bản đóng gói container).                                                                                                                                          |
| **`Pumo.Api`** (`:3001`)   | **Identity**       | `/api/v1/identity/*`            | Đăng ký + OTP qua Brevo HTTPS, đăng nhập mật khẩu & Google (`/google/config`, `/google`), quản lý & thu hồi thiết bị đang đăng nhập (`/sessions`), đăng xuất, đổi mật khẩu, cập nhật hồ sơ và tải lên/đọc/gỡ ảnh đại diện (`/profile/avatar`).                                  |
| **`Pumo.Api`** (`:3001`)   | **Moderation**     | `/api/v1/mod/*`                 | Tài khoản, khóa/mở khóa, lịch sử kiểm duyệt, nhật ký hoạt động và xử lý cảnh báo.                                                                                                                                                                                               |
| **`Pumo.Api`** (`:3001`)   | **Ledger**         | `/api/v1/ledger/*`              | Quản lý ví nguồn (tạo, đối soát lại số dư, lưu trữ, khôi phục, hủy liên kết), ví mục đích, giao dịch, chuyển khoản nội bộ, báo cáo.                                                                                                                                             |
| **`Pumo.Api`** (`:3001`)   | **Ledger (XePay)** | `/api/v1/xepay/*`               | Liên kết tài khoản ngân hàng XePay, đồng bộ giao dịch thủ công, nhận webhook (`/webhook`). _(Xem điều kiện bật bên dưới)_                                                                                                                                                       |
| **`Pumo.Api`** (`:3001`)   | **Ledger (SePay)** | `/api/v1/sepay/*`               | Kết nối SePay OAuth 2.0 theo từng user (`/status`, `/heal`, `/oauth/start`, `/oauth/complete`, `/connection`), danh sách/liên kết/đồng bộ tài khoản ngân hàng thật và webhook riêng `/webhook/{userId}`.                                                                        |
| **`Pumo.Api`** (`:3001`)   | **Planning**       | `/api/v1/planning/*`            | Kế hoạch ngân sách, xử lý kỳ ngân sách, phân bổ tiền, mục tiêu tiết kiệm & chi tiêu từ mục tiêu.                                                                                                                                                                                |
| **`Pumo.Api`** (`:3001`)   | **Recurring**      | `/api/v1/recurring/*`           | Tạo/sửa lịch định kỳ, sinh kỳ phát sinh, bỏ qua hoặc xác nhận + ghi sổ giao dịch.                                                                                                                                                                                               |
| **`Pumo.Api`** (`:3001`)   | **Notifications**  | `/api/v1/notifications/*`       | Đọc thông báo, đánh dấu đã đọc, bật/tắt nhận email theo loại, xem trạng thái gửi email.                                                                                                                                                                                         |
| **`Pumo.Api`** (`:3001`)   | **Pumi**           | `/api/v1/pumi/*`                | Tạo nháp từ văn bản (`POST /drafts/text`) và ảnh hóa đơn (`POST /drafts/receipt`), truy vấn & so sánh tài chính (`POST /assistant/query`, `POST /assistant/compare`), xem hạn mức ngày, xác nhận nháp (`PUT /drafts/{id}/confirmation`), hủy nháp (`POST /drafts/{id}/cancel`). |
| **`Pumo.XePay`** (`:3002`) | **XePay Host**     | `/gateway/*`, `/institutions/*` | Mở tài khoản ngân hàng giả lập, nạp/rút/chuyển tiền giả lập, xem lịch sử và bắn lại webhook.                                                                                                                                                                                    |

> **Điều kiện bật route XePay trên `Pumo.Api`:** Endpoint nhận webhook (`POST /api/v1/xepay/webhook`) chỉ được đăng ký khi chạy ở môi trường `Development` và có đủ `ConnectionStrings__Pumo` + `XePay__WebhookKey`. Các route quản lý tài khoản, liên kết và đồng bộ (`/api/v1/xepay/accounts`, `/links`, `/links/{walletId}/sync`) còn yêu cầu thêm `Identity__SigningKey`. AppHost mặc định để trống khóa XePay nếu chưa tích hợp bộ giả lập.

## 4. Giao tiếp và transaction xuyên module

Đây là phần cốt lõi giúp 6 module tách biệt hoàn toàn về code và dùng **6 schema riêng trong cùng database `pumo`** vẫn phối hợp nhịp nhàng như một hệ thống thống nhất. Toàn bộ hạ tầng dùng chung này nằm trong `apps/building-blocks/`.

### 4.1. Giao tiếp ĐỒNG BỘ giữa các Module (Direct Facade qua `.Contracts`)

![Giao tiếp xuyên module chỉ qua Contracts, cấm truy vấn chéo schema](../assets/pumo-module-contracts.png)

Khi Module A **cần dữ liệu ngay lập tức** hoặc **cần thực thi một hành động bắt buộc thành công ngay trong luồng hiện tại** ở Module B, nó gọi qua interface đặt trong `<ModuleB>.Contracts`:

- **Đọc dữ liệu (Query Facades):**

  - `ILedgerQueryFacade`: Cho phép `Planning` và `Pumi` lấy tổng số dư đã xác nhận (`GetConfirmedBalanceAsync`) hoặc tổng thu/chi theo từng ví mục đích trong kỳ (`GetPeriodSnapshotAsync`) để tính ngân sách còn lại và trả lời truy vấn tài chính.

  - `IPlanningQueryFacade` (`PlanningQueryFacade`): Kiểm tra mục tiêu tiết kiệm có đang hoạt động không (`IsGoalActiveAsync`), đọc danh sách mục tiêu (`ListGoalsAsync`) và tổng quan ngân sách kỳ mở (`GetBudgetOverviewAsync`).

  - `IRecurringQueryFacade`: Kiểm tra một giao dịch có đang gắn với kỳ định kỳ nào không (`HasLinkedOccurrenceAsync`).

  - `IIdentityDirectory`: Cho phép `Notifications` tra cứu email của user (`FindEmailAsync`) để gửi mail mà không cần truy vấn vào schema của `Identity`.

- **Ghi dữ liệu (Command Facades):**

  - `ILedgerCommandFacade` (triển khai bởi `LedgerService`): Cho phép `Recurring`, `Planning` và `Pumi` thực thi nguyên tử trong transaction hiện hành qua `RecordManualEntryInTransactionAsync`, `AssignGoalInTransactionAsync`, `AdjustManualGoalExpenseInTransactionAsync` và `ResumeUnreconciledBalancesFromAsync`.

  - `IPlanningCommandFacade`: Cho phép ghi nhận khoản chi trích từ mục tiêu tiết kiệm (`ApplyGoalExpenseInTransactionAsync`).

  - `INotificationPublisher` (`NotificationService`): Cung cấp `PublishAsync`, `PublishBatchAsync` (xử lý trọn gói nhiều thông báo của cùng một `userId` trong một lần giữ khóa `AdvisoryLockNamespaces.Notification`), `ResolveAsync` và `ResolveManyAsync` (đóng hàng loạt thông báo theo danh sách `targetIds` trong một transaction và một lần giữ khóa) để tạo mới hoặc đóng thông báo ngay trong transaction hiện tại.

### 4.2. Giao tiếp qua Sự kiện trong cùng tiến trình (`InProcessIntegrationEventBus`)

![Lan truyền sự kiện pre-commit và gom trùng FinancialStateChangedEvent](../assets/pumo-event-cascade.png)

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

![6 DbContext hội tụ vào một Transaction PostgreSQL nguyên tử](../assets/pumo-atomic-commit.png)

> Chi tiết 4 lớp chống race/trùng, thứ tự chống deadlock (`#12 → #0`, `#11 → #24`), so sánh `#0 Owner` vs `xmin`/`RowVersion` và cơ chế `PumoDirect` xem tại [Concurrency, Chống trùng & Đồng bộ/Bất đồng bộ](concurrency-and-execution.md).

**Bài toán đặt ra:** 6 module có **6 `DbContext` riêng biệt** và **6 schema riêng** trong cùng database `pumo` (mỗi module tự quản lý bảng `__EFMigrationsHistory` của mình). Làm sao để khi `Recurring` ghi 1 giao dịch sang `Ledger`, rồi `Ledger` phát event để `Planning` nhận và gọi tiếp sang `Notifications` qua `INotificationPublisher`, **tất cả cùng thành công hoặc cùng Rollback nếu có lỗi ở bước cuối?**

Pumo giải quyết bằng bộ 3 trong `Pumo.BuildingBlocks.Infrastructure`:

1. **`ScopedDatabaseSession` (Chia sẻ kết nối theo nhu cầu, nhả về pool ngay sau transaction):** Trong mỗi DI scope (ví dụ một HTTP request hoặc một lượt chạy của Background Worker), toàn bộ các `DbContext` (đều kế thừa `ModuleDbContext`) dùng chung `DbConnection` do `ScopedDatabaseSession` quản lý. Kết nối chỉ được mở khi cần và được trả về connection pool ngay khi transaction kết thúc (`Commit` hoặc `Rollback`, kèm `ChangeTracker.Clear()` khi rollback) để các bước gọi HTTP ra ngoài sau transaction (như gửi OTP qua Brevo) không giữ chiếm kết nối PostgreSQL.

2. **Tự động tham gia Transaction (`Track` & `UseTransaction`):** Ngay khi một `ModuleDbContext` được khởi tạo trong scope, nó tự đăng ký với `ScopedDatabaseSession`. Các `DbContext` tạo **trước `BEGIN`** sẽ được gắn transaction khi `PostgresUnitOfWork` mở transaction; các `DbContext` tạo **sau `BEGIN`** cũng được gắn ngay vào transaction hiện hành tại thời điểm đăng ký.

3. **Tuần tự hóa truy cập đồng thời (Advisory Lock phân tách không gian khóa):** Trước khi thay đổi số dư, ngân sách hoặc tài nguyên dùng chung, dịch vụ ứng dụng gọi `AcquireOwnerLockAsync(userId)` hoặc `AcquireKeyLockAsync(namespaceId, key)`. `AdvisoryLockNamespaces` tách biệt **9** không gian khóa (`Owner = 0`, `Email = 11`, `IdentityLookup = 12`, `ProviderAccount = 13`, `BankConnection = 14`, `Notification = 23`, `ModAlert = 24`, `WorkerLeader = 91`, `StartupMigration = 97`) để thực thi `SELECT pg_advisory_xact_lock(hashtextextended(@key, @ns))`, đồng thời `ScopedDatabaseSession.AcquireAdvisoryLockAsync` tự khử trùng lặp (`_heldAdvisoryLocks`) các lời gọi lấy cùng khóa `(namespaceId, key)` trong cùng một transaction.

4. **Commit nguyên tử (Pre-commit Event Dispatch):**

```mermaid
sequenceDiagram
    participant EP as LedgerEndpoints
    participant UC as LedgerService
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

### 4.4. Giao tiếp giữa `Pumo.Api` và `Pumo.XePay` (Signed Webhook — Lịch sử Dev Simulator)

> Project giả lập `Pumo.XePay` (`apps/xepay`) đã được lưu trữ trên nhánh prototype (`0218245`) và không còn nằm trên `main`. Tuy nhiên `Pumo.Api` vẫn giữ các endpoint `/api/v1/xepay/*` (`XePayEndpoints.cs`, chỉ bật ở `Development`) để phục vụ kiểm thử đối soát webhook HMAC. Ngân hàng thật đa người dùng đi qua **SePay OAuth 2.0** (`/api/v1/sepay/*`).

Khi có biến động số dư phát sinh trên ngân hàng giả lập `Pumo.XePay` (`POST /institutions/operations`):

1. `SimulatedBank` lưu giao dịch vào DB `xepay` (bảng `movements` với `sent_at = NULL`) để làm hàng đợi giao hàng (tư duy Outbox).

2. `WebhookDispatcher` (`BackgroundService`) lấy các biến động đến lượt gửi để xử lý liên tục (khi chưa có biến động đến lượt, nó chờ **1 giây** rồi kiểm tra lại). Với mỗi biến động, dispatcher serialize thành JSON, rồi dùng khóa **`XePay:WebhookKey`** (được cấp giống nhau cho cả 2 service) để ký **HMAC-SHA256** gắn vào header `X-XePay-Signature`.

3. `WebhookDispatcher` gửi `POST http://127.0.0.1:3001/api/v1/xepay/webhook`.

4. Endpoint `ReceiveWebhookAsync` trong `XePayEndpoints.cs` xác thực chữ ký HMAC bằng so sánh thời gian hằng (sai chữ ký trả về `401`), gọi `BankSynchronization.ApplyXePayWebhookJsonAsync(...)` (ủy quyền xuống `ApplyMovementAsync(...)`) để xử lý biến động (ghi giao dịch vào `Ledger` ở trạng thái chưa phân loại và phát sự kiện cập nhật số dư + thông báo), rồi trả về **`HTTP 204 No Content`**. Lưu ý: `204` xác nhận request đã được xử lý thành công, **kể cả khi `Ledger` bỏ qua biến động** vì chưa có ví liên kết, biến động đã nhập trước đó, hoặc xảy ra trước hay đúng mốc liên kết.

5. `WebhookDispatcher` kiểm tra HTTP Status Code trả về: nếu là `2xx` (`204`), `SimulatedBank` cập nhật `sent_at = now()` để chốt đơn; nếu lỗi mạng hoặc nhận `4xx`/`5xx`, nó hẹn `next_attempt_at = now() + 5s` để tự động retry cho tới khi thành công.

### 4.5. Giao tiếp giữa Pumo và AI (Module `Pumi` — Heuristic, Gemini OCR & Truy vấn Tài chính)

Khi người dùng gửi câu hỏi/mô tả giao dịch (`POST /api/v1/pumi/drafts/text`, `POST /api/v1/pumi/assistant/query`), so sánh hai kỳ (`POST /api/v1/pumi/assistant/compare`), hoặc ảnh hóa đơn PNG/JPEG ≤ 5 MB (`POST /api/v1/pumi/drafts/receipt`) vào trợ lý `Pumi`:

1. `PumiEndpoints` áp dụng rate limit `"pumi-ai"` (`12 lượt/phút/người dùng` trên Production), kiểm tra kích thước/magic bytes của ảnh (trả `400`/`413` nếu không hợp lệ), kiểm tra cấu hình `IReceiptRecognizer` (trả `503` nếu chưa bật Gemini), và bọc filter dịch lỗi mạng/HTTP/timeout từ Gemini thành `502 Bad Gateway`. Sau đó request đi qua `DraftWorkflow` hoặc `PumiAssistantService` để kiểm tra hạn mức ngày chung (`15 lượt/ngày` mỗi user trên tổng `drafts` và `interactions`) cùng chống gửi trùng theo `RequestId` **trước khi** mở transaction ghi DB.

2. Tầng Application gọi qua các cổng trừu tượng **`IPumiTextRecognizer`**, **`IReceiptRecognizer`** và **`IPumiAssistantAi`** (Strategy/Adapter Pattern):

   - **Khi chưa đặt `Pumi:GeminiKey`:** `PumiModule` đăng ký **`LocalHeuristicTextRecognizer`** cho `IPumiTextRecognizer`, còn `IPumiAssistantAi` để trống (`null`) để `PumiAssistantService` chạy bộ định tuyến/phân tích heuristic xác định cục bộ trong `Pumo.Api`; endpoint `/drafts/receipt` trả `503` (trong chế độ sandbox FE dùng ảnh hóa đơn mẫu cục bộ).

   - **Khi cấu hình đủ `Pumi:GeminiKey` + `Pumi:GeminiModel`:** `PumiModule` đăng ký **`GeminiRecognizer`** cho cả 3 cổng (`IPumiTextRecognizer`, `IReceiptRecognizer`, `IPumiAssistantAi`), gọi Gemini API với `responseMimeType = "application/json"` và `responseSchema` tường minh; riêng số liệu số dư, thu/chi, so sánh kỳ và trần gợi ý ngân sách luôn do Backend tính xác định từ `ILedgerQueryFacade` và `IPlanningQueryFacade`.

3. Kết quả nhận diện giao dịch được lưu thành bản nháp (`Draft`) trong schema `pumi` (chỉ nháp từ ảnh hóa đơn có hạn xác nhận 24 giờ qua `ExpiresAt`; nháp văn bản không hết hạn và ảnh gốc không lưu lâu dài trên server), còn các lượt hỏi đáp/so sánh/gợi ý được ghi nhận vào bảng `pumi.interactions` để tính chung hạn mức ngày và chống gửi lặp theo `RequestId`.

4. Khi người dùng bấm xác nhận (`PUT /api/v1/pumi/drafts/{id}/confirmation`), `DraftWorkflow` mở `PostgresUnitOfWork` và gọi đồng bộ sang `ILedgerCommandFacade` (ghi giao dịch thật vào `Ledger`) + `IPlanningCommandFacade` (nếu gắn mục tiêu tiết kiệm), rồi đánh dấu bản nháp đã hoàn tất trong cùng 1 Transaction. Nếu không dùng nữa, user hủy nháp qua `POST /api/v1/pumi/drafts/{id}/cancel`.

### 4.6. Cơ chế Thông báo & Gửi Email ngầm (Module `Notifications` — Outbox + Worker)

![Ranh giới COMMIT và ba mức cam kết phân phối](../assets/pumo-sync-async.png)

Module `Notifications` sở hữu schema `notifications` riêng với 3 bảng (`notifications`, `notification_preferences`, `email_deliveries`), hỗ trợ 13 loại cảnh báo (`upcoming`, `due`, `overdue`, `budget-near`, `budget-exceeded`, `allocation-shortfall`, `funds-shortfall`, `sync-error`, `unclassified`, `password-changed`, `new-device`, `forecast-overspend`, `runway-low`). Hai loại dự báo chỉ được tạo khi bật `Pumi__ForecastNotices`.

**Email qua Brevo HTTPS & OTP.** `BrevoEmailSender` gọi trực tiếp `POST https://api.brevo.com/v3/smtp/email` qua cổng HTTPS 443 (tránh bị cloud host chặn cổng SMTP) khi có `Notifications__Email__ApiKey` và `Notifications__Email__From`. Adapter này phục vụ cả hàng đợi thông báo nền (`EmailDeliveryWorker`) lẫn luồng gửi mã OTP của `Identity` qua `BrevoOtpEmailSender` (`apps/Startup/BrevoOtpEmailSender.cs`, timeout 10 giây chạy ngoài DB transaction; nếu gửi thất bại thì `VerificationService` xóa bản ghi thử thách OTP vừa tạo và trả `503`).

**Luồng xử lý thông báo và worker chạy ngầm:**

1. **Phát & chống trùng lặp (Trong cùng Transaction):** Các module khác (`Planning`, `Ledger`, `Recurring`, `Identity`) gọi `INotificationPublisher.PublishAsync(...)` hoặc `PublishBatchAsync(...)`. Hệ thống dùng unique index `(UserId, DeduplicationKey)` để tránh spam cùng một cảnh báo. Nếu user đã bật nhận email cho loại thông báo đó, một bản ghi `pending` được ghi thẳng vào bảng `email_deliveries` (mô hình **Outbox**).

2. **Tự đóng thông báo:** Khi nguyên nhân cảnh báo được giải quyết (ví dụ user đã phân loại hết giao dịch hoặc đối soát lại ví SePay), `ResolveAsync(...)` tự động đặt `ConditionActive = false` và chuyển các email chưa gửi sang trạng thái `cancelled`.

3. **Gửi Email ngầm (`EmailDeliveryWorker`):** Một `BackgroundService` chạy định kỳ mỗi **10 giây** (tối đa 20 email/lượt). `EmailDeliveryProcessor` dùng `FOR UPDATE SKIP LOCKED` kèm cơ chế khóa tạm (**Lease 2 phút**) trong PostgreSQL để hạn chế việc hai worker cùng nhận một bản ghi trong thời hạn khóa, sau đó gửi mail qua `BrevoEmailSender`. Nếu gửi thất bại, hệ thống thực hiện **tối đa 8 lượt gửi tính cả lần đầu** theo cơ chế exponential backoff.

4. **Quét tổng hợp định kỳ (`UnclassifiedDigestWorker`):** Kế thừa `LeaderPeriodicWorker` với khóa `"worker:unclassified-digest"`, chạy mỗi **15 phút**, mở cửa sổ quét từ **09:00 UTC+7** và dùng khóa theo ngày để gộp thông báo nhắc các giao dịch chưa phân loại.

5. **Cập nhật lên Frontend:** Phía `apps/web` (`WorkspaceProvider.tsx`) vận hành **một chu kỳ HTTP Polling duy nhất mỗi 8 giây** (`pollLiveLedger` gọi song song `GET /api/v1/ledger/source-wallets`, `GET /api/v1/ledger/transactions?limit=10&offset=0` và `GET /api/v1/notifications`; chỉ lắp lại toàn bộ sổ khi đầu ví/giao dịch đổi, hoặc cập nhật thông báo tại chỗ), kết hợp làm mới tức thời khi người dùng quay lại tab trình duyệt (`focus` / `visibilitychange`) và tạm dừng khi tab ẩn.

## 5. Vòng đời một HTTP Request trong `Pumo.Api`

Mọi request đi vào `apps/Program.cs` đều đi qua một Middleware Pipeline cố định gồm 6 bước theo thứ tự sau:

1. **`UsePumoSecurityHeaders` (`SecurityHeadersExtensions` + `ProxyAndRateLimitExtensions`):** Chạy `UseForwardedHeaders` với `ForwardLimit = 1` (`Security:ForwardLimit`), dải mạng nội bộ/CGNAT mặc định gồm `100.64.0.0/10` (Azure Container Apps Envoy / Render / Docker), tùy chọn bật dải Cloudflare (`Security:TrustCloudflareProxies`) và `Security:KnownProxyNetworks` / `Security:ReplaceDefaultProxyNetworks`. Gắn OWASP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`), `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` cho `/api/*` và `/health*`, `Cache-Control: no-store` cho `/api/v1/identity/*` (trừ `GET`/`HEAD` `/api/v1/identity/profile/avatar` dùng `Cache-Control: private, max-age=0, must-revalidate` kèm `ETag`) và `/api/v1/mod/*`, cùng HSTS ngoài Development qua HTTPS. CSP của web nằm trong `apps/web/public/_headers` (staging) và `staticwebapp.config.json` (production): `connect-src` chỉ gồm chính trang web, API của đúng môi trường và Google Sign-In. Khi đổi địa chỉ API, sửa file tương ứng; workflow deploy dừng nếu CSP thiếu địa chỉ API đang dùng.

2. **`UsePumoExceptionHandling` (Global Exception Boundary):** Tự động chuẩn hóa ngoại lệ và các mã lỗi giao thức thành phản hồi HTTP `ProblemDetails`:
   - `BadHttpRequestException` hoặc phản hồi lỗi giao thức rỗng → **HTTP 400** (JSON/body không hợp lệ), **HTTP 405** (sai phương thức), **HTTP 413** (vượt kích thước cho phép) hoặc **HTTP 415** (sai `Content-Type`) theo chuẩn `ProblemDetails`.
   - `FluentValidation.ValidationException` → **HTTP 422** chuẩn RFC 9457 `ValidationProblemDetails` (thông báo lỗi tiếng Việt).
   - `DomainRuleException` (lỗi vi phạm quy tắc nghiệp vụ từ bất kỳ module nào) → **HTTP 422** `ProblemDetails`.
   - `OperationCanceledException` khi client chủ động đóng kết nối → **HTTP 499**; lỗi hệ thống không mong muốn khác → **HTTP 500** (`{ "error": "Internal server error" }`).

3. **`UseCors("PumoClients")` (`CorsExtensions`):** Cho phép Web dev (`localhost:5173`, `4173`), mạng LAN nội bộ ở Development và các tên miền `Cors:AllowedOrigins`, đồng thời expose header `X-Pumo-Device`.

4. **`UseAuthentication()` (kiểm tra JWT thuần CPU):** Xác thực chữ ký HMAC-SHA256, `ValidIssuer` / `ValidAudience = "Pumo"`, hạn dùng (`RequireExpirationTime = true`, `RequireSignedTokens = true`, `ClockSkew = TimeSpan.Zero`) và định dạng claim `sub`, `sid`, `role` trên CPU mà chưa truy vấn PostgreSQL.

   Trên `pumo.uk` và `mod.pumo.uk`, web gọi `api.pumo.uk`. Trên `staging.pumo.uk` và `mod.staging.pumo.uk`, web gọi `api-staging.pumo.uk`. Mỗi cổng dùng cookie riêng, có tiền tố `__Host-`, thuộc tính `Secure`, `HttpOnly`, `SameSite=Strict` và đường dẫn `/`. API kiểm tra cặp Host và Origin, cùng header `X-Pumo-Session` khớp phiên đã ký. Web chỉ lưu mã phiên và hạn dùng để đồng bộ tab. Mã này không tự cấp quyền. Khi tải lại với JWT cũ, web gọi `POST /api/v1/identity/session-cookie` để chuyển phiên mà vẫn giữ hạn ban đầu. Đăng xuất thu hồi phiên trên máy chủ và xóa cookie. Các client Bearer, môi trường local và tên miền Pages cũ vẫn dùng hợp đồng cũ. Khi đổi địa chỉ API, cần cập nhật đồng thời CORS, CSP và cặp origin trên web lẫn API.

5. **`UseRateLimiter()` (`ProxyAndRateLimitExtensions`):** Cửa sổ cố định 1 phút có trần bộ nhớ (`10.000` bucket cho người dùng xác thực, tách riêng `2.048` bucket cho fallback IP khách/không JWT và gom IPv6 theo `/48`), chạy **sau** xác thực JWT CPU (để các policy theo tài khoản phân vùng chính xác theo `sub`) và **trước** kiểm tra phiên DB (để bão request bị chặn `429` không chạm PostgreSQL) với **6 policy** đang hoạt động: `"auth"` (`10`/phút/IP trên Production cho xác thực công khai và `PUT /api/v1/identity/password`), `"authenticated-api"` (`600`/phút/`sub` cho các endpoint nghiệp vụ có xác thực), `"pumi-ai"` (`12`/phút/`sub`), `"avatar-read"` (`60`/phút/`sub`), `"avatar-write"` (`10`/phút/`sub`) và `"sepay-webhook"` (`120`/phút/`ip + userId`, tách riêng rổ thiếu `Apikey` và giới hạn `512` `userId` phân biệt/phút/IP), trả `429` kèm `Retry-After: 60` (`OnRejected` kiểm tra phiên còn hiệu lực trước khi ghi tối đa `5` lượt bị chặn `429`/phút/`sub` vào nhật ký kiểm duyệt). Ngoài Development, khi bật SePay hệ thống bắt buộc tách riêng `SePay:TokenEncryptionKey` khác `SePay:ClientSecret` (fail-fast khi khởi động).

6. **`UsePumoSessionValidation()` + `UseAuthorization()` + Minimal API Endpoint (`*Endpoints.cs`):** Chỉ các endpoint yêu cầu xác thực (`IAuthorizeData` không kèm `IAllowAnonymous`) mới truy vấn `SessionService.IsActiveAsync` (`identity.sessions`) trong PostgreSQL. Luồng đăng nhập kiểm tra mật khẩu constant-time trước trạng thái khóa tạm: nhập sai mật khẩu luôn trả `401` (kể cả khi đang trong 15 phút khóa tạm), chỉ khi nhập **đúng** mật khẩu trong thời gian khóa tạm 15 phút (sau 5 lần sai liên tiếp đối với `User`) mới trả `422`; khôi phục mật khẩu OTP chỉ áp dụng cho tài khoản `User` đang mở (trả `204` đồng nhất trên `/password/reset/request` chống dò tài khoản), và xóa trắng dữ liệu tạm trên OTP (`PendingPasswordHash`, `PendingName`) khi tiêu thụ, vô hiệu hoặc nhập sai lần thứ 3. Tại Endpoint, chủ sở hữu và phiên được đọc an toàn qua `RequestOwner.GetId(principal)` và `RequestOwner.GetSessionId(principal)`; sau khi thực thi endpoint, middleware `ActivityLog.TryRecordBusinessMutationAsync` ghi nhận nhóm thao tác nghiệp vụ thành công (`2xx`) của `User` vào `identity.user_activities`.

## 6. Kiến trúc Frontend (`apps/web`) — Ports & Adapters + Đa nền tảng

Frontend tổ chức luồng dữ liệu chính đi qua `WorkspaceProvider` theo mô hình **Ports & Adapters (Hexagonal Architecture)** kết hợp provider hội thoại Pumi dùng chung:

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
       └──► (Luồng trợ lý) PumiChatProvider (usePumiChat) + PumiConversation.tsx
                  ├──► PumiPage.tsx (toàn trang) & PumiLauncher.tsx + PumiChatPanel.tsx (nút/khung chat nổi)
                  └──► CameraCapture.tsx + CapturePreview.tsx ──► Gọi pumi-api.ts (API mode) hoặc Sandbox
```

- **Gom dữ liệu đa module (`adapters/http/`):** Mỗi module Backend có một API client riêng (`identity-api.ts`, `ledger-api.ts`, `planning-api.ts`, `recurring-api.ts`, `notifications-api.ts`, `pumi-api.ts`). Hồ sơ `Identity` được tải trước cùng đồng bộ bộ nhớ đệm ảnh đại diện (`AvatarDialog.tsx`, `avatar-crop.ts`, `avatar-cache.ts` cắt vuông `256×256` và nén `<= 128 KiB` trên cả Sandbox lẫn API mode); `workspace-assembler.ts` gom dữ liệu sổ từ 4 module **`Ledger`, `Planning`, `Recurring` và `Notifications`** về thành trạng thái thống nhất cho UI (riêng `ReportsPage.tsx` gọi bổ sung `GET /api/v1/ledger/report` khi lịch sử chạm ngưỡng 5.000 dòng).

- **Trợ lý Pumi đa điểm chạm (`PumiChatProvider`):** Dùng chung `PumiConversation.tsx` cho cả màn hình đầy đủ (`PumiPage.tsx`), khung chat nổi kéo thả (`PumiLauncher.tsx` + `PumiChatPanel.tsx`: non-modal trên desktop, `<dialog>` toàn màn hình trên mobile) và khung chụp hóa đơn (`CameraCapture.tsx`, `CapturePreview.tsx`).

- **Chế độ Sandbox & Khóa cứng công cụ Demo (`demo-tools.ts`):** Cho phép trải nghiệm toàn bộ ứng dụng trên trình duyệt không cần Backend; riêng các công cụ nạp fixture/giả lập lỗi (`?demoTools=1`) bị khóa cứng qua `resolveDemoTools(!apiMode, ...)` (`src/app/platform/demo-tools.ts`), tuyệt đối không hiển thị ở chế độ API.

- **Nền tảng Web & Mobile Web (PWA):** Lớp `src/app/platform/` (`runtime.ts`, `session-storage.ts`, `sepay-oauth.ts`, `device-label.ts`) hỗ trợ trình duyệt desktop, trình duyệt di động và PWA standalone.

## 7. Cấu trúc Thư mục & Lộ trình Đọc Code Nhanh

```text
Pumo/
├── AGENTS.md & CLAUDE.md            # Điểm vào quy tắc, bản đồ mã nguồn và 6 bẫy CI cho dev / AI agent
├── .github/workflows/               # CI/CD (docs-check, ci, codeql, pumi-agent, deploy-staging, deploy-prod, deploy-lab, deploy-landing, build-reports)
├── Pumo.slnx                        # Solution .NET tổng hợp toàn bộ Backend
├── Dockerfile                       # Multi-stage .NET 10 + Python 3.12 (target: pumi-staging)
├── apphost.cs                       # .NET Aspire AppHost điều phối API, web và PostgreSQL (local hoặc Cloud URI)
├── apps/
│   ├── Program.cs & Pumo.Api.csproj # Entry point & Composition Root của Core Backend
│   ├── Startup/                     # Migrations + Leader Lock, CORS, Proxy/RateLimit, Security Headers, Brevo OTP, OTel
│   ├── building-blocks/             # Hạ tầng lõi (UnitOfWork, EventBus, DbSession, LeaderLock, AdvisoryLockNamespaces)
│   ├── shared/Pumo.Shared/          # Shared Kernel (AccountRoleNames, BusinessCalendar, InputRules)
│   ├── modules/                     # 6 Module nghiệp vụ (Identity, Ledger, Planning, Recurring, Notifications, Pumi)
│   ├── pumi-agent/                  # Python 3.12 FastAPI + LangGraph sidecar (contracts/v1, src/pumi, tests)
│   ├── landing/                     # Trang giới thiệu sản phẩm (about.pumo.uk)
│   └── web/
│       └── src/lab/                 # Pumo Lab (api-catalog.ts, core-contracts.json, ArchitectureMap, Sandbox)
└── tests/
    ├── api/                         # xUnit .NET 10: luật miền, ArchitectureFitnessTests & PostgreSQL 18 integration tests
    ├── e2e/                         # Playwright E2E chế độ Sandbox (22 tệp: desktop + mobile + layout stability)
    ├── e2e-api/                     # Playwright E2E chế độ API qua Vite proxy + mock HTTP server (10 tệp / 54 ca)
    ├── pumi-eval/                   # Đánh giá chất lượng Pumi AI
    └── pumi-live/                   # Kiểm thử Pumi live (cần biến môi trường test)
```

**Lộ trình đọc code từ trên xuống dưới (cho người mới):**

0. **[`AGENTS.md`](../../AGENTS.md)** — Đọc nhanh trong 60 giây để nắm ranh giới module, 6 bẫy CI và bảng định tuyến tài liệu.

1. **`apphost.cs`, `apps/Program.cs` & `apps/Startup/`** — Hiểu cách toàn hệ thống được lắp ráp, chạy migration có leader lock, cấu hình bảo mật và khởi chạy.

2. **`apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/`** — Đọc `ScopedDatabaseSession.cs`, `PostgresUnitOfWork.cs`, `InProcessIntegrationEventBus.cs`, `PostgresWorkerLeaderLock.cs` và `LeaderPeriodicWorker.cs` để nắm cơ chế transaction theo DI scope, event bus và điều phối worker đa bản sao.

3. **`tests/api/ArchitectureFitnessTests.cs`** — Xem các luật kiến trúc đang được bảo vệ tự động.

4. **Đọc trọn 1 module nhỏ (`Notifications` hoặc `Pumi`)** theo chiều: `Endpoints -> Application Services (*Service / *Workflow / *UseCases) -> Entities -> Infrastructure`.

5. **Đọc cặp module lõi `Ledger` & `Planning`** — Xem cách Facade, Integration Events và các Background Worker tương tác thực tế.

6. **[XePay trên nhánh prototype](https://github.com/KimHuu2486/Pumo/tree/0218245/apps/xepay)** — Xem cách mô phỏng ngân hàng và cơ chế ký HMAC webhook.

## 8. Cấu hình Môi trường, Kiểm thử & Triển khai CI/CD

Chạy `pnpm install --frozen-lockfile` rồi `pnpm dev` tại thư mục gốc. Mở [web sandbox](http://127.0.0.1:5173/Pumo/) hoặc [Scalar](http://127.0.0.1:3001/scalar/v1). Các cổng và biến ghi đè được mô tả trong [README gốc](../../README.md).

Để gửi email OTP/thông báo thật qua **Brevo HTTPS API** (cổng 443), đặt `Notifications__Email__ApiKey` và `Notifications__Email__From` trong shell hoặc user-secrets của `apps/Pumo.Api.csproj`. Khi cấu hình `ConnectionStrings__Pumo` trỏ tới PostgreSQL cloud qua transaction pooler (cổng `6543` / `pgbouncer=true`), cần đặt thêm `ConnectionStrings__PumoDirect` trỏ tới cổng PostgreSQL trực tiếp (`5432` hoặc session pooler) nếu bật `Database__MigrateOnStartup=true` hoặc chạy các `LeaderPeriodicWorker` ngoài Development để giữ khóa phiên và chạy EF Core migration an toàn. Xem chi tiết trong [mục Biến môi trường ở README](../../README.md).

### Lệnh Build & Kiểm thử

```bash
# Build cả Backend (.NET), Aspire AppHost và Frontend (Vite)
pnpm build

# Chạy bộ test kiến trúc, miền & tích hợp PostgreSQL 18 Backend (.NET)
pnpm test:api

# Chạy bộ test Frontend (Vitest) và công cụ báo cáo (Python)
pnpm test
pnpm test:python

# Chạy Playwright E2E chế độ Sandbox và chế độ API
pnpm test:e2e
pnpm test:e2e:api

# Kiểm tra định dạng, JSDoc/XML doc và liên kết tài liệu
pnpm format:check
pnpm docs:check
```

### Kiến trúc CI/CD & Triển khai Cloud hiện hành (`.github/workflows/`)

- **Cổng tài liệu (`docs-check.yml` — Documentation checks):** Chạy `pnpm format:check`, `pnpm docs:check` và `pnpm test:python` trên mọi thay đổi tài liệu và mã nguồn.
- **Quét bảo mật tĩnh (`codeql.yml` — CodeQL SAST):** Tự động phân tích bảo mật `csharp`, `javascript-typescript` và `python` trên PR/`push` vào `main` và theo lịch hằng tuần.
- **Cổng ứng dụng (`ci.yml` — Application checks):** Bỏ qua các thay đổi thuần tài liệu (`paths-ignore`: `docs/**`, `submissions/**`, `references/**`, `**/*.md`) và dùng job `changes` để chạy **Fast CI 2 chế độ** theo phạm vi tệp sửa đổi: chỉ kích hoạt nhóm frontend (`web-quality` quét zero-leak `PumoDemo!2026`/`PumoMod!2026` + E2E) hoặc nhóm backend (`dotnet-api-postgres` trên PostgreSQL 18 bắt buộc `notExecuted = 0` + `docker-build` cache `type=gha`) khi phân hệ đó thay đổi, rồi tổng hợp tại cổng `application`. Hai bộ Playwright chạy **song song trong container MCR**: Sandbox E2E (`22` tệp, **2 shard** — PR/`push` thường chạy `93` ca chức năng `desktop-chromium`, còn ma trận đầy đủ desktop + mobile bật qua `workflow_dispatch` hoặc `deploy-prod.yml` truyền `full_e2e: true`) và API E2E (`10` tệp / `54` ca `pnpm test:e2e:api`, **2 shard**).
- **Cổng Pumi Agent (`pumi-agent.yml`):** Kiểm tra `uv`, `ruff check/format`, `pytest` và hợp đồng `contracts/v1` cho sidecar Python `apps/pumi-agent/`.
- **Triển khai Pumo Lab (`deploy-lab.yml`) & Landing (`deploy-landing.yml`):** Tự động build và đẩy `https://lab.pumo.uk` (`VITE_LAB_MODE=true`) và `https://about.pumo.uk` (`apps/landing/`) lên Cloudflare Pages.
- **Triển khai Staging (`deploy-staging.yml`):** Tự động kích hoạt qua `workflow_run` khi `Application checks` trên nhánh `main` hoàn tất thành công; đóng gói và đẩy image bất biến `ghcr.io/<owner>/pumo-api:staging-<sha>` (`target: pumi-staging`, chạy chung `.NET 10` và loopback Python Pumi Agent, kèm `BUILD_COMMIT`), gọi Render Deploy Hook, kiểm tra `https://api-staging.pumo.uk/health/ready` khớp `commit`, rồi build và triển khai Web lên **Cloudflare Pages** (`https://staging.pumo.uk`, `https://mod.staging.pumo.uk`, giữ fallback `pumo-staging.pages.dev`).
- **Triển khai Production (`deploy-prod.yml`):** Kích hoạt theo tag `v*` (hoặc `workflow_dispatch`); chạy lại toàn bộ cổng `ci.yml`, xác thực Azure không mật khẩu qua **OIDC Managed Identity**, đẩy image bất biến lên GHCR (`target: pumi-staging`, chạy chung `.NET 10` và loopback Python Pumi Agent, có thể tắt nhanh qua `PUMI_COLOCATED=false`, kèm `BUILD_COMMIT`), ghi lại image đang chạy rồi cập nhật **Azure Container Apps** (`pumo-api-my-std` trên Consumption tại vùng **`malaysiawest`**, resource group `rg-pumo-prod`, người gửi email `noreply@pumo.uk` và 7 cờ Pumi bật sẵn), kiểm tra `https://api.pumo.uk/health/ready` khớp `commit` tối đa 150 giây kèm **tự động rollback về image cũ nếu không đạt**, gắn thẻ `:prod`, sau đó build Web (quét zero-leak) và triển khai lên **Azure Static Web Apps** (`https://pumo.uk`, `https://mod.pumo.uk`).
- **Quản lý phụ thuộc (`dependabot.yml`):** Chạy **`daily` (07:00 ICT)** với `open-pull-requests-limit: 1`, bao gồm `npm`, `nuget`, `uv` (`apps/pumi-agent`), `github-actions` và `docker` (khóa `python` 3.12), gom nhóm `minor-and-patch` và bỏ qua nâng cấp `semver-major`.

## 9. Hướng mở rộng vận hành tiếp theo cho Production

Trên nền tảng các tích hợp đã vận hành sẵn trên `main`, các hạng mục sau có thể mở rộng thêm khi lưu lượng thực tế tăng cao:

- **Mở rộng dịch vụ ngoài & Realtime:**

  - **Lưu trữ chứng từ dài hạn & AI dự phòng cho `Pumi`:** Trợ lý Pumi 16 công cụ chạy chung container qua `target: pumi-staging` (`.NET 10` + loopback Python FastAPI/LangGraph) đã vận hành trên cả Staging và Production (`v1.4.0`). Khi nghiệp vụ cần lưu đối chiếu chứng từ dài hạn có thể gắn thêm Object Storage (S3/R2/Azure Blob) và fallback tự động sang model dự phòng.

  - **Mở rộng cổng Open Banking:** Luồng `SePayOAuthClient` + `AesGcmTokenProtector` + `ledger.bank_connections` (`/api/v1/sepay/*`, tự phục hồi webhook `/heal` và webhook riêng theo `userId`) đã sẵn sàng cho đa người dùng; có thể bổ sung thêm nhà cung cấp Open Banking theo Thông tư 64 qua cùng cổng trừu tượng.

  - **Realtime Push:** Bổ sung SignalR / SSE để thay thế chu kỳ HTTP Polling 8 giây trên Web.

  - **Email vận hành:** Đã chuẩn hóa sang **Brevo HTTPS Transactional Email API** (`BrevoEmailSender`, cổng 443) với người gửi `Pumo <noreply@pumo.uk>` (xác thực DKIM/DMARC) đang hoạt động trên cả Staging và Production; có thể tách API key riêng giữa hai môi trường khi mở rộng quy mô.

- **Bảo mật & Chống tải đa bản sao (Hardening):**

  - **Distributed Rate Limiting:** ASP.NET Core Rate Limiter có trần bộ nhớ đã bảo vệ 6 nhóm policy (`"auth"`, `"authenticated-api"`, `"pumi-ai"`, `"avatar-read"`, `"avatar-write"`, `"sepay-webhook"`) trong bộ nhớ từng tiến trình; khi scale ngang nhiều replica trên Azure Container Apps có thể nối thêm Redis làm kho chia sẻ bộ đếm tập trung.

  - **Refresh Token Rotation:** Bên cạnh xác thực phiên trực tiếp trên `identity.sessions` và đăng nhập Google OIDC (`Google.Apis.Auth` + `GoogleLoginButton.tsx`), có thể bổ sung cơ chế xoay vòng Refresh Token kết hợp Access Token ngắn hạn.

- **Giám sát & Vận hành (Observability):**

  - **OpenTelemetry** (`OpenTelemetryExtensions`: Structured Logs, Metrics, Distributed Traces đẩy qua OTLP sang Better Stack và loại trừ nhiễu `/health*`) đã vận hành trên cả Staging và Production; khi lưu lượng tăng cao có thể bổ sung tail-based sampling và lan truyền trace từ trình duyệt sang API.

## 10. Lộ trình tiến hóa kiến trúc khi Scale hệ thống

Nhờ kiến trúc Modular Monolith và ranh giới `.Contracts` đã được khóa chặt từ đầu, Pumo có thể nâng cấp dần mà không cần đập đi xây lại:

1. **Nâng cấp hệ thống Job Scheduler (Hangfire / Quartz.NET):**

   - Hiện tại 5 tác vụ nền chạy qua `BackgroundService` và `LeaderPeriodicWorker` (`PostgresWorkerLeaderLock`) dựng sẵn trong từng module (`RecurringWorker`, `BudgetPlanWorker`, `ArchiveExpiryWorker`, `EmailDeliveryWorker`, `UnclassifiedDigestWorker`). Khi cần quản lý lịch cron phức tạp hoặc giao diện dashboard theo dõi/retry job trực quan, có thể nâng cấp lên Hangfire hoặc Quartz.NET.

2. **Tách dần Module nặng sang Microservice + Transactional Outbox:**

   - Khi lượng người dùng tăng mạnh hoặc cần scale riêng các tác vụ nặng (như `Pumi` xử lý AI/OCR hoặc `Notifications` gửi hàng loạt email/push), có thể nhấc nguyên thư mục `apps/modules/<Module>` ra thành service độc lập.

   - Lúc đó, thay `InProcessIntegrationEventBus` bằng **Transactional Outbox Pattern + Message Broker (RabbitMQ / Kafka)**, và thay các lời gọi Facade nội bộ sang **gRPC / HTTP Client**. Phần lớn luật nghiệp vụ trong `*.Domain` vẫn giữ nguyên, nhưng các luồng ghi xuyên module đang dựa vào một PostgreSQL transaction dùng chung (như `Recurring` ghi giao dịch sang `Ledger` rồi xác nhận kỳ) sẽ cần thiết kế lại cách phối hợp (ví dụ Saga / bù trừ) và xử lý lỗi một phần.

3. **Tối ưu đọc dữ liệu (Caching & Read Replicas):**

   - Gắn **Redis** cache cho các truy vấn đọc nhiều ít đổi (hồ sơ user, danh sách ví, báo cáo tổng hợp theo tháng) và tách riêng Read/Write nếu dữ liệu giao dịch trong `Ledger` phình lớn.
