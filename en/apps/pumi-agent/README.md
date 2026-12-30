[Tiếng Việt](../../../apps/pumi-agent/README.md) · **English**

# Pumi Agent · Running the internal server

FastAPI and LangGraph run independently. Pumo API is default to current .NET adapters. No need to boot Agent to run the web, confirm the spark or use Pumi with default configuration.

## Select the provider in the Pumo API

From PR 06, [adapter .NET](../../../apps/modules/Pumi/Pumi.Infrastructure/PythonAgentClient.cs) can transfer each operation to the agent separately. The flags are all default `false`. Pumo API reads the configuration at boot.

| Environment variable of the Pumo API | When you turn on                           |
| ------------------------------------ | ------------------------------------------ |
| `Pumi__Agent__Interpret`             | Analysis of chat requests                  |
| `Pumi__Agent__Text`                  | Recognize the text barrier drafts/text     |
| `Pumi__Agent__Receipt`               | Recognize receipt image                    |
| `Pumi__Agent__Loop`                  | Select a data reader for the open question |
| `Pumi__Agent__Narrate`               | Re-expressing the sample response          |

When the agent operates on its own, `Pumi__Agent__BaseUrl` to the original address, for example `http://127.0.0.1:8000` on the same machine. Use HTTPS outside the loopback. Levels `Pumi__Agent__ServiceToken` and `PUMI_SERVICE_TOKEN` the same value through secret treasures. The missing or invalid configuration will stop API startup when the flag is turned on. Python's Gemini Key only gives to Agent.

`Pumi__Agent__BudgetMs` default 4,500 ms, receiving a value from 1 to 4,999 ms. Adapter minus the time elapsed from the request initiation when there is Activity of ASP.NET Core. The reserve of 500 ms is the initial test value, which must be measured according to NFR-02. When the adapter expires or is disconnected, it does not retry or change the same provider as requested.

To turn back, turn off the corresponding flag and restart the Pumo API. Keep the .NET Gemini key and model if you need to go back to Gemini. When there's no .NET key, the operations that are turned off using chat and local text analysis, OCR turned off 503. Draft, limit and confirm transaction still managed by .NET.

## Run with Aspire

If all three flags go off, AppHost ignores Agent. To test the text bar, level `PUMI_GEMINI_KEY` and `PUMI_GEMINI_MODEL` through AppHost's environment, to empty `Pumi__Agent__BaseUrl` and running from the original repo with Docker running.

```powershell
$env:Pumi__Agent__Text = 'true'
$env:VITE_PUMO_API_MODE = 'true'
pnpm dev
```

[AppHost](../../../apphost.cs) build Agent's Dockerfile, select the internal port, create a new token each time it runs and transfer the address to the API. Not using the default 8000 port on the server. `PUMO_LAN` applies only to web and API. Check it out `/health/ready` on the dashboard before trying to identify it. API and web don't wait for Agent to be ready, so they can still confirm or cancel the shard when Agent encounters a problem.

If you've configured BaseUrl, Aspire uses the available service and requests the corresponding ServiceToken, ignoring the container creation. You can set up flags and configure the API side through user secrets `pumo-api-development`. Environmental variables are given priority. [Configuration patterns](../../../.env.example) list of variables for each process.

## Running locally independently

Use Python 3.12 and uv. Run from the original repository folder in PowerShell.

