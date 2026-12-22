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
Groq primary (`GROQ_API_KEY`), Cloudflare Workers AI fallback
(`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`), and optional Gemini
(`GOOGLE_GENERATIVE_AI_API_KEY` + `GOOGLE_MODEL`). Provider fallback is only
attempted before any tool runs, so a retry cannot duplicate a cart mutation.
The Cloudflare fallback requires both Cloudflare variables in Vercel's
production environment. The model cannot place an order in the same turn as
the preview, without the user's explicit yes, or with `reconfirmed=true`
unless the user said "confirm again" — gates in `src/lib/agent-core.ts`,
tested in `tests/agent.test.ts`.

## Evals

`evals/run.mjs` runs ≥25/40 sample intents end to end and reports task
success, constraint violations, avg tool calls, latency, and cost.

```bash
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode rest
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode mcp
node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode agent
```

Two different things are measured here, and they are not interchangeable:

- **Scripted planner (not the model).** A deterministic reference policy drives
  the same tools, so this measures the tool and guardrail layer end to end.
  Live deployment, MCP mode, 40 cases, measured 22 Dec 2026 03:49 IST:
  **38/40 = 95.0%**, report in
  [`evals/reports/2026-12-22-mcp-live-40.json`](evals/reports/2026-12-22-mcp-live-40.json)
  (failures: case 5, the planner does not reconfirm a total above the profile
  budget though the server correctly refused with `BUDGET_EXCEEDED`; case 34,
  no safe dish under ₹150 for that profile in the seed data). Reproduce with
  `node evals/run.mjs --base-url https://twiggy-genie-theta-rouge.vercel.app --mode mcp`.
- **Model-driven agent (`--mode agent`).** No score is claimed yet. The harness
  used to send an `Accept` header that made the route stream SSE, which it
  cannot parse, so every agent case came back empty; fixed in `7dfd8f1`.
  First real agent scores after that fix were 4 cases (2 pass, 2 fail) on
  22 Dec at 11:29 IST, which is a partial run, not a score. The number goes in
  here only when the full 40-case run completes.

## Judge walkthrough

1. Open the [live app](https://twiggy-genie-theta-rouge.vercel.app).
2. Create a synthetic profile (for example: Bengaluru, vegetarian, no
   allergens, budget ₹400). The budget field is pre-filled with ₹400 and can
   be edited before starting.
3. Try a suggestion chip or type a dish request. The chat shell, composer,
   loading state, and cart panel render; however, the 22 Dec live walkthrough
   saw model-provider failures on four of five prompts. One broad prompt
   returned a clarification question.
4. Do not promise a completed ordering demo until a live prompt reliably
   returns a dish, adds it to the cart, produces a preview, and reaches the
   explicit confirmation gate. These steps were not reachable in the
   22 Dec walkthrough; no order was placed.
5. Use the app's **View guardrails** link to open `/guardrails` for a plain-language
   explanation of the server-side protections. `/mcp` is a POST-only Streamable
   HTTP endpoint; a browser GET returns `405` by design. Use the POST
   `tools/list` example above to inspect MCP instead.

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
      preview→yes gates in code; local test count 74/74 (`npm test`, 22 Dec)).
      Live agent flow remains blocked by observed provider failures.
- [x] Day 4 eval: scripted planner, REST, local build (in-memory data):
      38/40. Not an LLM agent score; no saved MCP 38/40 report is in the
      repository.
- [x] Day 5 UI fixes (22 Dec): budget pre-filled with a real ₹400 value;
      homepage guardrails link and `/guardrails` explainer page added; README
      walkthrough refreshed. Production browser smoke confirmed the value and
      page; no profile or order was submitted.
- [x] Day 5 agent fixes (22 Dec): fast-path order response is unwrapped and
      emits the tool-result event so the UI can clear preview and show the
      placed state. Vercel production build is READY at commit `0b99772`;
      build/type validation passed.
- [ ] Day 5 remaining: verify `CLOUDFLARE_API_TOKEN` and
      `CLOUDFLARE_ACCOUNT_ID` exist in Vercel production (the connected
      account denied environment-variable listing), run a real agent
      search→cart→preview→explicit yes walkthrough, verify migration `0005`,
      and attach the raw 40-case eval report with mode/command/commit.
