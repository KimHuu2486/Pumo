[Tiếng Việt](../../../docs/guides/lab.md) · **English**

# Pumo Lab

Compare [the API catalog](../../../apps/web/src/lab/api-catalog.ts) with sample data in the browser. The reference includes 112 Core operations and five private Pumi operations. Only supported local operations offer **Try it**.

## Start a local session

Install dependencies from the repository root and open a separate PowerShell session there.

```powershell
$env:VITE_LAB_MODE = 'true'
$env:VITE_PUMO_API_MODE = 'false'
$env:VITE_BASE_PATH = '/'
pnpm --filter @pumo/web dev --port 5280 --strictPort
```

Open [the local Lab](http://127.0.0.1:5280/). The port applies to this command. Use sample data and keep real credentials out of the editor.

```mermaid
flowchart TD
  R["API Reference"] --> E{"Sandbox supported?"}
  E -->|No| D["Read contract and examples"]
  E -->|Yes| T["Try it"]
  T --> V{"Valid session, path and JSON?"}
  V -->|No| F["Review the error and edit the request"]
  V -->|Yes| S["Run in the browser"]
  S --> O["Inspect the response and demo ledger"]
```

## Try a write and an error

1. Select **Ghi giao dịch** (record a transaction) and open **Try it**. Check the wallet IDs and amount.
2. Submit the example. Compare the response to the displayed balance. Resubmitting the same transaction with the same `requestId` can still return `200`. Check that the wallet was debited only once.
3. Replace the JSON with a single `{` and send it. Expect `400` for malformed JSON. Choose **Nạp mẫu** to reload the example. Use **Đổi requestId** only when you intend to create a separate transaction.

[The sandbox handler](../../../apps/web/src/lab/sandbox-api.ts) uses local data. To verify HTTP, cookie behavior, rate limiting or PostgreSQL, see the [HTTP contracts](api-contract-guide.md) and [testing guide](testing-guide.md).

## Review a request without sending it again

Expand **Lịch sử request** in **Try it**. Search or filter by HTTP method and status, then select a request to restore its JSON, response and execution flow. The browser stores up to 100 entries in [IndexedDB](../../../apps/web/src/lab/request-archive.ts). Use sample data only.

Use **Time Travel** to step through the recorded flow. At the last step, **Database Inspector** compares the sandbox data before and after the operation. For a repeated request, check whether the ledger stayed unchanged. Clearing history leaves the sandbox ledger intact.
