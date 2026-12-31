[Tiếng Việt](../README.md) · **English**

<div align="center">
  <img src="../apps/web/public/icons/pumo-icon.svg" alt="Pumo logo" width="84" height="84" />
  <h1>Pumo</h1>
  <p>
    Track where your money is held and what you plan to spend it on. Sync bank transactions with SePay and review Pumi’s suggestions before posting.<br />
    <code>.NET 10 Modular Monolith</code> · <code>React 19 PWA</code> · <code>Python 3.12 LangGraph</code> · <code>PostgreSQL 18</code>
  </p>
  <p>
    <a href="https://about.pumo.uk">Landing Page</a> ·
    <a href="https://pumo.uk">App</a> ·
    <a href="https://mod.pumo.uk">Mod Portal</a> ·
    <a href="https://lab.pumo.uk">Pumo Lab</a> ·
    <a href="https://staging.pumo.uk">Staging</a> ·
    <a href="https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0">Release v1.4.0</a> ·
    <a href="../AGENTS.md">AGENTS.md</a>
  </p>
  <p>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/pumi-agent.yml/badge.svg" alt="Pumi Agent CI" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/codeql.yml/badge.svg" alt="CodeQL SAST" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml"><img src="https://github.com/KimHuu2486/Pumo/actions/workflows/docs-check.yml/badge.svg" alt="Docs Check" /></a>
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

## 1. What is Pumo?

**Where is my money, and what have I set it aside for?** Pumo tracks both answers without counting the same funds twice. A source wallet represents cash or a bank balance. A purpose wallet records how much of that money you intend to spend on a category.

Pumo syncs bank transactions through SePay, tracks budgets and savings goals, and reminds you about recurring payments. Pumi can answer questions about your finances and prepare draft transactions. You decide whether to record them.

![Pumo dashboard showing balances and purposes](../docs/assets/ui-overview.png)

**Pumo Tối giản** brings daily spending guidance and quick actions together in a single column. [See the view](../apps/web/src/features/minimal/MinimalView.tsx).

### Follow one expense

Suppose you have 500,000 VND in cash and set aside 200,000 VND for food. A 45,000 VND lunch reduces both balances. The unallocated amount stays at 300,000 VND because the two views describe one expense.

```mermaid
flowchart LR
  S["Cash · 500,000 VND"] --> T["Lunch · 45,000 VND"]
  P["Food · 200,000 VND"] --> T
  T --> A["Cash · 455,000 VND"]
  T --> B["Food · 155,000 VND"]
  A --> U["Unallocated · 300,000 VND"]
  B --> U
```

