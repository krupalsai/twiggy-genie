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

Reports are written to `evals/results`. Select individual cases with `--ids 1,5,6` or set `--out` for a specific JSON file. Cost is unknown unless both `EVAL_INPUT_USD_PER_1M` and `EVAL_OUTPUT_USD_PER_1M` are set. Use `--fail-under` for a CI threshold. The optional paced runner keeps separate progress by deployment, mode and revision.

## Earlier runs

The [22 December agent run](reports/2026-12-22-agent-live-40-slow.json) scored 27/40 under the previous grader. The [scripted MCP run](reports/2026-12-22-mcp-live-40.json) scored 38/40 with that grader. It accepted unrelated substitutions, so these are historical records only.
