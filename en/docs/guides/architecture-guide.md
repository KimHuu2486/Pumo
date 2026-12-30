[Tiếng Việt](../../../docs/guides/architecture-guide.md) · **English**

# Pumo — Architecture and operations

> See the [project README](../../README.md) for local setup, environment variables and verification commands.

**Pumo** is a personal finance web app and PWA for desktop, Android and iOS browsers. Source wallets track where money is held. Purpose wallets track what it is set aside for. The ledger records income, expenses and transfers. Other modules handle budgets, savings goals, recurring transactions, notifications, moderation and assisted entry with **Pumi**. **SePay Open Banking** connects bank accounts through OAuth 2.0 and webhooks. **XePay** simulates the provider during development and testing.

## 1. System overview and orchestration (`apphost.cs` & `apps/Startup/*`)

Aspire runs the web app, API and PostgreSQL 18. Setting `ConnectionStrings__Pumo` to a hosted database such as Supabase skips the local PostgreSQL container. The web app defaults to an in-browser sandbox. When `VITE_PUMO_API_MODE=true`, Vite forwards `/api` to the API. At startup (`apps/Program.cs` and `apps/Startup/DatabaseStartupExtensions.cs`), `EnsurePumoAdvisoryLockSafety` requires `ConnectionStrings:PumoDirect` if `ConnectionStrings:Pumo` uses a transaction pooler on port `6543` or sets `pgbouncer=true`. This check applies to startup migrations and to `LeaderPeriodicWorker` outside Development. With `Database:MigrateOnStartup=true`, `ApplyPumoMigrationsAsync` migrates all 6 schemas over a single direct connection under a `PostgresWorkerLeaderLock` session lock (`AdvisoryLockNamespaces.StartupMigration`). If `Mod:BootstrapEmail` and `Mod:BootstrapPassword` are configured, `EnsureBootstrapModeratorAsync` creates the moderator account if needed.

```mermaid
graph LR
    Web["React / Vite :5173"] -->|API mode| API["Pumo.Api :3001"]
    API --> DB[("PostgreSQL 18 / Supabase")]
    API -. "HTTPS 443" .-> Brevo["Brevo Email API"]
    API -. "OAuth 2.0 + Webhook" .-> SePay["SePay Open Banking"]
    API -. "HTTPS JSON" .-> Gemini["Gemini API"]
    API -. "ID Token" .-> Google["Google OIDC"]
```

## 2. Backend architecture and responsibilities of six modules

On the branch `main`, both 6 business module together 5 background worker (`ArchiveExpiryWorker`, `BudgetPlanWorker`, `RecurringWorker`, `EmailDeliveryWorker`, `UnclassifiedDigestWorker`) they're fully operational. The worker periodically scans the heir owner `LeaderPeriodicWorker` combined `PostgresWorkerLeaderLock` to point to a replica that holds the scanning power at any given time and isolates the error by user (`ExecutePerOwnerAsync`).

Instead of aggregating the entire code into technical folders (`Controllers/`, `Services/`, `Models/`) or split early into more complex microservices, `Pumo.Api` applying architecture **Modular Monolith**: simply implemented as a single application (`apps/Program.cs`), but inside, it's divided **6 Bounded Context)** it's right there `apps/modules/`:

