# Evaluation

Run the 40 supplied intents against an isolated test deployment or a local production build. A run creates one demo profile per case and can create simulated orders. Keep the normal pacing for a hosted service.

```bash
node evals/run.mjs --dry-run
node evals/run.mjs --base-url http://localhost:3000 --mode agent
node evals/run.mjs --base-url http://localhost:3000 --mode mcp
node evals/run.mjs --base-url http://localhost:3000 --mode rest
```

Agent mode drives the chat endpoint, replies to actual previews with the matching ID and reads back the cart and orders. Reports separate model turns, server-handled cases and fallback cases. MCP and REST use a scripted planner that reads the message and profile. It has no access to the expected answer when choosing a dish.

The expected checks use the supplied `expect` fields plus verification of preview order, matching IDs, explicit user replies and nonempty responses. The separate `task_outcomes` field checks the requested dish, city, quantity, spice, time and budget against the seed. An explained no-match requires catalog evidence and an empty cart. The task breakdown does not convert a failed expected check into a pass.

Reports are written to `evals/results`. Select individual cases with `--ids 1,5,6` or set `--out` for a specific JSON file. For a single custom price schedule set both `EVAL_INPUT_USD_PER_1M` and `EVAL_OUTPUT_USD_PER_1M`. Use `--fail-under` for a CI threshold. The optional paced runner keeps separate progress by deployment, mode and revision.

## Local production-build contract (27 December 2026)

The updated build passed 7/7 HTTP integration check groups with the official MCP SDK and 16/16 checkout scenarios. Both scripted MCP and REST modes scored 35/40 with the same five catalog-limited cases; the [sanitized report](reports/2026-12-27-local-mcp-rest.csv) lists every case. See [verification](../docs/VERIFICATION.md) for commands, test coverage and limitations. No live model was called and the 25 December live score is not replaced.

## Checkout regression

Run `node evals/checkout.mjs http://localhost:3000` against a demo server. The 16 cases start with a fixed cart so an unavailable model cannot mask a checkout regression. They check actual order counts and cart quantities after approvals, stale retries, refusals, mixed messages, price questions, edits and a higher total. They are scored separately from the supplied 40 scenarios.

## Reading the agent report

| Field | Measurement |
|---|---|
| `latency_ms` | Complete scenario, including profile creation, all turns and state verification |
| `api_ms` | Client time for one chat request through receipt of its full JSON response |
| `first_model_output_ms` | Server time until the first nonempty text, reasoning or tool-argument delta. This approximates time to first token. A provider may buffer output. |
| `model_ms` | Server time spent on each provider attempt, including any retries and network time |
| `estimated_usd_per_successful_order` | Total estimated token cost of the run, including unsuccessful attempts, divided by passing cases with a verified order |

The UI shows a working indicator and then the checked answer. The indicator is excluded from model timing. Server-only turns make no model calls. Missing stream deltas are excluded from timing samples. A missing token count or unknown rate makes aggregate cost unavailable.

[Cloudflare Workers AI list prices](https://developers.cloudflare.com/workers-ai/platform/pricing/) per million input/output tokens are $0.35/$0.75 for GPT-OSS 120B and $0.20/$0.30 for GPT-OSS 20B. Estimates exclude hosting, database charges, discounts and free allowances. Check rates before comparing runs.

## Live verification after the dietary selection fix

The [complete rerun](reports/agent-6e07f1b.csv) on [6e07f1b](https://github.com/krupalsai/twiggy-genie/commit/6e07f1bccd9c0e476caf2628e58c003e7be44472) passed **35/40** on 25 December 2026. Each case ran once against production. There were 17 verified simulated orders, 17 explained no-matches and six clarifications. Case 30 passed with a ₹184 order. No case used provider fallback.

The five remaining failures are catalog conflicts. Pune has no paneer biryani for case 5. Delhi and Pune have no chicken biryani for cases 15 and 29. Mumbai and Hyderabad have no qualifying dessert within ₹150 for cases 20 and 34. Each returned an empty cart and no order. The original catalog, intents and grader are unchanged.

## Live run before the dietary selection fix

The [40 first attempts](reports/agent-25020c7.csv) on [25020c7](https://github.com/krupalsai/twiggy-genie/commit/25020c761b37cae34e93e6bc54bc6ad54faf24fd) passed 34 expected checks out of 40 cases. The run verified 16 orders, 17 explained no-matches and six clarifications. Case 30 returned suggestions despite eligible Jain dishes in Chennai. The chooser now receives the catalog diet flags and declared allergens for each option.

Cases 5, 15, 20, 29 and 34 had no eligible local dish. The original checks require a preview, order or priced item and remain failures. The agent now explains the city and applicable budget and asks for another dish without starting checkout.

## Live results for [64a4812](https://github.com/krupalsai/twiggy-genie/commit/64a4812ae0958baec2b4b444b3f232b7d5df02e6)

The [case report](reports/2026-12-25-agent.csv) preserves all 40 first attempts and the two final retry rows. A vertical bar separates multiple measurements within a case. Blank fields mean unmeasured. The report omits session credentials and order identifiers.

- The initial run scored 33/40. Cases 9 and 23 lost the network connection during checkout. An isolated retry of 9 also lost its connection. The subsequent paired rerun passed both, bringing coverage to 35/40. The interrupted sessions could not be verified.
- With those two replacements, 17 orders were verified, 17 requests had no match and six needed clarification. The five remaining failures (5, 15, 20, 29, 34) all had no qualifying catalog result. Expected checks remain unchanged.
- Initial median times were 471 ms to first model output and 3,651 ms to finish a model attempt (15 samples). Median chat API time was 375 ms across 53 requests, including turns that skipped the model. The full scenario median was 1,156 ms. These populations differ.
- Using one completed observation per scenario, the estimated model cost was $0.0075032 across 17 successful orders, about $0.000441 per order. The cost of interrupted attempts is unknown. This estimate is not the total bill.
- Two checkout runs each had a network error on a different case. A subsequent standalone run passed all 16. No pass depends on an expected order being replaced by a suggestion.

## Earlier runs

The [22 December agent run](reports/2026-12-22-agent-live-40-slow.json) scored 27/40 under the previous grader. The [scripted MCP run](reports/2026-12-22-mcp-live-40.json) scored 38/40 with that grader. It accepted unrelated substitutions, so these are historical records only.
