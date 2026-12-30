# Tham chiếu chi tiết từng module trong Pumo

Tài liệu này tóm tắt ranh giới, dữ liệu, hợp đồng liên module, tác vụ nền và nhóm endpoint của toàn bộ **6 module Backend `.NET 10`** cùng **2 ứng dụng (`apps/web`, `apps/pumi-agent`)**. Mọi ranh giới phụ thuộc giữa các module được kiểm chứng tự động bởi `ArchitectureFitnessTests`.

## Identity (`identity` schema — Epic 1)

- **Trách nhiệm:** Đăng ký xác thực OTP email, đăng nhập mật khẩu, Google OAuth 2.0, **Zalo OAuth 2.0 v4 (+ PKCE, hỗ trợ VN egress relay)** hoặc **Telegram Login** (popup desktop / redirect mobile cô lập `flow`), quản lý phiên và thiết bị đăng nhập, hồ sơ và ảnh đại diện, khóa tài khoản tạm thời theo từng trình duyệt đã biết, cùng Mod Portal.
- **Thực thể chính:** `accounts` (thêm `ZaloSubject`, `TelegramSubject`), `sessions`, `verification_codes`, `known_devices`, `moderation_actions`, `activity_logs`, `mod_alerts`.
- **Contracts:** `IIdentityDirectory` và các DTO tài khoản/phiên; phát email OTP qua `IOtpEmailSender` (`BrevoOtpEmailSender` HTML + plain-text từ `noreply@pumo.uk`).
- **Bảo mật phiên:** Phiên trình duyệt dùng cookie `HttpOnly`, `Secure`, `SameSite=Strict` giới hạn đúng host API (`__Host-pumo-user`, `__Host-pumo-mod`, `__Host-pumo-staging`, `__Host-pumo-staging-mod`); hỗ trợ Bearer JWT cho tích hợp API/kiểm thử. User hết hạn sau 30 ngày, Mod sau 1 ngày.
- **API Endpoints:** `/api/v1/identity/*` (đăng ký, đăng nhập, `/google`, `/zalo/*`, `/telegram/*`, `/sessions`, `/profile`, `/profile/avatar`, `/password/reset/*`) và `/api/v1/mod/*` (chỉ role `Mod`: accounts, actions, activity, alerts).

## Ledger (`ledger` schema — Epic 2)

- **Trách nhiệm:** Quản lý ví nguồn (thủ công và liên kết SePay OAuth 2.0 / XePay dev), ví mục đích (tạm ngưng/kích hoạt lại), giao dịch thu/chi (chi thủ công không bắt buộc ví mục đích và vẫn đánh dấu `IsClassified = true`), chuyển tiền nội bộ hai vế (hỗ trợ sửa/xóa đồng bộ hai đầu), lưu trữ 30 ngày/khôi phục ví nguồn, báo cáo dòng tiền và tìm kiếm giao dịch lẻ.
- **Thực thể chính:** `source_wallets`, `purpose_wallets`, `entries`, `bank_connections` (token SePay mã hóa AES-256-GCM và `WebhookSecret` riêng từng tài khoản).
- **Contracts:**
  - `ILedgerQueryFacade`: `GetConfirmedBalanceAsync`, `GetPeriodSnapshotAsync`, `ListSourceWalletsAsync`, `ListPurposeWalletsAsync`, `GetScopedReportAsync`, `GetDailySpendingAsync`, `SearchEntriesAsync` (hỗ trợ lọc `keyword`, khoảng tiền, ví, `isExpense`, `isClassified`), `CountUnclassifiedEntriesAsync`.
  - `ILedgerCommandFacade`: `RecordManualEntryInTransactionAsync`, `AssignGoalInTransactionAsync`, `ClassifyInTransactionAsync`, `AdjustManualGoalExpenseInTransactionAsync`, `ResumeUnreconciledBalancesFromAsync`.
  - Integration events: `FinancialStateChangedEvent`, `SourceWalletArchivedEvent`, `PurposeWalletPausedEvent`, `LedgerEntryRemovedEvent`.
- **Tác vụ nền:** `ArchiveExpiryWorker` (xóa hẳn ví đã lưu trữ quá 30 ngày, giữ lịch sử dưới nhãn `"Ví đã xóa"`).
- **API Endpoints:** `/api/v1/ledger/*`, `/api/v1/sepay/*`, `/api/v1/xepay/*` (dev).

