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
    <a href="https://github.com/KimHuu2486/Pumo/releases/latest"><img src="https://img.shields.io/github/v/release/KimHuu2486/Pumo?label=release&color=00583B" alt="Latest Release" /></a>
  </p>
</div>

## 1. What is Pumo?

Pumo separates **where your money is held** (source wallets) from **what it is set aside for** (purpose wallets). One expense reduces both views together so you always know your real cash balance and remaining budget without double counting.

It supports real-time SePay bank sync, periodic budgets, savings goals, recurring schedules, **Telegram** and **Zalo** bots, and **Pumi** (a zero-trust assistant that answers questions and drafts transactions for you to confirm).

![Pumo dashboard showing balances and purposes](../docs/assets/ui-overview.png)

```mermaid
flowchart LR
  S["Cash · 500,000 VND"] --> T["Lunch · 45,000 VND"]
  P["Food · 200,000 VND"] --> T
  T --> A["Cash · 455,000 VND"]
  T --> B["Food · 155,000 VND"]
  A --> U["Unallocated · 300,000 VND"]
  B --> U
```

[Open Pumo Lab](https://lab.pumo.uk) ([guide](../docs/guides/lab.md)) · [Knowledge map (VI)](../docs/README.md) · [HTTP contracts (VI)](../docs/guides/api-contract-guide.md)

## 2. Architecture & five design guarantees

![Pumo architecture](../docs/assets/pumo-architecture.png)

- **Six isolated schemas:** `Identity`, `Ledger`, `Planning`, `Recurring`, `Notifications`, and `Pumi` share PostgreSQL 18 without cross-schema queries, enforced by `ArchitectureFitnessTests.cs`.
- **Atomic cross-module commits:** `ScopedDatabaseSession` shares one `NpgsqlConnection` and one `DbTransaction` with a pre-commit `InProcessIntegrationEventBus` — no 2PC or Saga required.
- **Per-owner serialization:** 9 PostgreSQL Advisory Locks (no Redis), including `#0 Owner` to prevent cross-table write-skew without blocking other users.
- **Explicit idempotency:** `RequestId` plus composite and partial unique indexes across 12 boundaries (Ledger, Planning, Pumi, SePay, Telegram, Zalo, Recurring, ModAlert).
- **Zero-trust AI:** the Python sidecar (`127.0.0.1:8000`) holds zero DB credentials; `.NET 10` verifies every VND figure across 16 allowlisted tools and waits for user confirmation before writing.

See [Architecture guide (VI)](../docs/guides/architecture-guide.md) and [Concurrency & execution (VI)](../docs/guides/concurrency-and-execution.md) for full diagrams and SQL evidence.

## 3. Environments & local development

[Landing](https://about.pumo.uk) · [App](https://pumo.uk) · [Moderator portal](https://mod.pumo.uk) · [Pumo Lab](https://lab.pumo.uk) · [Staging](https://staging.pumo.uk) · [API](https://api.pumo.uk)

Install the .NET 10 SDK, Aspire CLI 17, Node.js 24, and pnpm 12.14.0. Start Docker, then run:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Open [the local app](http://127.0.0.1:5173/Pumo/). The default sandbox stores data locally; set `VITE_PUMO_API_MODE=true` before starting Aspire for API mode. Use test data only.

## 4. Further reading

[Knowledge map (VI)](../docs/README.md) · [Developer handbook (VI)](../docs/guides/README.md) · [Concurrency & execution (VI)](../docs/guides/concurrency-and-execution.md) · [Modules reference (VI)](../docs/guides/modules-reference.md) · [Pumi Agent guide (VI)](../docs/guides/pumi-agent-guide.md) · [Contributing](../CONTRIBUTING.md) · [Course references](https://github.com/KimHuu2486/Pumo/tree/archive/course-references/references)

<details>
<summary>Configuration</summary>

Use [the example environment file](../.env.example) as a reference. A standalone API needs `ConnectionStrings__Pumo` and `Identity__SigningKey`.

| Settings                                                                                                                                  | Purpose                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `Pumi__Agent__Loop`, `Pumi__Agent__Narrate`, `Pumi__Forecast`, `Pumi__ForecastNotices`, `Pumi__Planning`, `Pumi__Streak`, `Pumi__Visuals` | Environment-specific assistant features                       |
| `PUMI_COLOCATED`                                                                                                                          | Enable or disable the colocated agent                         |
| `Pumi__GeminiKey`, `Pumi__GeminiModel`                                                                                                    | Gemini configuration for chat and receipts                    |
| `SePay__ClientId`, `SePay__ClientSecret`, `SePay__PublicWebhookBaseUrl`                                                                   | SePay OAuth and webhook integration                           |
| `Notifications__Email__ApiKey`, `__From`, `__FromName`, `__BaseUrl`                                                                       | Brevo delivery settings                                       |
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
| `pnpm test:e2e`, `pnpm test:e2e:api`       | Run browser tests against sandbox and API mock         |
| `pnpm format:check`, `pnpm docs:check`     | Check formatting, documentation and links              |
| `pnpm report:build`, `pnpm submission:zip` | Preview a report or create a submission package        |

See the [submission guide](../docs/guides/submission-guide.md).

</details>
