[Tiếng Việt](../../../docs/guides/modules-reference.md) · **English**

# Pumo module reference

This document summarizes the boundaries, data, intermodal contracts, background tasks and endpoint groups of the entire **6 module Backend `.NET 10`** with **2 applications (`apps/web`, `apps/pumi-agent`)**. Any dependent boundary between modules is automatically verified by `ArchitectureFitnessTests`.

## Identity (`identity` schema — Epic 1)

- **Responsibility:** Register an email OTP authentication, sign in password or Google OAuth 2.0, session management and sign in devices, profile and representative photo, temporary account lock according to each known browser, and Mod Portal (account search, activity log, anomalous alerts and moderation history)).
- **The main entity:** `accounts`, `sessions`, `verification_codes`, `known_devices`, `moderation_actions`, `activity_logs`, `mod_alerts`.
- **Contracts:** `IIdentityDirectory` and DTO accounts/pages; send an OTP email through `IOtpEmailSender` (`BrevoOtpEmailSender` HTML + plain-text from `noreply@pumo.uk`).
- **Session security:** Browser version with cookies `HttpOnly`, `Secure`, `SameSite=Strict` the correct host API limit (`__Host-pumo-user`, `__Host-pumo-mod`, `__Host-pumo-staging`, `__Host-pumo-staging-mod`); support for JWT Bearer for API/testing integration. User expires after 30 day, the next Mod 1 days.
- **API Endpoints:** `/api/v1/identity/*` (sign up, sign in, `/google`, `/sessions`, `/profile`, `/profile/avatar`, `/password/reset/*`) and `/api/v1/mod/*` (it's just a roll `Mod`: accounts, actions, activity, alerts).

## Ledger (`ledger` schema — Epic 2)

- **Responsibility:** Source wallet management (headquarters and affiliate SePay OAuth 2.0 / XePay dev), purpose wallet (deactivate/reactivate), transaction thu/chi (chi handmade not required purpose wallet and still mark `IsClassified = true`), two-row internal currency transfer (two-head sync repair/removal support), storage 30 date/reset source wallet, cash flow report and retail transaction search.
- **The main entity:** `source_wallets`, `purpose_wallets`, `entries`, `bank_connections` (sePay token encrypted AES-256-GCM and `WebhookSecret` separate accounts).
- **Contracts:**
  - `ILedgerQueryFacade`: `GetConfirmedBalanceAsync`, `GetPeriodSnapshotAsync`, `ListSourceWalletsAsync`, `ListPurposeWalletsAsync`, `GetScopedReportAsync`, `GetDailySpendingAsync`, `SearchEntriesAsync` (support for filtration `keyword`, about the money, the wallet, `isExpense`, `isClassified`), `CountUnclassifiedEntriesAsync`.
  - `ILedgerCommandFacade`: `RecordManualEntryInTransactionAsync`, `AssignGoalInTransactionAsync`, `ClassifyInTransactionAsync`, `AdjustManualGoalExpenseInTransactionAsync`, `ResumeUnreconciledBalancesFromAsync`.
  - Integration events: `FinancialStateChangedEvent`, `SourceWalletArchivedEvent`, `PurposeWalletPausedEvent`, `LedgerEntryRemovedEvent`.
- **Background work:** `ArchiveExpiryWorker` (delete the wallet that has been stored for more than 30 days, keep the history under the label `"Ví đã xóa"`).
- **API Endpoints:** `/api/v1/ledger/*`, `/api/v1/sepay/*`, `/api/v1/xepay/*` (dev).

## Planning (`planning` schema — Epic 3)

- **Responsibility:** Budget period management, allocation limits (public and automatic early term), spending plans by version, savings targets (load, withdraw, assign, cancel and delete cancelled targets) and budget thresholds alerts. All the targeting operations are over `PlanningWorkflow` under the lock `Owner`.
- **The main entity:** `budget_periods`, `allocations`, `automatic_grants`, `budget_plan_versions`, `goals`, `goal_movements`, `goal_expenses`.
- **Contracts:**
  - `IPlanningQueryFacade`: `IsGoalActiveAsync`, `ListGoalsAsync`, `GetBudgetOverviewAsync`, `ListPeriodOwnersAsync`.
  - `IPlanningCommandFacade`: update/withdraw budget and targets in the same transaction with Ledger.
  - Integration events: Listening to events from Ledger and broadcasting alerts to Notifications.
- **Background work:** `BudgetPlanWorker` (automatically open new budget period and automatically release as planned).
- **API Endpoints:** `/api/v1/planning/*` (periods, allocations, plan, goals).

## Recurring (`recurring` schema — Epic 4)

- **Responsibility:** Calendar management thu/chi periodically (`daily`, `weekly`, `monthly`, `yearly`), generate maturities before 7 days, confirm new/available transactions, skip or complete the maturity confirmation, and provide a list of upcoming maturities to Pumi.
- **The main entity:** `schedules`, `occurrences` (there's a partial index `ix_occurrences_pending_due` for unprocessed periods).
- **Contracts:** `IRecurringQueryFacade` including `HasLinkedOccurrenceAsync`, `ListActiveSchedulesAsync`, `ListPendingOccurrencesDueUntilAsync`.
- **Background work:** `RecurringWorker` (cycle 10 minutes, birth to 7 the next day).
- **API Endpoints:** `/api/v1/recurring/*` (schedules, occurrences, confirm, skip).

## Notifications (`notifications` schema — Epic 4)

- **Responsibility:** Storing notifications in a de-infectious application (`DeduplicationKey`), manage the option to receive email by each notification type, and send non-conforming email via the Brevo HTTPS port 443. The entire endpoint requires a role `User`.
- **The main entity:** `notifications`, `email_deliveries` (the Outbox model has `LeaseToken`/`LeaseUntil`), `notification_preferences`.
- **Contracts:** `INotificationPublisher` so the other modules will be able to emit atomic messages.
- **Background work:** `EmailDeliveryWorker` ((Scan sent every 10 seconds) and `UnclassifiedDigestWorker` (I'll call you every day if there's any unclassified bank transactions).
- **API Endpoints:** `/api/v1/notifications/*` (lists, read-mark, preferences, email-deliveries).

## Pumi (`pumi` schema — Epic 5)

- **Responsibility:** Financial assistant assisting in the identification of OCR text/invoice as draft (limit of 15 rounds per day, idempotent according to `requestId`), 16 tool in the category (`PumiAgentLoop`, `PumiToolbox`), check the numbers (`PumiFactSheet`), expenditure forecasts, proposed budget plans, charts and recording chains (streak)).
- **The main entity:** `drafts` (not byte receipt image, only SHA-256), `interactions` (has `ConversationId`), `preferences` (the sound of the voice, the length, the emoji, the voice that reminds me).
- **Contracts:** Reference only `Contracts` of `Ledger`, `Planning`, `Recurring`, `Notifications`; call the Python service via internal contract v1 (`PythonAgentClient`).
- **Background work:** `PumiForecastWorker` (generate forecast notification when turned on `Pumi__ForecastNotices`).
- **API Endpoints:** `/api/v1/pumi/*` (drafts, assistant/query, assistant/compare, conversations, insights, streak, style). See the details here [Pumi Agent guide](pumi-agent-guide.md).

## The Web App (`apps/web`)

- **The technology:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Vitest, Playwright (Web Desktop & Web Mobile PWA) native Capacitor application has been stored separately at the branch `archive/mobile-capacitor`).
- **The architecture:** Dual mode (Sandbox runs completely locally with sample data); API Mode calls backend through the HTTP adapter). Multi-device synchronizer is through `pollLiveLedger` (compare full wallet/transaction fields, self-recharge when changing tabs after break or over midnight UTC+7).
- **Exposure:** Production on **Azure Static Web Apps** (`https://pumo.uk`, `https://mod.pumo.uk`); Staging up **Cloudflare Pages** (`https://staging.pumo.uk`, `https://mod.staging.pumo.uk`).

## Pumi Agent (`apps/pumi-agent`)

- **The technology:** Python 3.12, FastAPI, LangGraph, Pydantic v2, `httpx`, testing by `pytest`.
- **Function:** Provided 5 internal endpoint `/internal/v1/*` (`interpret`, `recognize/text`, `recognize/receipt`, `narrate`, `agent/step`) authentication by Bearer `PUMI_SERVICE_TOKEN` and the deadline is absolute `X-Pumi-Deadline-Ms`. No status, no database connection, no recording of the transaction.
- **Exposure:** Running colocated the same process `.NET` on the loopback inside the same container (`target: pumi-staging`) it's all over the stage `pumo-api-staging`) and the production of the Azure Container Apps Consumption `pumo-api-my-std`, from `v1.4.0`); you can separate the service from the private sector HTTPS/TLS using `staging.py` or turn it off quickly `PUMI_COLOCATED=false`.

## Related documents

- [Architectural and operational guidance](architecture-guide.md)
- [Pumi Agent guide](pumi-agent-guide.md)
- [The contract API frontend and backend](api-contract-guide.md)
- [Architectural design documents (Template 2)](../../../docs/template2-design/03-architecture-design.md)