## Planning (`planning` schema — Epic 3)

- **Trách nhiệm:** Quản lý kỳ ngân sách, phân bổ hạn mức (thủ công và tự động đầu kỳ), kế hoạch chi tiêu theo phiên bản, mục tiêu tiết kiệm (nạp, thu hồi, chi gắn mục tiêu, hủy và xóa mục tiêu đã hủy) và cảnh báo ngưỡng ngân sách. Mọi thao tác ghi mục tiêu đều đi qua `PlanningWorkflow` dưới khóa `Owner`.
- **Thực thể chính:** `budget_periods`, `allocations`, `automatic_grants`, `budget_plan_versions`, `goals`, `goal_movements`, `goal_expenses`.
- **Contracts:**
  - `IPlanningQueryFacade`: `IsGoalActiveAsync`, `ListGoalsAsync`, `GetBudgetOverviewAsync`, `ListPeriodOwnersAsync`.
  - `IPlanningCommandFacade`: cập nhật/thu hồi ngân sách và mục tiêu trong cùng transaction với Ledger.
  - Integration events: lắng nghe các sự kiện từ Ledger và phát sự kiện cảnh báo sang Notifications.
- **Tác vụ nền:** `BudgetPlanWorker` (tự động mở kỳ ngân sách mới và cấp tự động theo kế hoạch).
- **API Endpoints:** `/api/v1/planning/*` (periods, allocations, plan, goals).

## Recurring (`recurring` schema — Epic 4)

- **Trách nhiệm:** Quản lý lịch thu/chi định kỳ (`daily`, `weekly`, `monthly`, `yearly`), sinh các kỳ đến hạn trước 7 ngày, xác nhận bằng giao dịch mới/có sẵn, bỏ qua hoặc hoàn tác xác nhận kỳ, và cung cấp danh sách khoản sắp đến hạn cho Pumi.
- **Thực thể chính:** `schedules`, `occurrences` (có chỉ mục một phần `ix_occurrences_pending_due` cho các kỳ chưa xử lý).
- **Contracts:** `IRecurringQueryFacade` gồm `HasLinkedOccurrenceAsync`, `ListActiveSchedulesAsync`, `ListPendingOccurrencesDueUntilAsync`.
- **Tác vụ nền:** `RecurringWorker` (chu kỳ 10 phút, sinh kỳ cho 7 ngày kế tiếp).
- **API Endpoints:** `/api/v1/recurring/*` (schedules, occurrences, confirm, skip).

## Notifications (`notifications` schema — Epic 4)

- **Trách nhiệm:** Lưu trữ thông báo trong ứng dụng có khử trùng lặp (`DeduplicationKey`), quản lý tùy chọn nhận email theo từng loại thông báo, và gửi email bất đồng bộ qua Brevo HTTPS cổng 443. Toàn bộ endpoint yêu cầu vai trò `User`.
- **Thực thể chính:** `notifications`, `email_deliveries` (mô hình Outbox có `LeaseToken`/`LeaseUntil`), `notification_preferences`.
- **Contracts:** `INotificationPublisher` để các module khác phát thông báo nguyên tử và `IEnumerable<INotificationBotDispatcher>` để đẩy cảnh báo chủ động sang Telegram/Zalo với chung deadline **8 giây/lô** (tối đa 5 tin mới, không chặn lỗi lẫn nhau).
- **Tác vụ nền:** `EmailDeliveryWorker` (quét gửi mỗi 10 giây) và `UnclassifiedDigestWorker` (nhắc hàng ngày nếu còn giao dịch ngân hàng chưa phân loại).
- **API Endpoints:** `/api/v1/notifications/*` (danh sách, đánh dấu đã đọc, preferences, email-deliveries).

## Pumi (`pumi` schema — Epic 5)