| Module              | The core responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Identity`**      | Account, register + OTP through Brevo HTTPS (`BrevoOtpEmailSender` connect to `IEmailSender`), sign in password/Google OAuth ID Token, JWT, image manager representing the binary profile (`AccountAvatar` in `identity.account_avatars`, check the header and frame size `<= 1024×1024` px, `<= 128 KiB` JPEG/PNG/WebP via `AvatarImageInspector`), manager & retriever device is signing in (`DeviceLabel`), tracking device already knows (`KnownDevices`), and the control port).                                                                                                              |
| **`Ledger`**        | **The core module).** Specialised services (`WalletService`, `LedgerService`, `LedgerTransfers`, `BankSynchronization`, `SePayConnectionService`, `SePayOAuthStateService`, `SePayWebhookParser`; endpoints split into `LedgerEndpoints`, `SePayEndpoints`, `XePayEndpoints`), the reconciliation support is a balance mark `ConfirmedBalanceVnd`, self-recovery webhook `POST /api/v1/sepay/heal`, changing the webhook key `POST /api/v1/sepay/webhook-secret/rotate`, remove the SePay wallet link even if `AwaitingReconciliation`, `ArchiveExpiryWorker` (per 1 hours) and cash flow reports. |
| **`Planning`**      | Periodic budgeting and allocation purpose wallet (`PlanningService`, `GoalService`, `BudgetPlanProcessor`, `PlanningWorkflow`, `PlanningQueryFacade`, `PlanningEventHandlers`), `BudgetPlanWorker` (every 10 minutes, and then we'll get back to the pre-emptive balance of the numbers `Int128` (`RebalanceOnSourceArchive`), and the goal of saving is to keep the metadata updated safely (`Goal.UpdateDetails`).                                                                                                                                                                               |
| **`Recurring`**     | The calendar thu/chi periodically (`RecurringService` maximum compensation scans `MaxCatchUpDays = 14` day + look ahead 7 days, maximum batch `500` the waiting period), `OccurrenceWorkflow` the occurrence of the transaction (confirmation + record the transaction, omission of the period, or attachment to the target) and `RecurringWorker` (every 10 minutes).                                                                                                                                                                                                                             |
| **`Notifications`** | The in-app notification center (counter duplicate by `DeduplicationKey`, support for single playback `PublishAsync` and follow the batch `PublishBatchAsync`), set up the email receiving by type, queue to email (`EmailDeliveryWorker` every 10 seconds, up to 20 emails per slide) and unclassified transaction reminders (`UnclassifiedDigestWorker` every 15 minutes, open the window from 09:00 UTC+7).                                                                                                                                                                                      |
| **`Pumi`**          | Financial assistant to AI (`DraftService`, `DraftWorkflow`, `PumiAssistantService`, `GeminiRecognizer` / `LocalHeuristicTextRecognizer`): the transaction is separated from the **the text** and **receipt image (Gemini OCR))** into the draft (`Draft`), answering the balance/income and expenses query, comparing the two periods, suggesting adjustment of budget (table) `pumi.interactions`) and controls the overall limit of 15 rounds a day.                                                                                                                                             |

### The 5 layers of a module

The whole thing 6 the modules all follow the same pattern 5 project `.csproj` (Clean Architecture is scaled down inside each module):

```text
<Module>/
├── <Module>.Domain          # Entities and business rules independent of frameworks.
├── <Module>.Contracts       # Public DTOs, facade interfaces and integration events for other modules.
├── <Module>.Application     # Application Services (*Service, *Workflow, *UseCases), Validators (FluentValidation), Event Handlers.
├── <Module>.Infrastructure  # EF Core DbContext, per-schema migrations, repositories, workers and facade implementations.
└── <Module>.API             # ASP.NET Core Minimal APIs (*Endpoints.cs) delegate HTTP requests to Application.
```

### Architecture checks (`ArchitectureFitnessTests.cs`)

The boundary between the modules is not just the oral convention but the **automatically forced by Reflection Test** in `tests/api/ArchitectureFitnessTests.cs`:

- `Domain` and `Contracts` **absolutely clean**: prohibit reference to EF Core, Npgsql, ASP.NET Core or any other module.

- `Application` and `Infrastructure` of Module A **it's only allowed** referring to `<ModuleB>.Contracts` — direct contact with the `Domain`, `Application`, `Infrastructure` hay `API` of Module B.

- `*.API` **banned** references `Infrastructure`, `EF Core` and other modules (but still can use `Application`, `Contracts` and `Domain` **of my own module**).

- All the way `public` over all types are exported in `Contracts` and `Application` (including `class` and `interface`) **banned** leaked `DbContext` hay `DbTransaction` directly to the parameters.

### Development principles for the modular monolith

All the new changes in both the Backend and Frontend **compulsory** compliance with the following principles (tested through code review and `ArchitectureFitnessTests.cs`):

1. **DDD Domain Modeling — Prohibition of Primitive Obsession for the status quo:**
   - Any state or regime that has a business meaning in `*.Domain` **compulsory** modeling by **strongly-typed `enum`** comes with the mapper class `static class *Codes` (`Format` / `FromCode` / `Parse`) and the EF Core configuration `.HasConversion(...)` stay `*.Infrastructure` (keep the column `text` it's easy to read on PostgreSQL). **Not in use `const string` hay `string.Equals(...)`** to save or turn state branches in Entity/Aggregate.
   - Standard models have adopted a unified repo: `AccountRole` / `AccountRoleCodes` (`Identity`), `GoalStatus` / `GoalStatusCodes` (`Planning`), `ScheduleStatus` / `ScheduleStatusCodes` (`Recurring`), `EmailDeliveryStatus` / `EmailDeliveryStatusCodes` (`Notifications`).
   - **Rich Aggregate Root & Encapsulation:** The state property and balance in the Aggregate must be used `private set`, only changes through the business model with constant checks (`Link`, `Unlink`, `ApplyManualBalanceChange`, `UpdateBalanceFromMovement`, `ReconcileBalance`, `ChangeStatus`, and throw `DomainRuleException` of the module (`LedgerRuleException`, `IdentityRuleException`, ) when violated.
   - **Pure domain:** `*.Domain` it's not a framework dependent and it's not direct call `DateTimeOffset.Now` / `DateTime.UtcNow`; every time sign must be transmitted from `TimeProvider`.

2. **Clean Architecture & Ports/Adapters:**
   - The dependent goes one way in (`API` → `Application` → `Domain` + `Contracts`; `Infrastructure` → `Application` + `Domain` + `Contracts`).
   - All the operations I/O, database, encryption and outside service calls (SePay, Brevo, Gemini, Google) have to go through **Port (`interface`)** stay `Application` or `Contracts` (`ILedgerStore`, `IBankGateway`, `ISePayOAuthClient`, `ITokenProtector`, `IEmailSender`, `IReceiptRecognizer`), deployed by Adapter in `Infrastructure`.
   - On the Front End (`apps/web`), the screen inside `src/features/*` does not call `fetch` or raw API path directly; every interaction of data goes through `IWorkspaceGateway` and an HTTP adapter by module (`src/app/adapters/http/*-api.ts`).

3. **Modular Monolith & Isolated Bounded Context:**
   - Each module has its own PostgreSQL schema (`identity`, `ledger`, `planning`, `recurring`, `notifications`, `pumi`); absolutely not query/JOIN to the other module's board.
   - Trans-module communication is just passing through `*.Contracts` (Query/Command Facade or `IIntegrationEvent`).

4. **Transaction, Concurrency, Idempotency & Accounting volatility:**
   - **Prohibit HTTP calls from outside within DB Transaction or while holding Advisory Lock:** Always complete the HTTP call out (SePay, Brevo, Gemini, Google) first and then open `IUnitOfWork.ExecuteInTransactionAsync(...)` with `AcquireOwnerLockAsync` / `AcquireKeyLockAsync`.
   - **Idempotency & Resilience is required:** All recording, webhook and sync must be safe when retrying (`RequestId` for manual transaction, `ProviderEventId` for bank movements, `DeduplicationKey` for the announcement). Polly department `StandardResilienceHandler` of `LedgerModule` **just retry the idempotent reading method `GET`** (don't retry on your own `POST`), and `SePayConnectionService` the OAuth token is updated through the sequencing `RefreshLocks` 256 bars of lock combined `AdvisoryLockNamespaces.BankConnection`.
   - **Complete ledger & reconciliation delta movement:** Not deleted financial history with reference; do not adjust the balance of the bank wallet after the connection. Because banks on the SePay API don't offer real balance accounts through the field `accumulated`, Pumo missed it `accumulated`: when connecting a SePay account, the user enters the startup balance once at the time of connection (or confirms the existing balance when upgrading the manual wallet), then the system adds/unless the new movements occur after the mark `LinkedAt`. When the volatility exceeds the estimated balance, disconnect OAuth, restore the synchronous error storage wallet or synchrony page that was cut `> 500` variable/sliding, wallet on `AwaitingReconciliation`; the owner of the ledger can reconfirm the actual balance through `ConfirmedBalanceVnd` or unplug the safe link. The fake port `XePay` used for comparison testing to confirm snapshot balance.

5. **Security & Verification Port required:**
   - No, not at all secrets/API keys/credentials to the frontend, the application log, or Git; OAuth token third party stored in DB required encryption `AES-256-GCM` via `ITokenProtector`.
   - All the PR's up `main` compulsory to reach the automatic check-in gate in the range of change: `pnpm docs:check` (`check-documentation.mjs`, `check-documentation.py`, `report.py check --links`), `pnpm format:check`, and the corresponding application portals (`pnpm lint`, `pnpm typecheck`, Vitest `pnpm test`, `dotnet test` on PostgreSQL 18, the Vite build forbidden skip test, both modes included leak-proof account scan sandbox template into bundle API mode, Playwright E2E Sandbox `2 workers` — run fast `desktop-chromium` on PR/push and the full matrix `191` desktop and mobile on `workflow_dispatch`/`deploy-prod.yml` — with `pnpm test:e2e:api`, and check the build `Dockerfile`).

## 3. Map of API Endpoints

See [HTTP contracting board](api-contract-guide.md) to track the method, the data sent and the response of each route. [Pumo Lab](lab.md) support a subset of sample data.

Pumo uses **ASP.NET Core Minimal APIs**. The composition root (`apps/Program.cs` and `apps/Startup/*`) registers business routes and health probes (`/health`, `/health/live` and `/health/ready`). For readiness, `DatabaseReadinessProbe` shares a single in-flight `SELECT 1` across callers. It caches successful checks for 2 seconds and retries failures on the next request. Container builds supply `PUMO_BUILD_COMMIT` for the `commit` field. In Development, the simulated bank runs on its own host, `Pumo.XePay`.

| Host                       | Module/Group       | Base Route                      | Responsibilities                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Pumo.Api`** (`:3001`)   | **Health Probes**  | `/health*`                      | Surviving tests (`/health`, `/health/live`) and ready to connect to PostgreSQL (`/health/ready`, with `commit` container packaging).                                                                                                                                                                          |
| **`Pumo.Api`** (`:3001`)   | **Identity**       | `/api/v1/identity/*`            | Sign up + OTP through Brevo HTTPS, sign in password & Google (`/google/config`, `/google`), manager & retriever device is signing in (`/sessions`), log in, change your password, update your profile and upload/read/download your representative photo (`/profile/avatar`).                                 |
| **`Pumo.Api`** (`:3001`)   | **Moderation**     | `/api/v1/mod/*`                 | Account, lock/unlock, moderation history, activity log and alert processing.                                                                                                                                                                                                                                  |
| **`Pumo.Api`** (`:3001`)   | **Ledger**         | `/api/v1/ledger/*`              | Source wallet management (creation, reconciliation and balance, storage, recovery, link cancellation), purpose wallet, transaction, internal transfer, reporting.                                                                                                                                             |
| **`Pumo.Api`** (`:3001`)   | **Ledger (XePay)** | `/api/v1/xepay/*`               | Bank account links XePay, sync transaction manually, get the webhook (`/webhook`). _(See the condition on below)_                                                                                                                                                                                             |
| **`Pumo.Api`** (`:3001`)   | **Ledger (SePay)** | `/api/v1/sepay/*`               | Connect SePay OAuth 2.0 to each user (`/status`, `/heal`, `/oauth/start`, `/oauth/complete`, `/connection`), list/link/joint set of real bank accounts and a separate webhook `/webhook/{userId}`.                                                                                                            |
| **`Pumo.Api`** (`:3001`)   | **Planning**       | `/api/v1/planning/*`            | Budget planning, budget period handling, allocation of funds, savings goals & expenditure from goals.                                                                                                                                                                                                         |
| **`Pumo.Api`** (`:3001`)   | **Recurring**      | `/api/v1/recurring/*`           | Create/correct periodic calendar, birth dates, omit or confirm + record the transaction transaction.                                                                                                                                                                                                          |
| **`Pumo.Api`** (`:3001`)   | **Notifications**  | `/api/v1/notifications/*`       | Read notifications, mark readings, turn on/off email by type, view email status.                                                                                                                                                                                                                              |
| **`Pumo.Api`** (`:3001`)   | **Pumi**           | `/api/v1/pumi/*`                | Make a shield from text (`POST /drafts/text`) and receipt image (`POST /drafts/receipt`), financial statements and comparisons (`POST /assistant/query`, `POST /assistant/compare`), see the date limit, confirm the shark (`PUT /drafts/{id}/confirmation`), destroy the tower (`POST /drafts/{id}/cancel`). |
| **`Pumo.XePay`** (`:3002`) | **XePay Host**     | `/gateway/*`, `/institutions/*` | Open a fake bank account, upload/withdraw/transfer fake money, view the history and re-shot the webhook.                                                                                                                                                                                                      |

> **XePay routes in `Pumo.Api`** require Development mode. The webhook (`POST /api/v1/xepay/webhook`) requires `ConnectionStrings__Pumo` and `XePay__WebhookKey`. Account, link and sync routes (`/api/v1/xepay/accounts`, `/links` and `/links/{walletId}/sync`) also require `Identity__SigningKey`. AppHost leaves the XePay key empty by default.

## 4. Cross-module communication and transactions

This is the core of what helps 6 the module is completely separate in terms of code and usage **6 private schema in the same database `pumo`** it's still coordinated as a unified system. This whole shared infrastructure is in `apps/building-blocks/`.

### 4.1. Direct communication between the modules (Direct Facade through `.Contracts`)

Khi Module A **we need data immediately** or **we need to do a compelling action that succeeds right in the current flow** in Module B, it calls through the interface set in `<ModuleB>.Contracts`:

- **Read the data (Query Facades)):**

  - `ILedgerQueryFacade`: I'll let you `Planning` and `Pumi` take the total balance that's been confirmed (`GetConfirmedBalanceAsync`) or total thu/chi each purpose wallet during the period (`GetPeriodSnapshotAsync`) to calculate the remaining budget and answer financial questions.

  - `IPlanningQueryFacade` (`PlanningQueryFacade`): Check if the savings target is working (`IsGoalActiveAsync`), read the list of targets (`ListGoalsAsync`) and the general budget open term (`GetBudgetOverviewAsync`).

  - `IRecurringQueryFacade`: Check if a transaction is tied to a period or not (`HasLinkedOccurrenceAsync`).

  - `IIdentityDirectory`: I'll let you `Notifications` searching the user's email (`FindEmailAsync`) to send mail without querying the schema `Identity`.

- **Data is recorded (Command Facades)):**

  - `ILedgerCommandFacade` (implemented by `LedgerService`): I'll let you `Recurring`, `Planning` and `Pumi` the execution of the atom in the transaction is currently through `RecordManualEntryInTransactionAsync`, `AssignGoalInTransactionAsync`, `AdjustManualGoalExpenseInTransactionAsync` and `ResumeUnreconciledBalancesFromAsync`.

  - `IPlanningCommandFacade`: Allows for recording deductions from the savings target (`ApplyGoalExpenseInTransactionAsync`).

  - `INotificationPublisher` (`NotificationService`): Provided `PublishAsync`, `PublishBatchAsync` (processed multiple packages of the same message `userId` in one lock `AdvisoryLockNamespaces.Notification`), `ResolveAsync` and `ResolveManyAsync` (closing series of notices by list `targetIds` in a transaction and once hold the key) to create a new or close notification immediately in the current transaction.

### 4.2. Communication through Events in the same process (`InProcessIntegrationEventBus`)

When a change in Module A entails many side effects in other modules (which Module A does not need to know who is listening), Module A simply calls `_eventBus.Publish(new SomeEvent(...))`.

_(Note: The system **no message queue outside** and **no need for the Outbox** it's on this floor because every event is in a hierarchy `Queue` it's in RAM and running right now **in the end 1 Database Transaction** before commit — if there's an error, it'll roll back all the way)._

The whole board **Integration Events** existing in the system:

| Integration Event            | Published modules)   | Module nghe (Handle)                                                                  | Processing system                                                                                                                                                          |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FinancialStateChangedEvent` | `Ledger`, `Planning` | `Planning` (`FinancialNotificationEventHandler`)                                      | Reassess the budget status (nearly exhausted, over-allocated, missing allocation) and call `INotificationPublisher` to broadcast/broadcast the corresponding notification. |
| `PurposeWalletPausedEvent`   | `Ledger`             | `Planning` (`ReclaimAllocationOnPurposePausedHandler`)                                | When the purpose wallet is suspended, recover the unspent portion of the current budget.                                                                                   |
| `SourceWalletArchivedEvent`  | `Ledger`             | `Planning` (`RebalanceOnSourceArchive`) & `Recurring` (`ClearArchivedScheduleSource`) | Balance the budget if the source wallet is stored and the balance is brought in; remove the source link to that wallet from the regular calendar.                          |
| `LedgerEntryRemovedEvent`    | `Ledger`             | `Recurring` (`UnlinkOccurrenceOnEntryRemovedHandler`)                                 | When the transaction is soft deleted, it automatically deletes the link in periodic time (`Occurrence`) correspondingly so that the user can reconfirm.                    |

_(Anti-replicating system with `HashSet` it's a series of events that are running the same way 1 times, while supporting the event chain)._

### 4.3. Shared transaction (`ScopedDatabaseSession` + `PostgresUnitOfWork`)

**Calculation is made:** 6 the module has **6 `DbContext` separately** and **6 specific schemes** in the same database `pumo` (each module manages the board itself `__EFMigrationsHistory` my own). How do you know when `Recurring` ghi 1 transaction to `Ledger`, I got it `Ledger` the event to `Planning` get in and call back to `Notifications` via `INotificationPublisher`, **all the same success or the same Rollback if there's a mistake on the final step?**

Pumo solves by a set of 3 in `Pumo.BuildingBlocks.Infrastructure`:

1. **`ScopedDatabaseSession` (Share the connection as needed, drop it into the pool right after the transaction):** In each scope of the DI (e.g. an HTTP request or a run of the Background Worker), the entire `DbContext` (they're all heirs `ModuleDbContext`) common use `DbConnection` do `ScopedDatabaseSession` management. The connection is only opened when needed and returned to the connection pool as soon as the transaction is completed (`Commit` or `Rollback`, with `ChangeTracker.Clear()` when rollback) so that the HTTP outgoing calls after the transaction (such as sending an OTP via Brevo) do not keep the PostgreSQL connection occupied.

2. **Automatically join the Transaction (`Track` & `UseTransaction`):** As soon as one `ModuleDbContext` it's a self-registered, self-registrated, self-sustaining, self-serving, self-reporting device `ScopedDatabaseSession`. The `DbContext` create **before `BEGIN`** transaction will be logged when `PostgresUnitOfWork` open the transaction; the `DbContext` create **after `BEGIN`** also attached to the transaction in effect at the time of registration.

3. **Advisory Lock splits the lock space):** Before changing the balance, budget or common resource, the application service calls `AcquireOwnerLockAsync(userId)` or `AcquireKeyLockAsync(namespaceId, key)`. `AdvisoryLockNamespaces` separate the locked spaces (`Owner = 0`, `Email = 11`, `IdentityLookup = 12`, `ProviderAccount = 13`, `BankConnection = 14`, `Notification = 23`, `WorkerLeader = 91`, `StartupMigration = 97`) to enforce `SELECT pg_advisory_xact_lock(hashtextextended(@key, @ns))`, at the same time `ScopedDatabaseSession.AcquireAdvisoryLockAsync` self-replicating disinfection (`_heldAdvisoryLocks`) the calls are the same key `(namespaceId, key)` in the same transaction.

4. **Pre-commit event dispatch):**

```mermaid
sequenceDiagram
    participant EP as LedgerEndpoints
    participant UC as LedgerService
    participant UoW as PostgresUnitOfWork
    participant DB as ScopedDatabaseSession (PostgreSQL)
    participant Bus as InProcessIntegrationEventBus
    participant Plan as Planning (EventHandler)

    EP->>UC: Record an expense
    UC->>UoW: ExecuteInTransactionAsync(...)
    UoW->>DB: BeginTransactionAsync() (Share across all DbContexts in this scope)
    UC->>UoW: AcquireOwnerLockAsync(userId)
    UoW->>DB: pg_advisory_xact_lock(userId)
    UC->>DB: Save the entry in the Ledger schema (SaveChangesAsync)
    UC->>Bus: Publish(FinancialStateChangedEvent)
    Note over Bus: Queue the event for later dispatch
    UC-->>UoW: Finish the operation
    UoW->>Bus: DispatchPendingAsync() (before commit)
    Bus->>Plan: HandleAsync(FinancialStateChangedEvent)
    Plan->>DB: Recalculate the budget and call INotificationPublisher in the same transaction
    UoW->>DB: CommitAsync() (Release the advisory lock)
    Note over UoW,DB: On failure, clear the queue and roll back the transaction
```

### 4.4. Communication between `Pumo.Api` and `Pumo.XePay` (Signed Webhook)

When there is a balance sheet fluctuation that occurs on the counterparty bank `Pumo.XePay` (`POST /institutions/operations`):

1. `SimulatedBank` save the transaction to DB `xepay` (the table `movements` with `sent_at = NULL`) to wait for delivery).

2. `WebhookDispatcher` (`BackgroundService`) take the movements to the sending order to process continuously (when there is no move to the order, it waits **1 seconds** then check again). With each movement, the dispatcher serializes to JSON, and then uses the key **`XePay:WebhookKey`** (it's the same for both 2 service) to sign **HMAC-SHA256** attached to the header `X-XePay-Signature`.

3. `WebhookDispatcher` send them `POST http://127.0.0.1:3001/api/v1/xepay/webhook`.

4. Endpoint `ReceiveWebhookAsync` in `XePayEndpoints.cs` HMAC signature authentication by comparing the time constant (false signature returned) `401`), I'll call you `BankSynchronization.ApplyXePayWebhookJsonAsync(...)` (authorized down `ApplyMovementAsync(...)`) to process the transaction into `Ledger` in the unclassified state and broadcast the event update balance + notification), then return **`HTTP 204 No Content`**. Please note: `204` confirmation of successful request processing, **even when `Ledger` ignore the fluctuations** because there's no linked wallet, the volatility has been entered before, or happened before or right before the link mark.

5. `WebhookDispatcher` check the return status code: if `2xx` (`204`), `SimulatedBank` updated `sent_at = now()` to the single key; if the network error or receipt `4xx`/`5xx`, it's a date `next_attempt_at = now() + 5s` to retry automatically until it succeeds.

### 4.5. Pumi integration, Gemini OCR and financial queries

When a user submits a query/description of a transaction (`POST /api/v1/pumi/drafts/text`, `POST /api/v1/pumi/assistant/query`), comparing the two periods (`POST /api/v1/pumi/assistant/compare`), or receipt image PNG/JPEG ≤ 5 MB (`POST /api/v1/pumi/drafts/receipt`) get on the assistant `Pumi`:

1. `PumiEndpoints` applying the rate limit `"pumi-ai"` (`12 lượt/phút/người dùng` on Production), check the size/magic bytes of the image (return `400`/`413` if not valid, configure the test `IReceiptRecognizer` (returns `503` if you haven't turned on Gemini yet, cover the network error filterHTTP/timeout from Gemini to `502 Bad Gateway`. Then the request passes `DraftWorkflow` or `PumiAssistantService` to check the general day limits (`15 lượt/ngày` per user in total `drafts` and `interactions`) and antibacterial `RequestId` **before** open the transaction record DB.

2. Application level calls through abstract portals **`IPumiTextRecognizer`**, **`IReceiptRecognizer`** and **`IPumiAssistantAi`** (Strategy/Adapter Pattern):

   - **When not ordered `Pumi:GeminiKey`:** `PumiModule` registered **`LocalHeuristicTextRecognizer`** for `IPumiTextRecognizer`, there is `IPumiAssistantAi` leave it empty (`null`) to `PumiAssistantService` the routing/heuristic analysis runs locally in `Pumo.Api`; endpoint `/drafts/receipt` returns `503` (in sandbox mode FE with local sample image receipt).

   - With `Pumi:GeminiKey` and `Pumi:GeminiModel` configured, `PumiModule` registers **`GeminiRecognizer`** for 3 ports (`IPumiTextRecognizer`, `IReceiptRecognizer` and `IPumiAssistantAi`). Requests specify `responseMimeType = "application/json"` and a `responseSchema`. The backend computes balances, income, spending, period comparisons and budget limits from `ILedgerQueryFacade` and `IPlanningQueryFacade`.

3. The transaction identification results are saved as draft (`Draft`) trong schema `pumi` (only the receipt image has a validity deadline of 24 hours `ExpiresAt`; indefinite text bar and long-term unsaved original image on the server), and the query/comparison/recommendation is recorded on the table `pumi.interactions` to generate the date limit and resist repeated sending `RequestId`.

4. When the user clicks Confirm (`PUT /api/v1/pumi/drafts/{id}/confirmation`), `DraftWorkflow` open `PostgresUnitOfWork` and call the synchronizer to `ILedgerCommandFacade` (record the actual transaction `Ledger`) + `IPlanningCommandFacade` (if you set a savings target, then mark the draft as completed at the end 1 Transaction. If you don't use it, the user canceles the flash drive `POST /api/v1/pumi/drafts/{id}/cancel`.

### 4.6. Background notifications and email delivery (`Notifications` outbox and worker)

Module `Notifications` owned schema `notifications` it's all about 3 the table (`notifications`, `notification_preferences`, `email_deliveries`), support 13 types of warnings (`upcoming`, `due`, `overdue`, `budget-near`, `budget-exceeded`, `allocation-shortfall`, `funds-shortfall`, `sync-error`, `unclassified`, `password-changed`, `new-device`, `forecast-overspend`, `runway-low`). Two types of forecasts are only generated when turned on `Pumi__ForecastNotices`.

**Email qua Brevo HTTPS & OTP.** `BrevoEmailSender` call me directly `POST https://api.brevo.com/v3/smtp/email` through HTTPS port 443 (avoid being blocked by cloud hosts from SMTP ports) when there is `Notifications__Email__ApiKey` and `Notifications__Email__From`. This adapter serves the entire back-end notification queue (`EmailDeliveryWorker`) and the OTP sending stream `Identity` via `BrevoOtpEmailSender` (`apps/Startup/BrevoOtpEmailSender.cs`, timeout 10 seconds running out of DB transaction; if you send a failure, `VerificationService` delete the OTP test record that you created and returned `503`).

**The signal processing stream and the worker running underground:**

1. **The same transaction):** Other modules (`Planning`, `Ledger`, `Recurring`, `Identity`) I'll call you `INotificationPublisher.PublishAsync(...)` or `PublishBatchAsync(...)`. Unique index system `(UserId, DeduplicationKey)` to avoid spam with the same warning. If the user has enabled receiving the email for that type of notification, a record `pending` is written directly on the board `email_deliveries` (model **Outbox**).

2. **Self-closing announcement:** When the cause of the warning is resolved (e.g. user has sorted all transaction or reconciliation back to SePay wallet)), `ResolveAsync(...)` automatically set `ConditionActive = false` and then you can send the unsolicited emails to the state `cancelled`.

3. **Background email delivery** — `EmailDeliveryWorker` runs as a `BackgroundService` every **10 seconds** and processes up to 20 emails per batch. `EmailDeliveryProcessor` uses PostgreSQL `FOR UPDATE SKIP LOCKED` with a **2-minute lease** to keep workers from claiming the same message during the lease. `BrevoEmailSender` handles delivery. Retries use exponential backoff, with at most **8 attempts including the first**.

4. **Periodic synthesis scan (`UnclassifiedDigestWorker`):** It's all right `LeaderPeriodicWorker` with the key `"worker:unclassified-digest"`, running each **15 minutes**, open the window scan from **09:00 UTC+7** and use the date key to collect notifications to remind you of unclassified transactions.

5. **Browser updates** — `WorkspaceProvider.tsx` in `apps/web` polls every **8 seconds**. `pollLiveLedger` requests `GET /api/v1/ledger/source-wallets`, `GET /api/v1/ledger/transactions?limit=10&offset=0` and `GET /api/v1/notifications` in parallel. Changes to wallets or recent transactions trigger a ledger refresh. Notifications can update in place. Polling pauses while the tab is hidden and resumes with an immediate refresh on `focus` or `visibilitychange`.

## 5. The life cycle of an HTTP Request in `Pumo.Api`

All requests are in `apps/Program.cs` they all go through a fixed middleware pipeline 6 step by step:

1. **`UsePumoSecurityHeaders` (`SecurityHeadersExtensions` + `ProxyAndRateLimitExtensions`):** Run `UseForwardedHeaders` with `ForwardLimit = 1` (`Security:ForwardLimit`), the default internal network band/CGNAT includes `100.64.0.0/10` (Azure Container Apps Envoy / Render / Docker), which is the option to enable the Cloudflare band (`Security:TrustCloudflareProxies`) and `Security:KnownProxyNetworks` / `Security:ReplaceDefaultProxyNetworks`. Connect the OWASP headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`), `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` for `/api/*` and `/health*`, `Cache-Control: no-store` for `/api/v1/identity/*` (except for `GET`/`HEAD` `/api/v1/identity/profile/avatar`, which uses `Cache-Control: private, max-age=0, must-revalidate` with `ETag`) and `/api/v1/mod/*`, with HSTS outside Development via HTTPS. The CSP of the web is in `apps/web/public/_headers` (staging) and `staticwebapp.config.json` (production): `connect-src` it's just the website itself, the right API, and Google Sign-In. When changing the API address, edit the file accordingly; the workflow deployment stops if the CSP lacks the API address it is using.

2. **`UsePumoExceptionHandling` (Global Exception Boundary):** Automatically standardizes exception and protocol error codes into HTTP response `ProblemDetails`:
   - `BadHttpRequestException` or respond to the empty protocol error → **HTTP 400** (JSON/body not valid), **HTTP 405** (the wrong way), **HTTP 413** (exceed the permissible size) or **HTTP 415** (invalid `Content-Type`) by the standards `ProblemDetails`.
   - `FluentValidation.ValidationException` → **HTTP 422** the RFC 9457 standard `ValidationProblemDetails` (vietnamese error message).
   - `DomainRuleException` (any error in violation of the rules of business from any module) → **HTTP 422** `ProblemDetails`.
   - `OperationCanceledException` when the client actively closes the connection → **HTTP 499**; other unwanted system errors → **HTTP 500** (`{ "error": "Internal server error" }`).

3. **`UseCors("PumoClients")` (`CorsExtensions`):** Enable the web dev (`localhost:5173`, `4173`), internal LAN network in Development and Domain Names `Cors:AllowedOrigins`, at the same time, expose the header `X-Pumo-Device`.

4. **`UseAuthentication()` (check it out JWT it's just the CPU):** The HMAC-SHA256 signature is authenticated, `ValidIssuer` / `ValidAudience = "Pumo"`, term of use (`RequireExpirationTime = true`, `RequireSignedTokens = true`, `ClockSkew = TimeSpan.Zero`) and claim format `sub`, `sid`, `role` on the CPU without a PostgreSQL query.

   On the top `pumo.uk` and `mod.pumo.uk`, web call `api.pumo.uk`. On the top `staging.pumo.uk` and `mod.staging.pumo.uk`, web call `api-staging.pumo.uk`. Each portal uses its own cookie, with its own precursor `__Host-`, the properties `Secure`, `HttpOnly`, `SameSite=Strict` and the trail `/`. API checks the host and origin pairs, same header `X-Pumo-Session` the signing of the session. The web only saves session codes and deadlines to sync tabs. This code does not authorize. When you re-download to the old JWT, the web calls `POST /api/v1/identity/session-cookie` to switch shifts while keeping the original deadline. Install session withdrawal on the server and delete the cookie. The old Bearer clients, local environments and the old Pages domain name still use the old contract. When changing addresses API, I need to update the CORS, CSP and origin pairs on the web simultaneously API.

5. **`UseRateLimiter()` (`ProxyAndRateLimitExtensions`):** Fixed window 1 minutes of memory (`10.000` bucket for authentication, separate `2.048` bucket for fallback IP guest/no JWT and IPv6 cluster following `/48`), running **after** validate the JWT CPU (so that the policy according to the account partitioning is correct according to `sub`) and **before** DB session check (for storm request to be blocked) `429` not touching PostgreSQL) with **6 policy** it's working: `"auth"` (`10`IP on Production for public authentication and `PUT /api/v1/identity/password`), `"authenticated-api"` (`600`- What`sub` for the validated endpoint of the business), `"pumi-ai"` (`12`- What`sub`), `"avatar-read"` (`60`- What`sub`), `"avatar-write"` (`10`- What`sub`) and `"sepay-webhook"` (`120`- What`ip + userId`, separate the missing basket `Apikey` and limits `512` `userId` the difference is minutes, IP, pay `429` with `Retry-After: 60` (`OnRejected` the session is valid before the maximum score `5` the turn is blocked `429`- What`sub` into the inspection log). In addition to Development, when SePay is turned on the system is required to separate `SePay:TokenEncryptionKey` other `SePay:ClientSecret` (fail-fast when booted).

6. **Session validation and authorization** — `UsePumoSessionValidation()` and `UseAuthorization()` precede the Minimal API handler (`*Endpoints.cs`). Only endpoints with `IAuthorizeData` and no `IAllowAnonymous` query `identity.sessions` through `SessionService.IsActiveAsync`. Login performs a constant-time password check first. Incorrect passwords return `401`, including during a 15-minute lockout. A correct password during the 15-minute lock after 5 consecutive failed attempts for a `User` returns `422`. Only active `User` accounts can reset passwords by OTP. `/password/reset/request` returns `204` uniformly. The service clears `PendingPasswordHash` and `PendingName` on consumption, invalidation or the 3rd incorrect attempt. Handlers identify the caller through `RequestOwner.GetId(principal)` and `RequestOwner.GetSessionId(principal)`. After a successful `2xx` mutation, `ActivityLog.TryRecordBusinessMutationAsync` records qualifying user actions in `identity.user_activities`.

## 6. Frontend architecture (`apps/web`) — Ports & Adapters + Multiplatform

Frontend organizes the main data stream passing through `WorkspaceProvider` according to the pattern **Ports & Adapters (Hexagonal Architecture)** combine the Pumi common language:

```text
UI Components (src/features/*)
       │
       ├──► (Main flow) WorkspaceProvider (src/app/WorkspaceProvider.tsx)
       │          │
       │          ▼
       │    WorkspaceGateway [PORT] (src/app/ports/workspace-gateway.ts)
       │          ├──► HttpWorkspaceGateway [ADAPTER]  ──► Call Pumo.Api + workspace-assembler.ts
       │          └──► LocalSandboxGateway  [ADAPTER]  ──► Use local demo data without a backend
       │
       └──► (Assistant flow) PumiChatProvider (usePumiChat) + PumiConversation.tsx
                  ├──► PumiPage.tsx (full page) & PumiLauncher.tsx + PumiChatPanel.tsx (floating chat button and panel)
                  └──► CameraCapture.tsx + CapturePreview.tsx ──► Call pumi-api.ts (API mode) or Sandbox
```

- **Combining module data** — `adapters/http/` has one client per module (`identity-api.ts`, `ledger-api.ts`, `planning-api.ts`, `recurring-api.ts`, `notifications-api.ts`, `pumi-api.ts`). The app loads the Identity profile first and synchronizes the avatar cache. `AvatarDialog.tsx`, `avatar-crop.ts` and `avatar-cache.ts` handle cropping to `256×256` and compression to `<= 128 KiB` in both modes. `workspace-assembler.ts` merges data from 4 modules, Ledger, Planning, Recurring and Notifications. `ReportsPage.tsx` also calls `GET /api/v1/ledger/report` once history reaches 5,000 rows.

- **Pumi assistant with multiple touch points (`PumiChatProvider`):** Common use `PumiConversation.tsx` for the full screen (`PumiPage.tsx`), the floating chat frame pulls off (`PumiLauncher.tsx` + `PumiChatPanel.tsx`: non-modal on the desktop, `<dialog>` full screen on mobile) and billboard (`CameraCapture.tsx`, `CapturePreview.tsx`).

- **Sandbox mode & Hardware lock demo tool (`demo-tools.ts`):** Enables the entire application experience on the browser without the need for Backend; specifically the fixing/debugger loading tools (`?demoTools=1`) it's locked in `resolveDemoTools(!apiMode, ...)` (`src/app/platform/demo-tools.ts`), absolutely not displayed in API mode.

- **Web and Mobile Web Platform (PWA)):** Class `src/app/platform/` (`runtime.ts`, `session-storage.ts`, `sepay-oauth.ts`, `device-label.ts`) support for desktop, mobile and standalone PWA browsers.

## 7. Directory structure & Code reading path

```text
Pumo/
├── .github/workflows/               # CI/CD (docs-check, ci, deploy-staging, deploy-prod, build-reports)
├── Pumo.slnx                        # .NET backend solution
├── Dockerfile                       # Multi-stage .NET 10 Docker build (Azure Container Apps / Render / Container Host)
├── apphost.cs                       # .NET Aspire AppHost for API, web and PostgreSQL (local or hosted)
├── apps/
│   ├── Program.cs & Pumo.Api.csproj # Backend entry point and composition root
│   ├── Startup/                     # Migrations + Leader Lock, CORS, Proxy/RateLimit, Security Headers, Brevo OTP
│   ├── building-blocks/             # Core infrastructure (UnitOfWork, EventBus, DbSession, LeaderLock, RequestOwner)
│   ├── shared/Pumo.Shared/          # Shared Kernel (AccountRoleNames, BusinessCalendar, InputRules)
│   ├── modules/                     # 6 business modules (Identity, Ledger, Planning, Recurring, Notifications, Pumi)
│   └── web/                         # Frontend React + Vite + PWA (Web / Mobile Web)
└── tests/
    ├── api/                         # .NET 10 domain tests, ArchitectureFitnessTests and PostgreSQL 18 integration tests
    ├── e2e/                         # Sandbox Playwright E2E tests (desktop, mobile and layout stability)
    └── e2e-api/                     # API mode Playwright E2E tests via Vite proxy and mock HTTP server
```

**Suggested reading order for new contributors**

1. **`apphost.cs`, `apps/Program.cs` & `apps/Startup/`** — Understand how the entire system is assembled, run the migration with the leader lock, configure the security and launch.

2. **`apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/`** — Read it `ScopedDatabaseSession.cs`, `PostgresUnitOfWork.cs`, `InProcessIntegrationEventBus.cs`, `PostgresWorkerLeaderLock.cs` and `LeaderPeriodicWorker.cs` to capture the transaction mechanism by DI scope, event bus and multi-copy worker coordination.

3. **`tests/api/ArchitectureFitnessTests.cs`** — See the architectural laws being protected automatically.

4. **Read it all 1 small module (`Notifications` or `Pumi`)** in the direction: `Endpoints -> Application Services (*Service / *Workflow / *UseCases) -> Entities -> Infrastructure`.

5. **Read the core pairs `Ledger` & `Planning`** — See how facades, integration events and background workers interact in real life.

6. **[XePay on the prototype branch](https://github.com/KimHuu2486/Pumo/tree/0218245/apps/xepay)** — See how to simulate the HMAC webhook bank and signature mechanism.

## 8. Environment setup, testing and deployment

Run `pnpm install --frozen-lockfile` I got it `pnpm dev` in the original folder. Open [web sandbox](http://127.0.0.1:5173/Pumo/) or [Scalar](http://127.0.0.1:3001/scalar/v1). The ports and override variables are described in [The original README](../../README.md).

To send an OTP/real message through **Brevo HTTPS API** (port 443), located `Notifications__Email__ApiKey` and `Notifications__Email__From` in the shell or user-secrets of `apps/Pumo.Api.csproj`. When configured `ConnectionStrings__Pumo` point to the PostgreSQL cloud through the transaction pooler (port) `6543` / `pgbouncer=true`), I need to order more `ConnectionStrings__PumoDirect` pointing directly to the PostgreSQL port (`5432` or session pooler) if it's turned on `Database__MigrateOnStartup=true` or run them `LeaderPeriodicWorker` outside of development to keep the session locks and run the EF Core migration safe. See the details inside [environment variable in README](../../README.md).

### Build & test command

```bash
# Build the .NET backend, Aspire AppHost and Vite frontend
pnpm build

# Run architecture, domain and PostgreSQL 18 integration tests (.NET)
pnpm test:api

# Test the frontend (Vitest) and reporting tools (Python)
pnpm test
pnpm test:python

# Run Playwright E2E in Sandbox and API modes
pnpm test:e2e
pnpm test:e2e:api

# Check formatting, JSDoc, XML comments and documentation links
pnpm format:check
pnpm docs:check
```

### CI/CD and cloud deployment (`.github/workflows/`)

- **The document portal (`docs-check.yml` — Documentation checks):** Run `pnpm format:check`, `pnpm docs:check` and `pnpm test:python` over all the changes in the documentation and the source code.
- **The security scan is still (`codeql.yml` — CodeQL SAST):** Automated security analysis `csharp`, `javascript-typescript` and `python` on PR`push` into `main` and on a weekly schedule.
- **Port of application (`ci.yml` — Application checks):** Ignore the changes in the documents (`paths-ignore`: `docs/**`, `submissions/**`, `references/**`, `**/*.md`) and use the job `changes` to run **Fast CI 2 mode** in the modified file range: only activate the frontend group (`web-quality` the zero-leak scan `PumoDemo!2026`/`PumoMod!2026` + `e2e-browser`) or backend group (`dotnet-api-postgres` on PostgreSQL 18 is required `notExecuted = 0` + `docker-build` cache `type=gha`) when that decay changes, it synthesizes at the gate `application`. At the foot of the E2E Sandbox (`2 workers` the runner's joint 2 vCPU), PR/`push` I usually run `91` the functional ca `desktop-chromium` with `54` ca `pnpm test:e2e:api`, there's a full matrix `191` the desktop + mobile run is activated `workflow_dispatch` (`full_e2e: true`) and `deploy-prod.yml` (`workflow_call`).
- **Staging deployment (`deploy-staging.yml`):** Automatically activate through `workflow_run` when `Application checks` on the branch `main` successfully completed; packaging and pushing the image unchanged `ghcr.io/<owner>/pumo-api:staging-<sha>` (`target: pumi-staging`, running together `.NET 10` and loopback Python Pumi Agent, attached `BUILD_COMMIT`), call the Render Deploy Hook, check it out `https://api-staging.pumo.uk/health/ready` the joint `commit`, and then build and deploy the Web **Cloudflare Pages** (`https://staging.pumo.uk`, `https://mod.staging.pumo.uk`, keep the fallback `pumo-staging.pages.dev`).
- **Production deployment (`deploy-prod.yml`):** Activate by tag `v*` (or `workflow_dispatch`); running back the whole gate `ci.yml`, azure authentication without passwords **OIDC Managed Identity**, push the immovable image to GHCR (`target: pumi-staging`, running together `.NET 10` and the loopback Python Pumi Agent, which can be turned off quickly `PUMI_COLOCATED=false`, with `BUILD_COMMIT`), the image is running and updated **Azure Container Apps** (`pumo-api-my-std` on Consumption in the region **`malaysiawest`**, resource group `rg-pumo-prod`, the e-mailers `noreply@pumo.uk` and 7 the flag Pumi - It's on, check it out `https://api.pumo.uk/health/ready` the joint `commit` maximum of 150 seconds **automatic rollback of the old image if not reached**, tagging `:prod`, then build the Web and deploy it **Azure Static Web Apps** (`https://pumo.uk`, `https://mod.pumo.uk`).
- **Dependent management (`dependabot.yml`):** Set the cycle `monthly` with `open-pull-requests-limit: 0` (pause the automatic PR open during the stable period) and skip the upgrade `semver-major` for `npm`, `nuget`, `github-actions` and `docker`.

## 9. Production scaling options

On the basis of the already operational integrations on `main`, the following categories can expand further as actual traffic increases:

- **Expanded outsourcing & Realtime:**

  - **Long-term evidence storage & AI reserves for `Pumi`:** Pumi assistant 16 tool running common container through `target: pumi-staging` (`.NET 10` + loopback Python FastAPI/LangGraph) he's been on stage and in production (`v1.4.0`). When enterprises need to store long-term proofs, they can attach Object Storage (S3/R2/Azure Blob) and automatic fallback to the backup model.

  - **Opening up the Open Banking Gateway:** The flow `SePayOAuthClient` + `AesGcmTokenProtector` + `ledger.bank_connections` (`/api/v1/sepay/*`, self-recovery webhook `/heal` and the webhook itself follows `userId`) it's ready for multiple users; you can add an Open Banking provider to Round 64 through the same abstract portal.

  - **Realtime Push:** Added SignalR/SSE to replace the 8-second HTTP Polling cycle on the Web.

  - **Email is operational:** Standardized to **Brevo HTTPS Transactional Email API** (`BrevoEmailSender`, 443) to the sender `Pumo <noreply@pumo.uk>` (authentication DKIM/DMARC) it's on stage and production; it's possible to separate the private API key between two environments when you scale.

- **Security & Anti-Multi-loading (Hardening)):**

  - **Distributed Rate Limiting:** ASP.NET Core Rate Limiter with protected memory ceiling 6 policy group (`"auth"`, `"authenticated-api"`, `"pumi-ai"`, `"avatar-read"`, `"avatar-write"`, `"sepay-webhook"`) in the memory of each process; when you scale multiple replicas on Azure Container Apps, you can add Redis to a shared repository of concentrated counters.

  - **Refresh Token Rotation:** Besides the verification of the live session on `identity.sessions` and sign in to Google OIDC (`Google.Apis.Auth` + `GoogleLoginButton.tsx`), refresh Token rotation mechanism can be added to short-term Access Token combinations.

