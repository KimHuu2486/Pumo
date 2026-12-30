[Tiếng Việt](../../../tests/pumi-live/README.md) · **English**

# Testing through Pumi

The Ministry [Playwright](../../../playwright.pumi-live.config.ts) running React through Vite in API mode. [Host .NET](../../../tests/pumi-live/LiveHost.cs) run Kestrel, create your own database using the PostgreSQL repo fixture and account registration test through Identity. [Agent](../../../tests/pumi-live/agent.py) running FastAPI and LangGraph is real. Two adapters only replace the transport call Gemini with a fixed response during the testing process. No need to lock up Gemini.

## Running from a repo source

Needs .NET 10, Node 24, pnpm, uv and PostgreSQL 18 tests. Put it down `PUMO_TEST_POSTGRES` point to the database. Try to create the database. Not using the user database. Fixture deletes the database with the random name of the run when the host ends normal.

```powershell
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
uv sync --directory apps/pumi-agent --locked
dotnet build tests/pumi-live/Pumi.Live.csproj
pnpm exec playwright test --config playwright.pumi-live.config.ts
```

To use the Chromium available, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` into the browser path. Run a worker and empty the loopback port behind.

| The gate | The role                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------ |
| 4198     | Speed is transferred to 3198                                                                     |
| 3198     | The API uses Python for all three operations                                                     |
| 3199     | The local API does not lock Gemini                                                               |
| 3200     | The API uses the Gemini .NET emulator                                                            |
| 3201     | The second process API, just the text bar through Python, the rest through Gemini .NET emulation |
| 8198     | Python agent of the test run                                                                     |

## Scope

- U501 and U506 use the Chromium virtual camera to exercise permission denial, fallback upload, preview, permission grant and retakes. Verify that only accepted images count toward usage. Repeat on a real phone before release, with camera access granted and then revoked.
- U502 check the lost response after commit, retrieve the same requestId when changing provider, double-confirm, balance and counterbalance in PostgreSQL.
- U503–U505 check the balance, the date of entry, compare when the sample is 0, lack of purpose wallet and lack of budget period. Compare the API form and cancel the shots when the agent has stopped.
- Q1, Q2 and A1 test the limit of 12 requests per minute, draw the 15th line between the two .NET processes, separate the account and try again after an error 502. Two requests for a turnover must go to Gemini for a replacement before the results are returned.
- [The .NET retrofit](../../../tests/api/DraftWorkflowTests.cs) continue rollback checking when recording the transaction and midnight mark Vietnam. [Professional songs](../../../tests/api/PumiUseCasesTests.cs) adding details processing branches.

Reporting `build/pumi-live/<sha>.json` use the commit code, the Python prompt code, the test model, the provider and the span along the path. The test combines trace ID and parent span of all three operations. [CI](../../../.github/workflows/pumi-agent.yml) just upload the JSON report to the artifact in 7 days. No photos, requests, passwords or tokens entered in the report. Time with a fake model is not used to draw conclusions NFR-02.