[Open Pumo Lab](https://lab.pumo.uk) ([guide](../docs/guides/lab.md)) · [Browse the documentation](../docs/README.md) · [Check the HTTP contracts](../docs/guides/api-contract-guide.md)

## 2. System architecture

Pumo runs six modules in one .NET 10 process. Each module owns its PostgreSQL schema. Modules call public contracts and publish events through an in-process event bus.

![Pumo architecture](../docs/assets/pumo-architecture.png)

| Module        | Responsibility                                               |
| ------------- | ------------------------------------------------------------ |
| Identity      | Authentication, sessions, accounts, user and moderator roles |
| Ledger        | Wallets, entries, transfers, bank sync and reconciliation    |
| Planning      | Allocations, budget periods and savings goals                |
| Recurring     | Schedules and occurrences awaiting review                    |
| Notifications | In-app messages, email and delivery preferences              |
| Pumi          | Assistant orchestration, fact checking and drafts            |

The React 19 PWA and the [static landing page](https://about.pumo.uk) have separate deployments. The colocated FastAPI and LangGraph agent listens on loopback at `127.0.0.1:8000`. Operators can disable the agent independently of the .NET API. PostgreSQL 18 coordinates competing writes. The observability integration exports telemetry over OTLP to Better Stack.

## 3. Seven core workflows

### 3.1. Accounts and moderation

Email verification uses accessible HTML + plain-text OTPs sent through Brevo. Users can also sign in through **Google**, **Zalo OAuth 2.0 v4 (+ PKCE)** (with an optional HTTPS VN egress relay header to bypass regional `-501` blocks) and **Telegram Login** (desktop popup and mobile/iOS PWA same-tab redirect, isolated per `flow` UUID). The web application and moderator portal have separate session cookies. Changing a password revokes sessions. Moderators can review alerts, inspect activity and lock or unlock accounts. Moderation logs mask personal identifiers.

### 3.2. Source wallets and purpose wallets

Income increases available funds. Allocating money assigns part of that balance to a budget or goal. An expense reduces the source balance and the relevant allocation. An internal transfer records two offsetting entries and leaves total assets unchanged.

### 3.3. Bank sync and reconciliation

Users link their own SePay account through OAuth 2.0. A webhook delivers bank events for that connection. Pumo checks the event identity and records eligible movements for classification. Users can match related entries to avoid counting transfers as income or expenses.

### 3.4. Budgets and savings goals

A budget period sets the dates and spending limits to track. Allocating funds changes their purpose. Saving for a goal reserves some of the same assets. Users can move money back out of a goal or record spending against it.

### 3.5. Recurring transactions and reminders

A schedule creates occurrences. Users can confirm a manual payment, match a synced transaction or skip an occurrence. Notification settings control in-app, Brevo email, and proactive **Telegram / Zalo** bot alerts (`IEnumerable<INotificationBotDispatcher>` with a shared 8-second batch deadline; Zalo alerts are opt-in by default). A reminder alone does not change a balance.

### 3.6. Pumi assistant

The assistant receives a question, a transaction description in Vietnamese or a receipt image through the Web PWA, **Telegram Bot** (1-1 inline confirmations, zero-quota `/sodu` and `/ngansach`, plus group `/chia` and `/congno` with payer-only settlement/cancel buttons) or **Zalo Bot Platform** (`/ketnoi`, zero-quota `/sodu` and `/ngansach`, opt-in alerts). Both bots share `BotDelivery` (3-minute lease, transient-only `503` retries) and `BotQuickCommands`. The backend controls access to 16 tool definitions, filtered by feature flags and available services. The loop allows up to three rounds and four calls per round within 8.5 seconds. The backend checks reported figures against retrieved facts and allows one correction attempt.

![Pumi tool calls, verification and confirmation](../docs/assets/pumo-agentic-loop.png)

For a proposed transaction, check the amount and wallets on the draft card before confirming. The model cannot write directly to the ledger.

### 3.7. Reports and period comparisons

Choose two date ranges to compare income, spending pace and category shares. Daily cumulative totals help identify when spending diverged. The budget line is a reference for the selected period and is independent of the actual wallet balance.

## 4. Engineering deep dives

### 4.1. Concurrency and PostgreSQL advisory locks

Two requests can read the same balance before either writes. Two replicas can also start a scheduled task at once. Pumo separates these cases into [nine lock namespaces](../apps/building-blocks/Pumo.BuildingBlocks.Abstractions/AdvisoryLockNamespaces.cs).

| Namespace          | Scope                        | Conflict it prevents                                         |
| ------------------ | ---------------------------- | ------------------------------------------------------------ |
| `Owner`            | Financial data for one owner | Concurrent balance and allocation updates                    |
| `Email`            | Email address                | Conflicting registrations, OTP requests and password changes |
| `IdentityLookup`   | Identity lookup              | Duplicate Google account mapping                             |
| `ProviderAccount`  | Provider account             | Linking the same bank account to multiple users              |
| `BankConnection`   | Bank connection              | Overlapping token refreshes and webhook registrations        |
| `Notification`     | Notification                 | Duplicate delivery or conflicting preference updates         |
| `ModAlert`         | Moderator alert              | Duplicate security alerts                                    |
| `WorkerLeader`     | Background job               | Multiple replicas processing the same sweep                  |
| `StartupMigration` | Schema migration             | Concurrent migrations during rollout                         |

Business locks end with their transaction. Workers and startup migrations use session locks on dedicated connections. When using a transaction pooler, check `ConnectionStrings__PumoDirect` in the [operations guide](../docs/guides/architecture-guide.md). Locking near the data avoids a separate coordination service, but long transactions increase wait times.

### 4.2. SePay webhook delivery

![SePay event deduplication and reconciliation](../docs/assets/pumo-sepay-webhook.png)

Locks serialize competing work, event identifiers prevent duplicate processing, and the database transaction commits or rolls back the related changes together.

### 4.3. Trust boundaries for Pumi

![Pumi request and draft confirmation sequence](../docs/assets/pumo-zero-trust-sequence.png)

Only the API calls the agent. The API authenticates the owner, validates arguments, runs permitted tools and verifies numbers. Drafts require an explicit user action. [Review the tool catalog and limits](../docs/guides/pumi-agent-guide.md).

### 4.4. Production trade-offs

| Choice                  | Benefit                           | Cost                                        |
| ----------------------- | --------------------------------- | ------------------------------------------- |
| Modular monolith        | One deployment and local calls    | Modules scale together                      |
| PostgreSQL coordination | Locks share the database boundary | Slow writes can delay competing requests    |
| Colocated agent         | Private loopback calls            | The API and agent share container resources |

## 5. Data model and consistency

![Account, source wallet, purpose wallet and related data](../docs/assets/pumo-data-model.png)

The diagram omits supporting tables and physical foreign keys. `Account` defines ownership. `SourceWallet` represents actual funds and `PurposeWallet` records their intended use. `BudgetPeriod` sets the reporting window. `Transaction` records a movement. `RecurringSchedule` generates occurrences and `SavingsGoal` tracks reserved funds.

1. Allocating 3,000,000 VND of a 10,000,000 VND balance leaves total assets at 10,000,000 VND.
2. Moving 500,000 VND from a bank to cash produces entries of −500,000 and +500,000 VND.
3. Related ledger writes commit together or roll back together.
4. Unallocated funds equal actual balances less allocations and savings reserves.

## 6. Technology and repository layout

| Location                                        | Stack and purpose                                            |
| ----------------------------------------------- | ------------------------------------------------------------ |
| [apps/modules](../apps/modules)                 | .NET 10, ASP.NET Core and EF Core business modules           |
| [apps/building-blocks](../apps/building-blocks) | Shared transaction, lock, event and worker infrastructure    |
| [apps/shared](../apps/shared)                   | Shared types and conventions                                 |
| [apps/web](../apps/web)                         | React 19, TypeScript, Vite 8 and Tailwind CSS 4              |
| [apps/landing](../apps/landing)                 | Static product page                                          |
| [Pumi Agent](../apps/pumi-agent/README.md)      | Python 3.12, FastAPI, LangGraph and the internal v1 contract |
| [Documentation](../docs/README.md)              | Guides, diagrams and course reports                          |
| [Scripts](../scripts/README.md)                 | Local development, API mocks, reports and packaging          |
| [Tests](../tests)                               | API, browser, evaluation and live integration tests          |

### Workflow and deployment

![Human review, AI assistance and CI/CD](../docs/assets/pumo-ai-workflow.png)

GitHub Actions runs **9 workflows** and selects checks by changed paths. Documentation has its own checks. Application CI runs parallel 2-shard Sandbox and 2-shard API Playwright jobs inside the MCR container pinned from `package.json`, Docker GHA cache (`mode=max`), and writes `$GITHUB_STEP_SUMMARY` tables. Staging builds the Web bundle in parallel with the Render API deploy and publishes to Cloudflare Pages after `/health/ready` passes. The landing page (`about.pumo.uk`) and [Lab](https://lab.pumo.uk) ([`deploy-lab.yml`](../.github/workflows/deploy-lab.yml)) have independent Pages workflows. A release tag matching `v*` or a manual production run passes `full_e2e: true` explicitly to run the full desktop + mobile matrix before Azure deployment. Manual `web-only` skips API deployment. The course report preview runs on demand.

## 7. Environments and local development

[Landing](https://about.pumo.uk) · [App](https://pumo.uk) · [Moderator portal](https://mod.pumo.uk) · [Pumo Lab](https://lab.pumo.uk) · [Staging](https://staging.pumo.uk) · [API](https://api.pumo.uk)

Install the .NET 10 SDK, Aspire CLI 17, Node.js 24 and pnpm 12.14.0. Start Docker, then run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Open [the local app](http://127.0.0.1:5173/Pumo/). The default sandbox stores data in the browser. For local API mode, set `VITE_PUMO_API_MODE=true` before starting Aspire. Use test data only.

## 8. Further reading

[Developer handbook](../docs/guides/README.md) · [Knowledge map (VI)](../docs/README.md) · [Concurrency & execution (VI)](../docs/guides/concurrency-and-execution.md) · [Requirements matrix (VI)](../docs/traceability/requirements-traceability-matrix.md) · [Contributing](../CONTRIBUTING.md) · [Course references](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references)

<details>
<summary>Configuration</summary>

Use [the example environment file](../.env.example) as a reference. A standalone API needs `ConnectionStrings__Pumo` and `Identity__SigningKey`.

| Settings                                                                                                                                  | Purpose                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | Environment-specific assistant features                       |
| `PUMI_COLOCATED`                                                                                                                          | Enable or disable the colocated agent                         |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Gemini configuration for chat and receipts                    |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | SePay OAuth and webhook integration                           |
| `Notifications__Email__ApiKey`, `Notifications__Email__From`, `Notifications__Email__FromName`, `Notifications__Email__BaseUrl`           | Brevo delivery settings                                       |
| `Identity__GoogleClientId`                                                                                                                | Google sign-in                                                |
| `Identity__Zalo__AppId`, `__AppSecret`, `__AllowedRedirectUris`, `__OAuthBaseUrl`, `__GraphBaseUrl`, `__GraphProxySecret`                 | Zalo OAuth 2.0 v4 (+ PKCE) and optional VN egress relay       |
| `Identity__Telegram__BotToken`, `__BotUsername`                                                                                           | Telegram Login (desktop popup / mobile redirect)              |
| `Pumi__ZaloBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                                | Zalo Bot Platform (`/ketnoi`, `/sodu`, `/ngansach`, alerts)   |
| `Pumi__TelegramBot__Token`, `__WebhookSecret`, `__BotUsername`, `__ApiBaseUrl`                                                            | Telegram Bot (1-1 drafts, quick commands, alerts, groups)     |
| `VITE_PUMO_API_MODE`, `VITE_PUMO_API_BASE_URL`, `VITE_BASE_PATH`                                                                          | Public browser settings. Never put secrets in Vite variables. |

</details>

<details>
<summary>Tests and reports</summary>

| Command                                    | Purpose                                                |
| ------------------------------------------ | ------------------------------------------------------ |
| `pnpm lint`, `pnpm typecheck`              | Check code style and TypeScript                        |
| `pnpm test`                                | Run web unit and component tests                       |
| `pnpm test:api`                            | Run .NET tests with an isolated PostgreSQL 18 instance |
| `pnpm test:python`                         | Test report and packaging tools                        |
| `pnpm test:e2e`                            | Run browser tests against the sandbox                  |
| `pnpm test:e2e:api`                        | Run API-mode browser tests with the local HTTP mock    |
| `pnpm format:check`, `pnpm docs:check`     | Check formatting, documentation and links              |
| `pnpm report:build`, `pnpm submission:zip` | Preview a report or create a submission package        |

See the [submission guide](../docs/guides/submission-guide.md).

</details>
