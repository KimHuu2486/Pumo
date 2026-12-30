[Tiếng Việt](../../../docs/guides/pumi-agent-guide.md) · **English**

# Pumi Agent architecture and operations

This guide covers the **Pumi Agent** architecture, tool permissions, fact checking, conversation memory, time limits and feature flags.

## Architecture overview

Gemini communicates through the FastAPI and LangGraph service in `apps/pumi-agent`. It can propose read operations and draft an answer. The backend authenticates the caller and enforces the 15-turn daily limit. The `.NET 10` service queries data, performs financial calculations and verifies amounts before displaying the answer.

```mermaid
flowchart LR
    Web["Web / PWA (PumiConversation / PumiChatPanel)"] -->|"POST /api/v1/pumi/assistant/query"| API["PumiAssistantService (.NET 10)"]
    API --> Loop["PumiAgentLoop (TurnLimit 8.5s)"]
    Loop -->|"POST /internal/v1/agent/step"| Agent["apps/pumi-agent (FastAPI + LangGraph)"]
    Agent -->|"generateContent"| Gemini["Google Gemini API"]
    Loop --> Toolbox["PumiToolbox (16 tool definitions)"]
    Toolbox --> Ledger["ILedgerQueryFacade"]
    Toolbox --> Planning["IPlanningQueryFacade"]
    Toolbox --> Recurring["IRecurringQueryFacade"]
    Toolbox --> Sheet["PumiFactSheet ({{id}} verification)"]
    Sheet --> API
```

When `Pumi__Agent__Loop` is disabled or the loop times out, the service falls back to intent classification (`PumiIntentClassifier` and `SanitizeClarifyReason`). The same rules for verifying amounts still apply.

## The 16 tools in `PumiToolbox`

`Definitions` in [PumiToolbox.cs](../../../apps/modules/Pumi/Pumi.Application/PumiToolbox.cs) declares 16 tools. `Available` excludes `plan_spending`, `get_streak` and `get_forecast` when their respective features are disabled. It also excludes `get_upcoming_recurring` if the Recurring service is unavailable.

Tools take the owner identity from the authenticated session’s `PumiToolScope`. No tool accepts a `user_id` or `owner_id` from the model.

| Tool                          | Main parameters                                                                                    | Data source                                                                                    | Availability                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| `get_balances`                | `source_wallet?`                                                                                   | `ILedgerQueryFacade`                                                                           | Always available                   |
| `get_cashflow`                | `from`, `to`, `source_wallet?`, `purpose?`                                                         | `ILedgerQueryFacade`                                                                           | Always available                   |
| `compare_periods`             | `first_from`, `first_to`, `second_from`, `second_to`, `source_wallet?`, `purpose?`                 | `ILedgerQueryFacade`                                                                           | Always available                   |
| `get_budget_status`           | `purpose?`                                                                                         | `IPlanningQueryFacade`                                                                         | Always available                   |
| `get_forecast`                | `purpose?`                                                                                         | `PumiForecastReader`                                                                           | `Pumi__Forecast=true`              |
| `suggest_budget`              | `purpose` (compulsory)                                                                             | `IPlanningQueryFacade`                                                                         | Always available                   |
| `get_goals`                   | `goal?`                                                                                            | `IPlanningQueryFacade`                                                                         | Always available                   |
| `query_transactions`          | `metric`, `group_by`, `from`, `to`, `direction?`, `order?`, `source_wallet?`, `purpose?`           | `ILedgerQueryFacade` (sum of the dates)                                                        | Always available                   |
| `search_transactions`         | `from`, `to`, `keyword?`, `direction?`, `min_amount?`, `max_amount?`, `unclassified_only?`, wallet | `ILedgerQueryFacade.SearchEntriesAsync`                                                        | Always available                   |
| `get_upcoming_recurring`      | `days?` (`1..90`, default `30`)                                                                    | `IRecurringQueryFacade`                                                                        | Khi inject `IRecurringQueryFacade` |
| `check_affordability`         | `amount` (compulsory), `source_wallet?`, `purpose?`                                                | `Ledger` + `Planning` + `Recurring`                                                            | Always available                   |
| `get_spending_anomalies`      | `purpose?`                                                                                         | `ILedgerQueryFacade` (so 3 last month)                                                         | Always available                   |
| `plan_spending`               | `period`, `total?`, `amounts?`, `amount_unit?`, `based_on?`                                        | `PumiBudgetPlanner`                                                                            | `Pumi__Planning=true`              |
| `get_streak`                  | _(no)_                                                                                             | `PumiStreakService`                                                                            | `Pumi__Streak=true`                |
| `open_pending_classification` | `keyword?`                                                                                         | `OpenPendingClassificationAsync` keyword waiting lists for users to check and save themselves. | Always available                   |
| `create_transaction_draft`    | _(no handing over to the torch stream)_                                                            | `PumiTransactionDraftHandler`                                                                  | Always available                   |

