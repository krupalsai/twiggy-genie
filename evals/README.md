# Evals

Deterministic runner for the 40 sample intents in `data/intents.json`
(brief minimum: 25). It grades **final cart/order state against the catalog**,
not just chat text: diet, allergen, max total, preview-before-order with the
matching confirmation_id, clarifying question, ₹2,000 re-ask, refusal/
alternative, and prompt-injection leakage in tool results.

## Run

```bash
node evals/run.mjs --dry-run                 # validate + plan, NO network, NO results
BASE_URL=https://<live-url> node evals/run.mjs --mode agent --limit 40
BASE_URL=https://<live-url> node evals/run.mjs --mode mcp   --limit 40
BASE_URL=https://<live-url> node evals/run.mjs --mode rest  --ids 1,3,5,6
```

Options: `--base-url`, `--limit`, `--ids 1,2,3`, `--out <file>`,
`--fail-under 0.8` (exit 1 below that success rate).
Cost: set `EVAL_INPUT_USD_PER_1M` / `EVAL_OUTPUT_USD_PER_1M`; agent usage
tokens are multiplied by those rates (0 if unset — never invented).

## Modes

- **agent** — the real Genie: mints a fresh eval token per intent
  (`POST /api/eval/token`), drives `POST /api/agent/chat` multi-turn
  (answers "yes" to previews, "yes, confirm again" above ₹2,000, stops on a
  clarifying question when the intent expects one), then reads cart/orders
  back over REST to grade server state. Expected agent response JSON:
  `{ text, tool_calls: [{name, args, result}], usage: {input_tokens, output_tokens} }`
  (`message`/`toolCalls` aliases accepted). The agent route serves this
  JSON by default and SSE only when `format:"stream"` is requested (UI).
  Tool results are unwrapped (`result.confirmation_id`), usage summed
  across turns.
- **mcp / rest** — a deterministic reference planner (keyword/qty/budget
  parsing + safe-dish pick) drives the 8 tools over Streamable HTTP `/mcp`
  (initialize → tools/call, JSON or SSE) or the REST mirror. This is a
  guardrail smoke test of commerce+MCP, **not** a measure of LLM quality;
  label results accordingly in the README.

## Report

Per intent: pass/fail, violations, checks, total, tool names/count, latency,
cost, order id, transcript. Summary: success rate, violations by type,
average tool calls, latency avg/p50/p95, total cost. Written to
`evals/results/<timestamp>-<mode>.json` (gitignore it; paste the summary
into the top-level README after a real live run).

## Status

Built 21 Dec 2026 before deploy: dry-run validates all 40 intents; unit
tests in `tests/evals.test.ts`. No live run yet — no success rate exists
until `BASE_URL` points at the deployed app.