- **Trách nhiệm:** Trợ lý tài chính hỗ trợ nhận diện văn bản/hóa đơn OCR thành bản nháp (hạn mức 15 lượt/ngày, idempotent theo `requestId`), vòng lặp Agentic 16 công cụ trong danh mục (`PumiAgentLoop`, `PumiToolbox`), kiểm duyệt con số (`PumiFactSheet`), dự báo chi tiêu, đề xuất kế hoạch ngân sách, biểu đồ và chuỗi ghi chép (streak). Đồng thời tích hợp **Telegram Bot** (`@PumiPumoStagingBot`: 1-1 nút bấm xác nhận, `/sodu`, `/ngansach`, cảnh báo chủ động, **chia tiền nhóm `/chia`, `/congno`**) và **Zalo Bot Platform** (`/ketnoi`, `/sodu`, `/ngansach`, cảnh báo opt-in) qua `BotDelivery` (lease 3 phút, retry `503` chỉ lỗi tạm thời) và `BotQuickCommands` (0 quota AI).
- **Thực thể chính:** `drafts` (không lưu byte ảnh hóa đơn, chỉ lưu SHA-256), `interactions` (có `ConversationId`), `preferences`, `zalo_bot_links` (`AlertsEnabled` mặc định `false`), `zalo_bot_link_codes`, `zalo_bot_processed_messages`, `telegram_bot_links` (`AlertsEnabled` mặc định `true`), `telegram_bot_link_codes`, `telegram_bot_processed_messages`, `telegram_group_expenses`, `telegram_group_expense_shares`.
- **Contracts:** Tham chiếu chỉ `Contracts` của `Ledger`, `Planning`, `Recurring`, `Notifications`; gọi dịch vụ Python qua hợp đồng nội bộ v1 (`PythonAgentClient`).
- **Tác vụ nền:** `PumiForecastWorker` (tạo thông báo dự báo khi bật `Pumi__ForecastNotices`).
- **API Endpoints:** `/api/v1/pumi/*` (drafts, assistant/query, assistant/compare, conversations, insights, streak, style, `/zalo-bot/*`, `/telegram-bot/*`). Xem chi tiết tại [Hướng dẫn Pumi Agent](pumi-agent-guide.md).

## Ứng dụng Web (`apps/web`)

- **Công nghệ:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Vitest, Playwright (Web Desktop & Web Mobile PWA — bản ứng dụng Capacitor native đã được lưu trữ riêng ở nhánh `archive/mobile-capacitor`).
- **Kiến trúc:** Chế độ kép (Sandbox chạy hoàn toàn cục bộ với dữ liệu mẫu; API Mode gọi backend qua adapter HTTP). Đồng bộ đa thiết bị qua `pollLiveLedger` (so sánh đầy đủ các trường ví/giao dịch, tự tải lại khi đổi tab sau thời gian nghỉ hoặc qua nửa đêm UTC+7).
- **Triển khai:** Production trên **Azure Static Web Apps** (`https://pumo.uk`, `https://mod.pumo.uk`); Staging trên **Cloudflare Pages** (`https://staging.pumo.uk`, `https://mod.staging.pumo.uk`).

## Dịch vụ Pumi Agent (`apps/pumi-agent`)

- **Công nghệ:** Python 3.12, FastAPI, LangGraph, Pydantic v2, `httpx`, kiểm thử bằng `pytest`.
- **Chức năng:** Cung cấp 5 endpoint nội bộ `/internal/v1/*` (`interpret`, `recognize/text`, `recognize/receipt`, `narrate`, `agent/step`) xác thực bằng Bearer `PUMI_SERVICE_TOKEN` và giới hạn deadline tuyệt đối `X-Pumi-Deadline-Ms`. Không giữ trạng thái, không kết nối CSDL, không có quyền ghi sổ.
- **Triển khai:** Chạy colocated cùng tiến trình `.NET` trên loopback trong cùng container (`target: pumi-staging`) trên cả Staging (Render `pumo-api-staging`) và Production (Azure Container Apps Consumption `pumo-api-my-std`, từ `v1.4.0`); có thể tách dịch vụ riêng qua HTTPS/TLS bằng `staging.py` hoặc tắt nhanh qua `PUMI_COLOCATED=false`.

## Tài liệu liên quan

- [Hướng dẫn kiến trúc và vận hành](architecture-guide.md)
- [Hướng dẫn Pumi Agent](pumi-agent-guide.md)
- [Hợp đồng API frontend và backend](api-contract-guide.md)
- [Tài liệu thiết kế kiến trúc (Template 2)](../template2-design/03-architecture-design.md)