- **Observability and control):**

  - **OpenTelemetry** (`OpenTelemetryExtensions`: Structured Logs, Metrics, Distributed Traces push through OTLP to the Better Stack and eliminate interference `/health*`) he's been on stage and in production; when the traffic increases, tail-based sampling can be added and trace propagation from the browser to the API.

## 10. How the architecture can evolve as usage grows

Thanks to the Modular Monolith architecture and boundaries `.Contracts` it's been locked tight from the beginning, and Pumo can be upgraded without having to rebuild:

1. **Upgrade to the Job Scheduler system (Hangfire / Quartz.NET)):**

   - The present 5 the background work is running through `BackgroundService` and `LeaderPeriodicWorker` (`PostgresWorkerLeaderLock`) built into each module (`RecurringWorker`, `BudgetPlanWorker`, `ArchiveExpiryWorker`, `EmailDeliveryWorker`, `UnclassifiedDigestWorker`). When you need to manage complex cron calendars or a visual tracking/retry job dashboard interface, you can upgrade to Hangfire or Quartz.NET.

2. **Slowly move the heavy module to the Microservice + Transactional Outbox:**

   - When the number of users increases strongly or needs to scale separate heavy tasks (such as `Pumi` processing AI/OCR or `Notifications` send in a batch email/push), I can pick up the entire folder `apps/modules/<Module>` I went into independent service.

   - One option is to replace `InProcessIntegrationEventBus` with a **transactional outbox and a message broker** (RabbitMQ or Kafka), then replace in-process facade calls with **gRPC or HTTP**. Most `*.Domain` rules can stay intact. Operations that currently share one PostgreSQL transaction, such as Recurring recording a Ledger entry before confirming an occurrence, would need a strategy for partial failure, such as a saga with compensating actions.

3. **Caching & Read Replicas):**

   - It's tight **Redis** cache for requests with little change in readings (user profile, wallet list, monthly aggregated report) and separate Read/Write if the transaction data is in `Ledger` the big one.
