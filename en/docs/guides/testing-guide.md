[Tiếng Việt](../../../docs/guides/testing-guide.md) · **English**

# Testing

Use unit and integration tests for business rules and contracts. Use Playwright for browser workflows in Sandbox and API modes. Link each test and its evidence to the relevant issue and requirement. Fixtures supply inputs. Record the actual result separately.

For example, check that a pending transaction leaves the balance unchanged until confirmation. If confirmation fails, verify that no partial updates remain. Record a verdict only after running the test.

```sh
pnpm test
pnpm test:api
pnpm test:e2e
pnpm test:e2e:api
pnpm test:python
```

The [requirements traceability matrix](../../../docs/traceability/requirements-traceability-matrix.md) groups automated coverage into four layers.

- **L1. Backend and PostgreSQL** — `pnpm test:api` runs .NET 10 xUnit tests in `tests/api/Pumo.Api.Tests.csproj`. These cover domain rules, module boundaries (`ArchitectureFitnessTests`), EF Core migrations across six schemas (`EfCoreModelIntegrityTests`), full HTTP requests through `WebApplicationFactory<Program>` and PostgreSQL 18 integration. Examples include `FullStackRtmCoverageTests`, `LinkedWalletApiTests`, `FinancialWorkflowTests` and `SePayRedirectAllowlistHostTests`. Set `PUMO_TEST_POSTGRES` locally for `[PostgresFact]` cases. CI requires `notExecuted = 0`.
- **L2. Frontend and adapters** — `pnpm test` runs Vitest against business rules, spending limits, HTTP and Sandbox adapters, avatar handling and UI logic in `apps/web`.
- **L3. Sandbox browser tests** — `pnpm test:e2e` schedules 191 runs from 21 files across four projects in `playwright.config.ts`. Two workers cover desktop, Pixel 7 and layout stability. For frontend changes on ordinary pushes and pull requests, `ci.yml` selects 91 functional tests from 20 files on `desktop-chromium`. The full matrix includes `layout-stability.spec.ts`. It runs on manual dispatch with `full_e2e: true` and at the production release gate in `deploy-prod.yml`.
- **L4. API browser tests** — `pnpm test:e2e:api` runs 54 cases from 10 files in `tests/e2e-api/` using one worker. Vite proxies requests to the local mock HTTP server in `scripts/mock-api/server.mjs`. See `playwright.api.config.ts`.

Run `pnpm test:python` separately for report generation, link validation, AI logs and contribution history in `scripts/tests/`.

Make sure dependencies, Playwright browsers and required services are available. Obtain permission before installing them. Record the command, environment, data, observed result and evidence. Leave unexecuted cases unmarked.

### CI coverage

Counts at `a231238` come from `pnpm test:e2e --list` and `pnpm test:e2e:api --list`. They include runs across browser projects. Check individual job logs for pass and failure counts.

```mermaid
flowchart LR
  W["Web changes"] --> F{"Full matrix?"}
  F -->|No| D["Desktop functional · 91"]
  F -->|Yes| M["Sandbox · 191 across 4 projects"]
  D --> A["API mode · 54"]
  M --> A
  A --> H["Vite → local HTTP mock"]
  B["Backend changes"] --> P[".NET tests → PostgreSQL 18"]
```

## Testing Pumi (U501–U506)

Run directly from `main` with Aspire (`VITE_PUMO_API_MODE=true`, `Pumi__GeminiKey`, `Pumi__GeminiModel`) or run the automated testing kits alone:

```bash
# .NET 10 unit and agent loop tests
dotnet test tests/api/Pumo.Api.Tests.csproj --filter "FullyQualifiedName~PumiAgentLoopTests"

# Internal v1 contract tests
python -B -m unittest discover -s apps/pumi-agent/contracts -v

# Python Agent tests (ruff + pytest)
uv run --project apps/pumi-agent --frozen ruff check apps/pumi-agent
uv run --project apps/pumi-agent --frozen pytest apps/pumi-agent/tests -q

# Live Pumi tests (requires Pumo and Gemini test environment variables)
pnpm exec playwright test --config playwright.pumi-live.config.ts
```

Load the [12 months of sample data](../../../scripts/pumi-test/sample-data.sql) only into a local development database. Never run this script in staging or production. The [Pumi Agent guide](pumi-agent-guide.md) covers the 16 tools.

Use the [test case template](../../../docs/template3-testing/test-cases/test-case.template.md). The Template 3 DOCX requires at least five functions with at least five cases each. Map each requirement ID to its use case and tests in the [RTM](../../../docs/traceability/requirements-traceability-matrix.md).