```powershell
Set-Location apps/pumi-agent
uv sync --locked
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

The environment variable is read once when started. Use three false values in a separate shell to test the health check. Don't send a real question or photo when trying a fake configuration because all three POSTs can send data to Google. Use the pytest below to test offline identity streams. No real key in the command, tracking file using Git or log.

```powershell
$env:PUMI_SERVICE_TOKEN = [guid]::NewGuid().ToString('N')
$env:PUMI_GEMINI_KEY = 'local-placeholder'
$env:PUMI_GEMINI_MODEL = 'local-placeholder'
uv run --frozen uvicorn pumi.main:app --app-dir src --host 127.0.0.1 --port 8000 --no-access-log
```

| Go away            | What it means                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| PUMI_SERVICE_TOKEN | Private token bearer for service communication. Printed ASCII sequences, no white space. No user JWT |
| PUMI_GEMINI_KEY    | Gemini's private key for the Python process through the secret repository                            |
| PUMI_GEMINI_MODEL  | The Gemini model name supports structured output, with no prefix models                              |

## Check from the second shell

```powershell
Invoke-WebRequest http://127.0.0.1:8000/health/live
Invoke-WebRequest http://127.0.0.1:8000/health/ready -SkipHttpErrorCheck
```

| The trail                           | Response                                                                                                                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /health/live                    | 200 when the HTTP process is running                                                                                                                                   |
| GET /health/ready                   | Returns 200 when the graph has compiled and all three variables are present, otherwise 503. The probe does not contact Gemini to validate the key or test recognition. |
| POST /internal/v1/interpret         | Categories of chat requests                                                                                                                                            |
| POST /internal/v1/recognize/text    | Recognize the text bar                                                                                                                                                 |
| POST /internal/v1/recognize/receipt | Recognize a bill from a PNG or JPEG photo                                                                                                                              |
| POST /internal/v1/agent/step        | Choose a reading tool or a verbal response                                                                                                                             |
| POST /internal/v1/narrate           | Re-express the numbered sample                                                                                                                                         |

These POSTs use [internal contract v1](../../../apps/pumi-agent/contracts/v1/openapi.json). The server authenticates before processing the data, checks a value for each required header and selects the path. Token missing or incorrectly returned 401. Missing or incorrect metadata 400. Deadline for repayment 504. Agent takes the rest of the time and covers the ceiling 5 by default. OCR can configure a separate ceiling. This is the internal ceiling, not the final performance measurement.

Graph and HTTP client are common throughout the application lifecycle. Each request has its own context, turn off tracing LangSmith while processing and save the checkpoint. The server does not record the transaction, does not automatically quota and does not call back .NET.

## Recognize the text

- `interpret` accepts text, today and three filtered arrays of names. Send only names mentioned in the input and omit empty arrays. The .NET backend must validate wallets, goals and dates. The response always includes all 12 InterpretResult fields.
- `recognize/text` just text, pay the amountVnd and isExpense. Keep null when you don't know the amount or direction of the transaction. The false value is the receipt.
- When Gemini paid 429, Agent kept the code 502 MODEL_UNAVAILABLE and sent more `Retry-After` by the second. Each process uses a common waiting time for operations using the same model and key. Priorities `Retry-After` the number of seconds is here `google.rpc.RetryInfo`, round it up, limit it to 1×60 seconds and default to 5 seconds if you can't read it. This is the time to try again, not guaranteeing Gemini's re-allocated the limit. Technical failure does not disrupt Pumi's turn. The request sent to Gemini may still be complete. New demand or pending OCR rates don't call Gemini by this time. Don't keep the photo in the queue to send it back.
- Maximum one call to Gemini for each valid request left over time. Don't try POST yourself. The input error returned 400 INVALID_REQUEST before calling. Error or HTTP failure to pay 502 MODEL_UNAVAILABLE. The response to the wrong model is 502 INVALID_MODEL_OUTPUT. 504 DEADLINE_EXCEEDED error of payment. The input connection is disconnected while waiting will cancel the model call mission.
- [Model set v1](../../../apps/pumi-agent/contracts/v1/fixtures.json) describe the data on the transmission line. [The lyrics](../../../apps/pumi-agent/tests/test_text.py) using a duplicate transport, prompt check, call number, currency field, UTF-16 limit, date and error handling. The quality of identification with Gemini is real and the lateness is real NFR-02 I need a personal assessment in PR 09.

## Identify the bill

Send a direct byte photo to `Content-Type` is `image/png` or `image/jpeg`. The agent checks signatures like the Pumo API and counts bytes while reading, even when missing `Content-Length`. The image is over 5,242,880 bytes and it pays 413 IMAGE_TOO_LARGE. MIME or wrong signature 415 INVALID_IMAGE. Both cases stopped before Gemini was called.

He paid 422 MULTIPLE_RECEIPTS. He can't read it. He pays 422 UNREADABLE_RECEIPT. When part is identified, the Agent pays 200 with amountVnd, isExpense, date and merchant. The amount outside the domain is converted to null for .NET requests additional. Technical errors and deadlines for using the same rules as the text.

[OCR testing](../../../apps/pumi-agent/tests/test_receipt.py) using a synthesis and simulation of Gemini's feedback to test the bytes that are sent and how the results are processed. Assess the accuracy of the actual model in PR 09.

## Optional OCR Optimized

On the API, set `Pumi__Agent__ReceiptBudgetMs=10000` (for OCR) and `Pumi__Agent__StepBudgetMs=9000` (for `/internal/v1/agent/step`, default `9000`). On the Agent, set `PUMI_RECEIPT_TIMEOUT_MS=10000`, `PUMI_STEP_TIMEOUT_MS=9000` and `PUMI_OPTIMIZE_RECEIPTS=true`. Restart both processes. Each OCR limit or Agent step accepts from 1 to 10,000 ms. When OCR is not configured, the API uses `Pumi__Agent__BudgetMs` (4,500 ms by default), agent covers 5,000 ms and sends the original photo. The endpoints `interpret`, `recognize/text` and `narrate` always on a budget.

API calculates deadlines from the time the request is received, including wait times, uploads, and processing. Agent's using an earlier mark between API deadline and private ceiling. The savings and repayments can add more time. Increase the time limit for non-resolving supplier's quota error.

On the Agent, `PUMI_RECEIPT_CONCURRENCY=4` allow each worker to call Gemini maximum 4 time for OCR. By default `0` turn off this limit. Wait time is within the original deadline. Request expired while waiting for model call. Google errors are not automatically retested.

Optimized only to change the photos sent from Agent to Gemini. The API still checks the original image, limits it to 5 MB and uses the original fingerprint to identify the matching request. A photo processing flow of 256 KiB or higher, limits to 5 million pixels decoding after decreasing JPEG sample. With the right image, the edge is 2,048 pixels long. Agent keeps the original photo if the new copy is not smaller, the photo is too narrow, must be rotated according to EXIF or cannot be handled safely. Check the accuracy on the actual invoice sample before opening wide.

## Memory limitation when running the container in local

Put it down `Pumi__ReceiptConcurrency=10` on the API to handle up to 10 OCR requests at once. At most 2 requests in this group are read and decoded JSON at the same time. After decoding, the API returns the backups and allows the read rate to be read immediately so that the next image can be read while the Agent recognizes the image first. When the processing is complete, a maximum of 12 requests in order to wait for arrival. If the queue is full, the API returns HTTP 429 with `Retry-After: 1`. Wait time is calculated on the default budget of 4,500 ms. Value `0` (by default) holds the standard JSON reading of ASP.NET Core. The limit of the photo is still 5 MB.

Test configuration for 0.5 CPU and 512 MB, no swap, using an API process and a Uvicorn worker on the loopback. PostgreSQL runs on its own.

- Put it down `Pumi__WarmReceiptQueries=true` to boot up queries, quotas and wallets after migrating, before the API receives the request. This step is read with random code, not call Agent. Default off. When turned on, Pumi and Ledger schemas are required, and the query error will cause the API to not start.
- API used `DOTNET_GCHeapHardLimit=b000000` (hex, 176 MiB cho managed heap), `DOTNET_GCConserveMemory=9`, `DOTNET_TieredPGO=0` and `DOTNET_SYSTEM_BUFFERS_SHAREDARRAYPOOL_MAXARRAYSPERPARTITION=1`.
- Both processes use `MALLOC_ARENA_MAX=2`. Agent used more `MALLOC_MMAP_THRESHOLD_=131072`.
- With worker Uvicorn only listening on loopback, plus `--timeout-keep-alive 75` to keep the HTTP connection open between loads. This option does not change the time frame for processing the request.

Measure `memory.peak` and `memory.events` for the entire container cgroup. Compare success rates on cold starts and under heavy image workloads. CPU limits can cause timeouts.

## Docker and testing

From the folder `apps/pumi-agent`, running the standalone version. The sub-order does not grant credentials should readiness pay 503. Healthcheck in image with liveness. Only bind loopback, not open the internal gate.

```powershell
docker build -t pumi-agent:local .
docker run --rm -p 127.0.0.1:8000:8000 pumi-agent:local
```

Run testing in full checkout to read [sample v1](../../../apps/pumi-agent/contracts/v1/fixtures.json).

```powershell
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen pytest -q
```

## Packaging and deployment

[Personal workflow](../../../.github/workflows/pumi-agent.yml) check the lockfile, lint, test and docker with the network turned off when the container is running. To test the three Aspire configurations and publish API packages from the repo root, run the following two commands. The script creates temporary fake data under the Agent folder to detect when Python code, virtual environment or configuration is embedded into a .NET package.

```powershell
dotnet build apphost.cs -nologo
python -B scripts/pumi-test/check_deployment.py
```

1. After the merger, select **Pumi Agent checks → Run workflow** on `main` and turn it on `publish_image` if you need to push the image, `ghcr.io/<owner>/pumi-agent:<commit-sha>`. Run PR or push regularly just check. Workflow does not change API flow.
2. Run the image on your own network, listen to the 8000 port in the container. Only allowing API and health probe access, using internal TLS between machines. Allow the Agent to call Gemini over HTTPS. No PostgreSQL connection, sign in key or environment variable of the web to the Agent.
3. Agent's third shift through the secret vault. Check liveness and readiness with the API flags off. Configure URLs and API side tokens, test each flag on the following staging [Pumi's guidance is Agent](../../docs/guides/pumi-agent-guide.md). Keep the .NET provider ready to come back.

See [Pumi's guidance is Agent](../../docs/guides/pumi-agent-guide.md) to configure TLS, deploy itself and practice rollback.
