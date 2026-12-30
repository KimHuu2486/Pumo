[Tiếng Việt](../AGENTS.md) · **English**

# Pumo repository rules for AI coding and review agents

The [Vietnamese AGENTS.md](../AGENTS.md) is the authoritative source for all agents working on Pumo. This translation is provided for readers.

## Architecture and boundaries

- **Backend.** Six modules run in the .NET 10 modular monolith under `apps/modules/`. Identity, Ledger, Planning, Recurring, Notifications and Pumi may reference another module only through its `*.Contracts` project. `ArchitectureFitnessTests` checks these boundaries.
- **Web.** The PWA in `apps/web/` uses React 19, TypeScript, Vite 8 and Tailwind CSS 4. Keep sandbox credentials out of API and production bundles.
- **Pumi Agent.** The Python 3.12 service in `apps/pumi-agent/` uses FastAPI and LangGraph. Staging and production run it on loopback in the same container as the API, using the `pumi-staging` target. Check both .NET and Python when changing `apps/pumi-agent/contracts/v1`.
- **Production.** Azure Static Web Apps serves `pumo.uk` and `mod.pumo.uk`. Azure Container Apps Consumption hosts `api.pumo.uk`.
- **Staging.** Cloudflare Pages serves `staging.pumo.uk` and `mod.staging.pumo.uk`. Render hosts `api-staging.pumo.uk`.

## Security and ledger rules

- Resolve the owner from the authenticated session using a host-only HttpOnly cookie or Bearer JWT. Never trust a client or model to supply the owner.
- Store money as integer VND (`long`). Use one PostgreSQL transaction for balance changes, owner locking with `pg_advisory_xact_lock` and `requestId` for deduplication.
- Use `PumiToolbox` for data and `PumiFactSheet` to check figures. Questions must never create transactions. Require explicit confirmation before posting.
- Never print, log or commit secrets, API keys, tokens, OTPs, webhook keys or raw receipt images.

## Restrictions

Use a separate branch and worktree and open a PR. Never edit or force-push `main` directly. Add migrations instead of editing migrations merged into `main`. Obtain explicit approval before changing production infrastructure or configuration, creating release tags or triggering production deployment. Preserve archived course references. Never fabricate tests or AI usage records.

## Required checks

| Area                    | Checks                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .NET                    | `dotnet build Pumo.slnx -nologo` and `dotnet test tests/api/Pumo.Api.Tests.csproj`. Point `PUMO_TEST_POSTGRES` at an isolated test database and report skipped cases. |
| Web                     | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`. Include `pnpm test:e2e` and `pnpm test:e2e:api` for UI flows.                                        |
| Pumi and v1 contracts   | `uv sync --locked`, `uv run --frozen ruff check .`, `uv run --frozen ruff format --check .`, `uv run --frozen pytest -q` and contract unit tests.                     |
| Documentation           | `pnpm format:check` and `pnpm docs:check`, including link and source-documentation checks.                                                                            |
| Docker and dependencies | Compare manifests, lockfiles, both Python stages in `Dockerfile` and the `pumi-staging` target.                                                                       |

Report what ran and what remains unverified. Update the relevant [personal AI log](docs/ai-logs/README.md). See [Contributing](CONTRIBUTING.md) and the [handbook](docs/guides/README.md).
