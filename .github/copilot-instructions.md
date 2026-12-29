# Pumo

## Review priorities

- Report concrete regressions introduced by the diff. Cite the affected line, the triggering input or sequence, the observed impact and a focused regression test. Distinguish test results from predictions. Check which jobs and Docker stages ran before relying on a green workflow.
- For dependency changes, compare manifests, lockfiles, runtime images and CI setup. Check the Node and pnpm versions, .NET SDK and target frameworks, and Python requires-python in `apps/pumi-agent/pyproject.toml`. Check both Python stages in each Dockerfile. The root Dockerfile defaults to the API-only runtime. Validate the `pumi-staging` target and the standalone agent separately. A successful uv sync can download a different interpreter whose path is missing from the final image. Verify the final image can launch its venv Python.
- Keep dependency updates separate from unrelated formatting churn. Report tool version drift if the formatter fails on unchanged files.

## Application behavior

- In .NET, derive ownership from the authenticated principal. Check role and account isolation, including device-specific lockout, registration OTP and recovery. Preserve migration history. Test upgrades from the previous schema.
- For Ledger, preserve VND totals and transaction idempotency. Test concurrent reconnect, partial upstream failure across bank accounts, retries and cancellation for SePay. Never print credentials, webhook keys, OTPs, raw receipts or personal financial records. Use test doubles for external providers.
- Keep Pumi amounts and wallet scope grounded in .NET ledger data. Verify the exact source wallet, purpose and date range, including numeric names. Exercise both the agent and local fallback. A question must not become a transaction. Preserve explicit confirmation and duplicate protection for writes. Check changes to `apps/pumi-agent/contracts/v1` against both Python and .NET callers.
- Check sandbox and API-mode behavior separately. Match CSP connect-src to the API origin for each environment. Preserve Google login, camera and receipt previews. Keep sandbox fixtures out of the deployed bundle.

## Verification

Use the affected subset of the following checks. Read the corresponding workflows in `.github/workflows` for setup and environment variables.

- At the root, use `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm format:check`. For browser flows use `pnpm test:e2e` and `pnpm test:e2e:api`.
- Run `dotnet test tests/api/Pumo.Api.Tests.csproj` with PUMO_TEST_POSTGRES pointing at an isolated test database. Report any skipped integration tests.
- In `apps/pumi-agent`, run `uv sync --locked`, `uv run --frozen ruff check .` and `uv run --frozen pytest -q`. Distinguish offline Gemini fixtures from a live provider test.
- Follow [the PR guide](../docs/guides/pull-request-guide.md) and [code style](../docs/guides/code-style.md). For documentation run `pnpm docs:check`. Record only verified work in AI logs.
