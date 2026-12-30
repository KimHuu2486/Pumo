[Tiếng Việt](../../docs/audit.md) · **English**

# Documentation audit

The baseline is [a231238](https://github.com/KimHuu2486/Pumo/commit/a231238) on `main`. [v1.4.0](https://github.com/KimHuu2486/Pumo/releases/tag/v1.4.0) was the latest published release at review time. Deployed software may differ from the source tree.

| Area        | What changed                                                                                                                                                                   | Evidence                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| HTTP        | Added cookie migration, user activity, alert listing and resolution, and manual transfer deletion. Reviewed all 112 Core method and path pairs, including three health probes. | [HTTP contracts](guides/api-contract-guide.md), [catalog tests](../../apps/web/src/lab/api-catalog.test.ts) |
| Pumi        | Documented 16 tool definitions and their availability conditions. Opening the classification queue makes no ledger change.                                                     | [PumiToolbox](../../apps/modules/Pumi/Pumi.Application/PumiToolbox.cs)                                      |
| Tests       | Separated sandbox browser tests, API mode with an HTTP mock, and backend tests with PostgreSQL. Playwright counts come from test discovery.                                    | [Testing](guides/testing-guide.md), [CI](../../.github/workflows/ci.yml)                                    |
| Concurrency | Distinguished transaction locks from session locks for workers and migrations.                                                                                                 | [Session locks](../../apps/building-blocks/Pumo.BuildingBlocks.Infrastructure/PostgresWorkerLeaderLock.cs)  |
| Deployment  | Documented the Lab build and manual web-only releases.                                                                                                                         | [Lab](../../.github/workflows/deploy-lab.yml), [production](../../.github/workflows/deploy-prod.yml)        |

The README and Lab guide also cover Minimalist Mode and request history through [5fcc533](https://github.com/KimHuu2486/Pumo/commit/5fcc533).

## Reading the English edition

Use the language link at the top of a page to switch between the English and Vietnamese versions. The four submitted reports, traceability records and individual submission logs are preserved in Vietnamese only. The English edition uses local machine translation and editorial corrections. Check technical details and any ambiguous wording against the linked original. Screenshots, sample inputs and historical artifacts may contain Vietnamese text.

Recorded test results, dates, contribution shares, change logs and AI logs describe work at the time it took place. They do not establish current CI status. The audit checks Markdown structure, local links and selected implementation details. It does not certify every translated sentence, re-run every historical scenario or verify live production configuration.

[Documentation](README.md) · [Contributing](../CONTRIBUTING.md)
