[Tiếng Việt](../../../tests/pumi-eval/README.md) · **English**

# Comparison of the Gemini adapter of Pumi

Running from a repo root, using .NET 10 and Python 3.12. Runner unlocks the agent on loopback by random token. No connection to the database or transaction.

```powershell
uv sync --directory apps/pumi-agent --locked
dotnet build tests/pumi-eval/Eval.csproj
uv run --project apps/pumi-agent --frozen python tests/pumi-eval/run.py
```

Check 6 the call line through Gemini's fake transport. CI only runs this mode. When the budget and secret are given `PUMI_GEMINI_KEY`, `PUMI_GEMINI_MODEL`, run back to the last command with `--real`. Real orders can charge up to 120 calls in a row, no retries. Two alternate providers call the top of the input. Every side is running 20 turn of each group, repeat 5 the intention, 5 income and expenses and a summary receipt image. Just match the intent and wallet of the question balance, the money and direction of the text, the money, direction, date and store of the photo.

## Read the results

Reporting `build/pumi-eval/*.json` write SHA, hash source prompt, model, mode, each call time and table P50/P95 according to the provider and operation. Model 0 includes the first call for each line. Do not save prompt, photo, response or error message from the provider. Other exit code 0 when incorrect response, timeout, missing sample or error. Check the group for previous errors, comparative outcomes and sample codes. No automatic payback round.

This is the adapter measurement. Only open the flow after reaching [testing instructions](../../docs/guides/testing-guide.md) in the real world. Add the network environment, cost from Gemini usage panel, time from submission to display, access, quota and book status. If there's a miscalculation, a mismanagement, a mismatched transaction, or less than 95% of the correct view in 5 seconds, keep the old provider and investigate before you move on.
