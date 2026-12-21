# Twiggy Genie

Order food from any AI assistant, over MCP.
AccioJob India AI Open — Round 2, AI Engineer (Build). Deadline 27 Dec 2026.

**Live link:** _TODO Day 2 (Vercel deploy)_
**Architecture:** see [ARCHITECTURE.md](./ARCHITECTURE.md)

Three pieces, one brain (`CommerceService`): a commerce backend seeded with
120 restaurants / 3,000 dishes, a remote MCP server at `/mcp` (Streamable
HTTP, bearer token per user), and the Genie web agent using the same tools.
Guardrails (allergen, diet, closed restaurant, ₹2,000 reconfirm, preview
confirmation gate, prompt-injection sanitising) are enforced in code for
every caller, not just in the agent prompt.

## Get a test token

```bash
curl -X POST https://<live-url>/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
# -> { "token": "twg_...", "profile": { ... } }
```

Use it as `Authorization: Bearer twg_...` for both the MCP endpoint (`/mcp`)
and the REST mirror (`/api/restaurants`, `/api/cart`, `/api/orders/...`).

MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order` (returns `confirmation_id`), `place_order` (requires `confirmation_id`
and `user_confirmed: true`; missing/false returns `USER_CONFIRMATION_REQUIRED`
and keeps the preview reusable), `track_order`, `cancel_order`.

Connect a real MCP client (remote Streamable HTTP, stateless) — e.g. Claude
Code: `claude mcp add --transport http twiggy https://<live-url>/mcp
--header "Authorization: Bearer <token>"`. No token → 401; tool errors come
back structured (`{ error: { code, message } }`, same codes as REST).

## Run locally

```bash
npm install
cp .env.example .env.local   # fill Supabase keys
# run supabase/migrations/0001_init.sql in the Supabase SQL editor, then:
npm run seed
npm run dev
```

No Supabase handy? `TWIGGY_DATA_MODE=memory npm run dev` serves the seeded
dataset from memory (state resets on restart; never use on Vercel).

## Tests

```bash
npm test          # node --test, no dependencies needed for the core logic
npm run typecheck # TypeScript, including Next.js-generated route types
npm run seed:dry  # validate the dataset without network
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
success, constraint violations, avg tool calls, latency, cost. No live run
yet — results will be pasted here after deploy (Day 4).

## Status

- [x] Day 1 (21 Dec): contract, schema + RLS, guardrails, commerce service,
      REST API, seed script, unit tests
- [x] Day 2 (22 Dec): MCP server at `/mcp` built locally (stateless
      Streamable HTTP, bearer auth, 8 tools, contract tests 40/40)
- [ ] Day 2 deploy: Vercel + seed live DB, verify with a real MCP client
- [x] Day 3 (23 Dec): Genie agent + chat UI built locally (streaming SSE,
      tool trace, live cart, preview→yes gates in code, tests 66/66;
      needs model key + deploy to verify live)
- [ ] Day 4 (24 Dec): evals ≥25/40, results in this README
- [ ] Day 5 (25 Dec): fixes, one bonus, walkthrough practice
