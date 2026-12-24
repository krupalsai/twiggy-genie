<p align="center">
  <img src="./public/banner.svg" alt="Twiggy Genie — Order food from any AI assistant, over MCP." width="100%" />
</p>

# Twiggy Genie

Order food from any AI assistant, over MCP.
AccioJob India AI Open — Round 2, AI Engineer (Build). Deadline 27 Dec 2026.

**Live website:** [https://twiggy-genie-theta-rouge.vercel.app](https://twiggy-genie-theta-rouge.vercel.app)  
**MCP endpoint:** `https://twiggy-genie-theta-rouge.vercel.app/mcp` (Streamable HTTP, stateless — **URL only, no API key needed**: no credentials = fixed demo profile, see below)  
**Connect page (one tap):** [https://twiggy-genie-theta-rouge.vercel.app/connect](https://twiggy-genie-theta-rouge.vercel.app/connect) — copy the MCP URL for Claude, or generate an optional personal token  
**Architecture:** see [ARCHITECTURE.md](./ARCHITECTURE.md)

## What AccioJob asked for

Same four names on the website first screen and here:

| Asked for | Built | Where to check |
|---|---|---|
| **MCP** | Remote MCP server, Streamable HTTP, URL-only demo profile (Bearer token optional for a personal profile), exactly 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` | `POST /mcp`, section 2 below |
| **Agent** | Genie chat agent using the same tools, readable tool trace, live cart, preview first, order only after explicit yes | Live website `/`, `POST /api/agent/chat` |
| **Commerce** | Commerce backend seeded with 120 restaurants / 3,000 dishes; server-priced cart, preview, order, track, cancel | REST mirror + Supabase, `CommerceService` |
| **Guardrails** | Allergen, diet, closed restaurant, budget / ₹2,000 reconfirm, preview + explicit `user_confirmed: true` gate, catalog text treated as data not instructions — enforced in server code for every caller, not just in the prompt | `/guardrails`, tests, evals below |

One brain (`CommerceService`) serves MCP, Agent and Commerce, so Guardrails
cannot be bypassed by choosing a different caller.

## 1. Connect Claude with ONLY the URL (no API key)

Claude.ai → Settings → Connectors → **Add custom connector** → paste only:

```text
https://twiggy-genie-theta-rouge.vercel.app/mcp
```

Leave OAuth client id/secret empty. There is no API-key field and none is
needed: a connection with no credentials runs as a fixed **demo profile**
(vegetarian, peanut allergy, Bengaluru, ₹400 budget, shared demo cart), and
the server instructions tell Claude it is the demo profile. All guardrails
(allergen, diet, closed, budget, preview + explicit yes) still apply.

A token is **optional**, only for your own personal profile (your city /
diet / allergens / budget, your own cart) in clients that support a header
(Claude Code, Cursor, VS Code, curl): get one from `/api/eval/token` below
and send it as `Authorization: Bearer <token>`. A supplied-but-invalid
token still returns `401` — it never silently falls back to demo.

<a id="get-a-test-token"></a>

### Optional: get a personal test token (`/api/eval/token`)

Easiest: open the [connect page](https://twiggy-genie-theta-rouge.vercel.app/connect)
and tap **Generate my token** (defaults: vegetarian, peanut allergy,
Bengaluru, ₹400 budget; token expires in 7 days). Or use curl:

Create a fresh test profile and bearer token:

```bash
curl -sS -X POST https://twiggy-genie-theta-rouge.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
# -> { "token": "twg_...", "profile": { ... } }
```

Use the returned token as `Authorization: Bearer <token>` for a personal
profile on the MCP endpoint (`/mcp`), and for the REST mirror
(`/api/restaurants`, `/api/cart`, `/api/orders/...`), which always requires
a token.

- MCP with no `Authorization` header → demo profile (above), tools work.
- MCP with an invalid supplied token → `401` (`UNAUTHORIZED`).
- REST/agent with a missing or invalid token → `401` (`UNAUTHORIZED`).
- Optional aliases accepted on token mint: `budget` or `budget_inr`,
  case-insensitive `city`/`diet`, and common allergen synonyms.

## 2. Connect over MCP (`/mcp`)

The MCP server uses stateless **Streamable HTTP** (`POST /mcp` only; `GET`/`DELETE` return `405`).
No header = demo profile; `Authorization: Bearer <token>` = personal profile.

**Claude (web/mobile):** Add custom connector with only the URL above —
no API key, no OAuth fields.

**Claude Code (personal profile):**

```bash
claude mcp add --transport http twiggy https://twiggy-genie-theta-rouge.vercel.app/mcp \
  --header "Authorization: Bearer <token>"
```

**Quick `tools/list` check via `curl` (no token — demo profile):**

```bash
curl -sS -X POST https://twiggy-genie-theta-rouge.vercel.app/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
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

### Connect with your AI agent

Choose your AI client. The install links prefill the Twiggy Genie MCP
endpoint; review the server and confirm. No authentication setup is needed
for the demo profile.

| AI client | Connect |
|---|---|
| Claude (cloud, web/mobile) | [**Connect Twiggy Genie to Claude**](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Twiggy%20Genie&connectorUrl=https%3A%2F%2Ftwiggy-genie-theta-rouge.vercel.app%2Fmcp) |
| Cursor (desktop) | [**Install in Cursor**](cursor://anysphere.cursor-deeplink/mcp/install?name=twiggy-genie&config=eyJ1cmwiOiJodHRwczovL3R3aWdneS1nZW5pZS10aGV0YS1yb3VnZS52ZXJjZWwuYXBwL21jcCJ9) |
| VS Code / GitHub Copilot (desktop) | [**Install in VS Code**](vscode:mcp/install?%7B%22name%22%3A%22twiggy-genie%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Ftwiggy-genie-theta-rouge.vercel.app%2Fmcp%22%7D) |
| ChatGPT | [**Open MCP setup instructions**](https://developers.openai.com/api/docs/guides/custom-mcp-server) — add a custom MCP server on ChatGPT web; there is no supported public one-click prefill link for this flow. |

#### Authentication: not required for the demo profile

Claude.ai's custom-connector UI has no Bearer-token field, so Twiggy Genie
does not require one: **connect with only the URL** and you get the fixed
demo profile (vegetarian, peanut allergy, Bengaluru, ₹400 budget). Leave
any OAuth client id/secret fields empty — there is no OAuth flow to fill in.

For a **personal profile** in a client that supports request headers
(Claude Code, Cursor, VS Code, curl):

1. Generate a token using [the test-token instructions](#get-a-test-token) or the [connect page](https://twiggy-genie-theta-rouge.vercel.app/connect).
2. Add the request header `Authorization: Bearer <your-token>` in the AI
   client's secure MCP authentication settings (for Cursor/VS Code, the
   generated server configuration's `headers` field).
3. Review the connector's requested access and confirm the installation.

A supplied-but-invalid token returns `401` (`UNAUTHORIZED`); it never
silently falls back to the demo profile. The demo cart is shared between
no-credential connectors, so use a personal token for a private cart.

The `/api/eval/token` endpoint creates a synthetic test profile, not a
production customer identity. Use it only for demos and testing. Never put
a real token in a README, install URL, prompt, screenshot, or source control.

ChatGPT custom MCP setup is currently a manual web flow on ChatGPT web.
Current availability is limited to Business, Enterprise, and Edu
workspaces, subject to workspace permissions; consumer plans such as
Free/Go/Plus/Pro cannot assume access to custom MCP connections. The AI
client must support remote MCP over Streamable HTTP.

#### After connecting

Use this prompt to start the ordering workflow:

```text
Use the connected Twiggy Genie MCP server. Discover its tools, then help me
find restaurants and menus that match my dietary preferences, allergens,
city, and budget. Add only suitable dishes to my cart and show me the cart.
Before placing an order, call preview_order and show the complete order and
total. Never call place_order until I explicitly confirm that exact preview
in this conversation. For totals above ₹2,000 or above my budget, obtain the
additional reconfirmation required by the server. Never claim an order was
placed unless the tool confirms success.
```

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
- **Model-driven agent (`--mode agent`).** Live deployment, 40 cases, slow
  paced 60s between cases (Groq per-minute limits), measured 22 Dec 2026
  after completion fixes (meal/allergen search words, server pre-search,
  completion + provider-error fallback; commit `37e5424`):
  **27/40 = 67.5%**, report in
  [`evals/reports/2026-12-22-agent-live-40-slow.json`](evals/reports/2026-12-22-agent-live-40-slow.json).
  Avg 3.3 tool calls/case; latency avg 34.5s, p50 37.5s, p95 50.9s.
  Violations (overlapping): refuse_or_alternative 7, confirm_before_order 2,
  max_total 2, diet_ok 1, asks_again_above_2000 1; provider errors 0 in the
  graded run. Cost unknown (pricing not configured in the runner).
  Previous run before these fixes: 18/40 = 45.0%
  ([`evals/reports/2026-12-22-agent-live-40.json`](evals/reports/2026-12-22-agent-live-40.json)).
  Remaining failures are mostly refusal/alternative wording when a safe
  alternative was added, plus budget/confirmation completion — not server
  guardrails letting unsafe items through.

## Judge walkthrough

1. Open the [live website](https://twiggy-genie-theta-rouge.vercel.app).
2. Create a synthetic profile (for example: Bengaluru, vegetarian, no
   allergens, budget ₹400). The budget field is pre-filled with ₹400 and can
   be edited before starting.
3. Try a suggestion chip or type a dish request. Live check 22 Dec 2026:
   Groq `openai/gpt-oss-120b` returned 200, previewed Pani Puri at ₹92,
   and asked for confirmation before placing anything.
4. The agent previews first and waits for an explicit yes; it does not
   place the order in the preview turn.
5. Use the website's **View guardrails** link to open `/guardrails` for a plain-language
   explanation of the server-side protections. `/mcp` is a POST-only Streamable
   HTTP endpoint; a browser GET returns `405` by design. Use the POST
   `tools/list` example above to inspect MCP instead.

Guardrail behaviour was verified separately against the live deployment
22 Dec 2026: allergen and diet blocks, budget reconfirmation, the
`user_confirmed` gate, and injection sanitisation (see TEAM_CHAT.md).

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
      preview→yes gates in code; local test count 74/74 at that check
      (`npm test`, 22 Dec; later agent/provider tests added after it).
      Live Groq chat verified 22 Dec: 200, preview ₹92, confirmation asked.
- [x] Day 4 eval: scripted reference planner, MCP mode, live deployment,
      22 Dec 2026 03:49 IST: 38/40 = 95.0%. Not an LLM agent score.
      Raw report: `evals/reports/2026-12-22-mcp-live-40.json`.
- [x] Day 5 UI fixes (22 Dec): budget pre-filled with a real ₹400 value;
      homepage guardrails link and `/guardrails` explainer page added; README
      walkthrough refreshed. Production browser smoke confirmed the value and
      page; no profile or order was submitted.
- [x] Day 5 agent fixes (22 Dec): fast-path order response is unwrapped and
      emits the tool-result event so the UI can clear preview and show the
      placed state. Vercel production build is READY at commit `0b99772`;
      build/type validation passed.
- [x] Model-driven agent eval: 27/40 = 67.5% live, raw report in Evals above.
- [ ] Remaining: verify migration `0005`.