## Verifying amounts and validating input

1. **Obligatory references (`PumiFactSheet`):** Any amount, date, percentage or number of days in the model's answer must be code `{{id}}` get the results from the tool. Backend checks the semantic crossword, up/down, spent/back, pre/post and the most recent wallet name before replacing the code with real value.
2. **Anti-prompte injection from user data:** The action `CleanSnippet` remove the controls, downlines and syntax marks (`{}`, `[]`, `<>`, `` ` ``, `*`, `#) from the transaction note and periodic calendar name before entering the model context.
3. **Clear the reason for the question (`SanitizeClarifyReason`):** In the reserve branch `clarify`, pure ASCII/English sequence (e.g. internal meta-description) is replaced by the default Vietnamese instruction and does not attach a meaningless wallet/purpose list when the user only greets or asks for competence.
4. **The response format:** The text-only return model (no link, no markdown) `*`, `#`, `` ` ``) và được phép xuống dòng bằng gạch đầu dòng `- `; frontend dùng `white-space: pre-line` trên `.pumi-bubble > p`.

## Conversational memory and optimum `IsSmallTalk`

- `PumiConversationContext` retains up to 6 turns from the last 7 days for the same `ConversationId`. It replaces numbers in earlier turns with `[số cũ]` so follow-up answers require fresh figures.
- With questions of pure competence (`IsSmallTalk` in `PumiAgentLoop`), backend **leave** prefetch steps `get_budget_status` and `get_forecast` to reduce latency and avoid adding unrelated data to the answer.
- The button **Start a new conversation** call the de-linking API `ConversationId` of previous rounds that remained the same as the 15-round limit and replay idempotent.

## Time budget and flag configuration

| Change the configuration                                   | By default | Scope of application                                                             |
| ---------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------- |
| `Pumi__Agent__BudgetMs`                                    | `4500`     | General budget for `/internal/v1/interpret`, `recognize/text`                    |
| `Pumi__Agent__StepBudgetMs` / `PUMI_STEP_TIMEOUT_MS`       | `9000`     | Private budget for `/internal/v1/agent/step` (`TurnLimit = 8500`)                |
| `Pumi__Agent__ReceiptBudgetMs` / `PUMI_RECEIPT_TIMEOUT_MS` | `10000`    | Private budget for `/internal/v1/recognize/receipt`                              |
| `Pumi__Agent__Loop`                                        | `false`    | Turn the Agentic loop many steps (`PumiAgentLoop`)                               |
| `Pumi__Agent__Narrate`                                     | `false`    | Expressing friendly sample responses (closely limited))                          |
| `Pumi__Forecast`                                           | `false`    | It's closed `get_forecast` and the warning band `PumiInsightStrip`               |
| `Pumi__ForecastNotices`                                    | `false`    | It's closed `PumiForecastWorker` send daily forecast messages                    |
| `Pumi__Visuals`                                            | `false`    | Chart attached to the answer (`PumiVisuals`)                                     |
| `Pumi__Planning`                                           | `false`    | It's closed `plan_spending` suggested budget tables for users to save themselves |
| `Pumi__Streak`                                             | `false`    | It's closed `get_streak` track the recording date sequence                       |

## Staging and Production

The whole thing **Staging** (Render `pumo-api-staging`, `https://api-staging.pumo.uk`) and each other **Production** (Azure Container Apps Consumption `pumo-api-my-std`, `https://api.pumo.uk`, from `v1.4.0`) all of them are Docker targets `target: pumi-staging` (`pumi.combined`) running `.NET 10` and loopback Python Agent in the same container (`0.5Gi` RAM), with full 7 the flag Pumi turn it on (`Loop`, `Narrate`, `Forecast`, `ForecastNotices`, `Planning`, `Streak`, `Visuals`).

If you need to turn on the adapter `.NET` directly without changing the image, set `PUMI_COLOCATED=false` it's on service and restarted.

### Data and recovery

1. Before upgrading the schema or running a new image, backup PostgreSQL; when it's turned on `Database__MigrateOnStartup`, The API itself applies migration even when the Pumi flags are turned off.
2. Trong schema `pumi`, the table `interactions` has `ConversationId` to connect the context of the conversation and the board `preferences` save the answer option. When you need to return an old image, prioritize keeping the additional columns/boards intact so as not to lose data.

## Related documents

- [Open contractAPI v1](../../../apps/pumi-agent/contracts/v1/openapi.json)
- [Testing guidelines (including Pumi U501–U506)](testing-guide.md)
- [Running and testing apps/pumi-agent](../../apps/pumi-agent/README.md)
- [Comparison of the system-wide modules](modules-reference.md)
