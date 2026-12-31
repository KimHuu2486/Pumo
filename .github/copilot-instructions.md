# GitHub Copilot instructions for Pumo

All architecture, security, financial invariants, hard guardrails, and verification commands live in [AGENTS.md](../AGENTS.md) — treat it as the single source of truth.

## PR review priorities

- Report concrete regressions introduced by the diff. Cite the affected line, triggering input or sequence, observed impact, and a focused regression test.
- Distinguish verified test results from predictions; check which CI jobs and Docker stages actually ran before relying on a green workflow.
- Keep dependency updates separate from unrelated formatting churn. Report tool version drift if formatters fail on unchanged files.
- Flag high-frequency CI traps in PR diffs: missing AST-checked JSDoc/Python docstrings (`pnpm docs:check`) and missing Lab API catalog updates (`apps/web/src/lab/core-contracts.json` or `api-catalog.ts` checked by `api-catalog.test.ts`) when endpoints change.
- Never print credentials, webhook keys, OTPs, raw receipts, or personal financial records.
