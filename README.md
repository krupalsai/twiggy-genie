<p align="center">
  <img src="./public/banner.svg" alt="Twiggy Genie — Order food from any AI assistant, over MCP." width="100%" />
</p>

# Twiggy Genie

Order food from any AI assistant, over MCP.
AccioJob India AI Open — Round 2, AI Engineer (Build). Deadline 27 Dec 2026.

**Live website:** [https://twiggy-genie-theta-rouge.vercel.app](https://twiggy-genie-theta-rouge.vercel.app)  
**MCP endpoint:** `https://twiggy-genie-theta-rouge.vercel.app/mcp` (Streamable HTTP, session-based demo or personal bearer token)
**Connect page (one tap):** [https://twiggy-genie-theta-rouge.vercel.app/connect](https://twiggy-genie-theta-rouge.vercel.app/connect) — copy the MCP URL for Claude, or generate an optional personal token  
**Architecture:** see [ARCHITECTURE.md](./ARCHITECTURE.md)

## What AccioJob asked for

Same four names on the website first screen and here:

| Asked for | Built | Where to check |
|---|---|---|
| **MCP** | Remote MCP server, Streamable HTTP, URL-only demo profile (Bearer token optional for a personal profile), exactly 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` | `POST /mcp`, see connection steps below |
| **Agent** | Genie chat agent using the same tools, readable tool trace, live cart, preview first, order only after explicit yes | Live website `/`, `POST /api/agent/chat` |
| **Commerce** | Commerce backend seeded with 120 restaurants / 3,000 dishes; server-priced cart, preview, order, track, cancel | REST mirror + Supabase, `CommerceService` |
| **Guardrails** | Allergen, diet, closed restaurant, budget / ₹2,000 reconfirm, preview + explicit `user_confirmed: true` gate, catalog text treated as data not instructions — enforced in server code for every caller, not just in the prompt | `/guardrails`, tests, evals below |

One brain (`CommerceService`) serves MCP, Agent and Commerce, so Guardrails
cannot be bypassed by choosing a different caller.

## Try a simulated order

1. Open the [website](https://twiggy-genie-theta-rouge.vercel.app) and create a Bengaluru vegetarian demo profile with a ₹400 budget. Enter both coordinates for a location-specific estimate or leave both blank for city-centre estimates.
2. Ask for **dosa under ₹300**. Check the tool results, item, quantity, bill and ETA. Price questions are read-only.
3. Choose **Not yet** to decline. A later “yes” cannot use that dismissed preview. Ask for **preview cart** to review it again, then approve.
4. Try [Browse](https://twiggy-genie-theta-rouge.vercel.app/browse) for manual cart edits. Totals above the profile budget or ₹2,000 require two distinct approvals. Paste `track <order-id>` or `cancel <order-id>` into chat. Cancellation is available during PLACED and ACCEPTED.

Orders are simulations. No payment or real delivery occurs. Catalog constraints use the dataset’s declared attributes. Use synthetic profiles only.

## Connect over MCP

For a URL-only client such as Claude, add a custom connector using this URL and leave the OAuth fields empty.

```text
https://twiggy-genie-theta-rouge.vercel.app/mcp
```

A successful anonymous `initialize` returns a private `Mcp-Session-Id`. Send it on subsequent requests. Each session has a separate cart and a default Bengaluru vegetarian profile with a peanut exclusion and ₹400 budget. Without initialization or a bearer credential, clients can discover tools and browse the catalog. An invalid supplied credential is rejected.

### Get a test token

Use [Connect](https://twiggy-genie-theta-rouge.vercel.app/connect) or create a fresh seven-day test profile.

```bash
curl -sS https://twiggy-genie-theta-rouge.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
```

Supply `Authorization: Bearer <token>` to use that profile with MCP, REST or the agent. Keep tokens and session IDs private. A bearer header takes precedence over a demo session.

```bash
curl -sS https://twiggy-genie-theta-rouge.vercel.app/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Call `get_menu` with `R001`, then `add_to_cart` with `D0001` and `qty: 1`. Show the result of `preview_order` before seeking consent. External clients must obtain the user's approval before sending `user_confirmed: true` with the returned `confirmation_id` to `place_order`. Ask again for high totals before sending `reconfirmed: true`. Retries with a used ID return the original order. See [architecture and contracts](ARCHITECTURE.md).

## Run locally

Use Node.js 22.18+ and npm. The build downloads Plus Jakarta Sans. For a disposable demo, put `TWIGGY_DATA_MODE=memory` in `.env.local`. Configure a model provider for AI selection. Without a provider, the app shows matching options and leaves cart selection to Browse.

```bash
npm ci
npm run dev
```

For persistent storage, copy `.env.example` to `.env.local` and configure the Supabase URL and server-only service key. On a fresh project, apply the eight SQL files in [supabase/migrations](supabase/migrations) once in numeric order through `0008_cart_version.sql`. Leave memory mode disabled. Then seed and start the server.

```bash
node --env-file=.env.local scripts/seed.mjs
npm run dev
```

Providers run in order when configured. Cloudflare Workers AI uses `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Groq uses `GROQ_API_KEY`. Google requires both `GOOGLE_GENERATIVE_AI_API_KEY` and `GOOGLE_MODEL`. The model can select only a server-filtered candidate. A failed provider cannot add a fallback dish.

## Tests and evaluation

```bash
npm test
npm run typecheck
npm run seed:dry
npm run eval:dry
npm run build
node evals/run.mjs --mode agent --base-url http://localhost:3000
```

The 40 intents are unchanged. The local scripted MCP and REST runs each passed **35/40** expected checks. The full catalog check found 17 fulfilled orders, 17 explained no-matches and six clarification requests. Five expected checks require a result that cannot be fulfilled as written. Pune has no paneer biryani for case 5, Delhi and Pune lack chicken biryani for 15 and 29, and Mumbai and Hyderabad lack a qualifying dessert for 20 and 34. These cases retain their failed checks. The service asks before substituting.

Scripted results describe tool behavior. See [evaluation methods and historical model reports](evals/README.md) for separate model measurements. The original dataset includes 430 dishes with spice level zero. The seed preserves those values and all original IDs.
