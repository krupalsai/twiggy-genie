<p align="center">
  <img src="./public/banner.svg" alt="Twiggy Genie — Order food from any AI assistant, over MCP." width="100%" />
</p>

# Twiggy Genie

Order food from any AI assistant, over MCP.
AccioJob India AI Open — Round 2, AI Engineer (Build). Deadline 27 Dec 2026.

**Live app:** [https://twiggy-genie-theta-rouge.vercel.app](https://twiggy-genie-theta-rouge.vercel.app)  
**MCP endpoint:** `https://twiggy-genie-theta-rouge.vercel.app/mcp` (Streamable HTTP, stateless, Bearer token)  
**Architecture:** see [ARCHITECTURE.md](./ARCHITECTURE.md)

Three pieces, one brain (`CommerceService`): a commerce backend seeded with
120 restaurants / 3,000 dishes, a remote MCP server at `/mcp`, and the Genie
web agent using the same tools. Guardrails (allergen, diet, closed restaurant,
₹2,000 reconfirm, preview + explicit `user_confirmed: true` gate, catalog
sanitisation) are enforced in code for every caller, not just in the prompt.

## 1. Get a test token (`/api/eval/token`)

Create a fresh test profile and bearer token:

```bash
curl -sS -X POST https://twiggy-genie-theta-rouge.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
# -> { "token": "twg_...", "profile": { ... } }
```

Use the returned token as `Authorization: Bearer <token>` for both the MCP
endpoint (`/mcp`) and the REST mirror (`/api/restaurants`, `/api/cart`,
`/api/orders/...`).

- Missing or invalid token → `401` (`UNAUTHORIZED`) before any tool listing.
- Optional aliases accepted on token mint: `budget` or `budget_inr`,
  case-insensitive `city`/`diet`, and common allergen synonyms.

## 2. Connect over MCP (`/mcp`)

The MCP server uses stateless **Streamable HTTP** (`POST /mcp` only; `GET`/`DELETE` return `405`).

**Claude Code:**

```bash
claude mcp add --transport http twiggy https://twiggy-genie-theta-rouge.vercel.app/mcp \
  --header "Authorization: Bearer <token>"
```

**Quick `tools/list` check via `curl`:**

```bash
curl -sS -X POST https://twiggy-genie-theta-rouge.vercel.app/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <token>' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

**8 MCP tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order` (returns `confirmation_id`), `place_order` (requires
`confirmation_id` and `user_confirmed: true`; missing/false returns
`USER_CONFIRMATION_REQUIRED` and keeps the preview reusable; totals above
₹2,000 or above budget also need `reconfirmed: true`), `track_order`,
`cancel_order`.

Tool errors return structured JSON (`{ error: { code, message } }`, same codes
as REST).

## Run locally

```bash
npm install
cp .env.example .env.local   # fill Supabase keys
# run supabase/migrations/0001_init.sql through 0005_profile_rls_hardening.sql in Supabase SQL editor, then:
npm run seed
npm run dev
```

No Supabase handy? `TWIGGY_DATA_MODE=memory npm run dev` serves the seeded
dataset from memory (state resets on restart; never use on Vercel).

## Tests

```bash
npm test          # node --test, no dependencies needed for core logic
npm run typecheck # TypeScript, including Next.js-generated route types
npm run build     # production build
npm run seed:dry  # validate the dataset without network
npm run eval:dry  # validate the 40 sample intents without network
```

## Genie agent

`POST /api/agent/chat` (Bearer token): JSON `{text, tool_calls, usage, cart}`
by default (evals), SSE stream with `format:"stream"` (web UI at `/`).
Gemini main (`GOOGLE_GENERATIVE_AI_API_KEY`), Groq backup (`GROQ_API_KEY`),
fallback only before any tool runs. The model cannot place an order in the
same turn as the preview, without the user's explicit yes, or with
`reconfirmed=true` unless the user said "confirm again" — gates in
`src/lib/agent-core.ts`, tested in `tests/agent.test.ts`.

## Evals

`evals/run.mjs` runs ≥25/40 sample intents end to end and reports task
success, constraint violations, avg tool calls, latency, and cost.

```bash
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode rest
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode mcp
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode agent
```

**Latest live eval score:** **38/40 (95%)**. The score supplied for this update
does not include a retained mode label or per-intent JSON report in the
repository, so it is recorded as a reported aggregate only; do not infer that
it is specifically the REST, MCP, or agent score. Attach the raw
`evals/results/*.json` report and exact command/commit when available.

## Judge walkthrough

1. Open the [live app](https://twiggy-genie-theta-rouge.vercel.app).
2. Create a synthetic profile (for example: Bengaluru, vegetarian, no
   allergens, budget ₹400). Type the budget explicitly; the displayed
   `400` on a fresh form was observed as a placeholder rather than a value.
3. Try a suggestion chip or type a dish request. The chat shell, composer,
   loading state, and cart panel render; however, the 22 Dec live walkthrough
   saw model-provider failures on four of five prompts. One broad prompt
   returned a clarification question.
4. Do not promise a completed ordering demo until a live prompt reliably
   returns a dish, adds it to the cart, produces a preview, and reaches the
   explicit confirmation gate. These steps were not reachable in the
   22 Dec walkthrough; no order was placed.
5. The visible `/mcp` link currently opens the POST-only endpoint and returns
   a raw method-not-allowed JSON response in a browser. The visible
   `/guardrails` link currently returns 404. Use the README's POST
   `tools/list` example to inspect MCP instead.

The walkthrough used only synthetic profile data and ended with an empty cart.
It did not verify live diet/allergen enforcement, restaurant search, order
preview, or order confirmation.

## Status

- [x] Day 1 (21 Dec): contract, schema + RLS, guardrails, commerce service,
      REST API, seed script, unit tests
- [x] Day 2 (22 Dec): MCP server at `/mcp` built (stateless Streamable HTTP,
      bearer auth, 8 tools, explicit `user_confirmed: true` gate)
- [x] Day 2 deploy: deployed at [twiggy-genie-theta-rouge.vercel.app](https://twiggy-genie-theta-rouge.vercel.app);
      live `/mcp` verified end-to-end (8 tools, guardrails, `0003`/`0004` RPCs);
      migration `0005` verification remains pending
- [x] Day 3 (22 Dec): Genie agent + chat UI built locally (streaming SSE,
      tool trace keyed by `toolCallId`, serialized tool calls, live cart,
      preview→yes gates in code; latest team-reported local test count 71/71).
      Live agent flow remains blocked by observed provider failures.
- [x] Day 4 eval: latest reported aggregate 38/40 (95%); mode and raw report
      are not retained in the repository, so this is not yet independently
      reproducible from the checked-in evidence.
- [ ] Day 5: resolve live provider failures, fix the budget default and dead
      links, then repeat the full judge walkthrough and attach the raw eval report.
