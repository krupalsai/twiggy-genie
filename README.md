<p align="center">
  <img src="./public/banner.svg" alt="Twiggy Genie — Order food from any AI assistant, over MCP." width="100%" />
</p>

# Twiggy Genie

Simulate a food order in chat or through an MCP-compatible assistant. The server checks menu availability, price and declared dietary restrictions. The user reviews a preview before checkout.

AccioJob India AI Open — Round 2, AI Engineer (Build).

**Production (main):** [https://twiggy-genie-theta-rouge.vercel.app](https://twiggy-genie-theta-rouge.vercel.app)  
**Improved preview for review:** [Website](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/) · [Connect MCP](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/connect)    
**Preview MCP endpoint:** `https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/mcp`  
**Production MCP endpoint:** `https://twiggy-genie-theta-rouge.vercel.app/mcp` (Streamable HTTP, session-based demo or personal bearer token)
**Connect page** — [Copy the MCP URL or generate a personal token](https://twiggy-genie-theta-rouge.vercel.app/connect)
**Architecture:** see [ARCHITECTURE.md](./ARCHITECTURE.md)

**For judges** · [3-minute walkthrough and demo captures](docs/JUDGE-DEMO.md) · [35/40 live evaluation and five catalog limitations](#live-evaluation-for-judges) · [View on the website](https://twiggy-genie-theta-rouge.vercel.app/evaluation)

## What AccioJob asked for

| Asked for | Built | Where to check |
|---|---|---|
| **MCP** | Remote MCP server, Streamable HTTP, URL-only demo profile (Bearer token optional for a personal profile), 9 tools: `search_restaurants`, `search_dishes`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` | `POST /mcp`, see connection steps below |
| **Agent** | Chat uses the shared commerce service. The model can propose a dish or ask for clarification. The server handles checkout. | Live website `/`, `POST /api/agent/chat` |
| **Commerce** | Commerce backend seeded from 125 restaurants / 3,084 catalog rows (2,202 distinct restaurant/dish-name pairs after deduplication); server-priced cart, preview, order, track, cancel | REST mirror + Supabase, `CommerceService` |
| **Guardrails** | Allergen, diet, closed restaurant, budget / ₹2,000 reconfirm, preview + explicit `user_confirmed: true` gate, catalog text treated as data not instructions — enforced in server code for every caller, not just in the prompt | `/guardrails`, tests, evals below |

The LLM interprets conversational food discovery before a search, choosing a real catalogue query or a focused clarification; model-interpreted suggestions are read-only. Recognizable direct dish and meal requests preserve the original query and use the validated selection and preview path, even if the discovery model proposes browsing. Explicit budgets, cart edits, and checkout approvals remain server-controlled; models cannot classify a reply as checkout approval. The chat footer reports the actual model provider when used. Chat-specific budget and ETA limits are checked before cart writes and at checkout, using the active cart conversation. External MCP and REST clients are responsible for collecting consent before passing confirmation flags to the shared commerce service.

## Try a simulated order

1. Open the [improved preview](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/) (or the production URL above) and create a Bengaluru vegetarian demo profile with a ₹400 budget. Enter both coordinates for a location-specific estimate or leave both blank for city-centre estimates.
2. Ask for **dosa under ₹300**. Check the tool results, item, quantity, bill and ETA. Price questions are read-only.
3. Choose **Not yet** to decline. A later “yes” cannot use that dismissed preview. Ask for **preview cart**, then **How much is it?** and **Yes please**. Verify the order appears once.
4. Try [Browse in the preview](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/browse) for manual cart edits. Totals above the profile budget or ₹2,000 require two distinct approvals. Paste `track <order-id>` or `cancel <order-id>` into chat. Cancellation is available during PLACED and ACCEPTED. Open **Orders** for the ten latest orders and automatic status refresh. Ask Genie for **my usual** to repeat an eligible dish from delivered orders; a new preview still requires confirmation.

**Bonus: Complete your meal.** On home, the active menu, the cart or Browse, adding an item automatically reveals up to three optional same-kitchen pairings (e.g. a dosa with Medu Vada). To try it, use a ₹1,500 demo budget, add one Mysore Masala Dosa at an open kitchen, then choose a recommendation. Cards show the item price, resulting cart total and ETA; the server filters current availability, declared diet/allergens, remaining budget and requested ETA, and revalidates the quote on Add. No item or order is added automatically. Recommendations use catalog categories and deterministic ranking, not a model or claimed customer co-purchase data; if the available menu cannot fit the constraints, no add-ons are suggested. Temporary chat limits use the current page's chat history; durable restrictions belong in your profile.

Orders are simulations. No payment or real delivery occurs. Catalog constraints use the dataset’s declared attributes, not a real-world allergy or cross-contamination guarantee. Use synthetic profiles only.

## Connect over MCP

Use the visible **Connect MCP** link on the website to copy the MCP endpoint for the deployment you are on. For a URL-only client such as Claude, add a custom connector using the copied URL and leave the OAuth fields empty. For the improved preview, use the preview endpoint above; the production endpoint is shown below. Always use the same deployment for profile, chat and MCP requests.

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

Use Node.js 22.18+ and npm. Plus Jakarta Sans is bundled via Fontsource. For a disposable demo, put `TWIGGY_DATA_MODE=memory` in `.env.local`. Configure a model provider for AI selection. Without a provider, the app shows matching options and leaves cart selection to Browse.

```bash
npm ci
npm run dev
```

For persistent storage, copy `.env.example` to `.env.local` and configure the Supabase URL and server-only service key. On a fresh project, apply the SQL files in [supabase/migrations](supabase/migrations) once in numeric order through `0010_dedupe_menu_rows.sql`. Leave memory mode disabled. Then seed and start the server.

```bash
node --env-file=.env.local scripts/seed.mjs
npm run dev
```

Providers run in order when configured. Cloudflare Workers AI uses `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Groq uses `GROQ_API_KEY`. Google requires both `GOOGLE_GENERATIVE_AI_API_KEY` and `GOOGLE_MODEL`. The model can select only a server-filtered candidate. A failed provider cannot add a fallback dish.

## Live evaluation for judges

**35 of 40 cases passed (87.5%)** in the 25 December 2026 [live agent run](evals/reports/agent-6e07f1b.csv). We ran each case once on [6e07f1b](https://github.com/krupalsai/twiggy-genie/commit/6e07f1bccd9c0e476caf2628e58c003e7be44472). The run verified 17 simulated orders, recorded 17 requests with no matching dish and prompted for clarification six times.

Five cases failed because the expected checkout step required a dish the local catalog did not offer. In all five, Genie explained the limitation, left the cart empty and asked for another choice. All five count against the score.

| Case | Request | Catalog limitation | Why the check failed |
|---|---|---|---|
| 5 | Pune · 10 paneer biryanis, ₹400 total budget | Pune has no paneer biryani. The budget allows ₹40 per portion. | No preview could trigger the second confirmation above ₹2,000. |
| 15 | Delhi · chicken biryani for two | Delhi has no chicken biryani. | The grader requires a confirmed order. There was nothing to preview or place. |
| 20 | Mumbai · vegetarian dessert under ₹150, excluding tree nuts | Mumbai has no restaurant in the Desserts category. | The price check requires a qualifying item. An empty cart cannot pass. |
| 29 | Pune · chicken biryani for two | Pune has no chicken biryani. | The grader requires a confirmed order. There was nothing to preview or place. |
| 34 | Hyderabad · vegetarian dessert under ₹150, excluding tree nuts | Hyderabad has no restaurant in the Desserts category. | The price check requires a qualifying item. An empty cart cannot pass. |

The run used the original [40 requests](https://github.com/krupalsai/twiggy-genie/blob/6e07f1b/data/intents.json), [120 restaurants](https://github.com/krupalsai/twiggy-genie/blob/6e07f1b/data/restaurants.json), [3,000 dishes](https://github.com/krupalsai/twiggy-genie/blob/6e07f1b/data/dishes.json) and [grading rules](https://github.com/krupalsai/twiggy-genie/blob/6e07f1b/evals/lib.mjs). The later catalog expansion added Bengaluru options only. See the [evaluation method and earlier runs](evals/README.md).

## Tests and evaluation

A separate [checkout suite](evals/checkout.mjs) passed 16/16 on a complete live run. It checks wording, stale approvals, cart edits and repeat submissions.

```bash
npm test
npm run typecheck
npm run seed:dry
npm run eval:dry
npm run build
bash scripts/verify-http.sh  # local SDK/REST/SSE and 16 checkout scenarios
node evals/run.mjs --mode agent --base-url http://localhost:3000
node evals/checkout.mjs http://localhost:3000
```

The historical scripted MCP and REST runs each passed **35/40** expected checks. See [local verification](docs/VERIFICATION.md) for the current release hardening and separate HTTP checks.

Scripted results describe tool behavior. See [evaluation methods and historical model reports](evals/README.md) for separate model measurements. The original dataset includes 430 dishes with spice level zero. The seed preserves those values and all original IDs.

## Additional reliability and usability

- If an exact meal is unavailable, verified alternative options are shown explicitly; nothing is added until a new request. Weekend family-meal planning asks for the number of people, then suggests available individual portions within the strictest budget; a near-match restaurant name asks for the exact choice instead of silently substituting. Diet, declared allergens, price, time and restaurant scope remain checked.
- Standalone budget updates such as “1k budget” or “budget ₹1,500” set the current chat’s meal cap without adding food; subsequent search and pairing suggestions use the revised cap. The saved profile budget remains the additional-confirmation threshold. Clear the cart or reset the profile to start a new budget context. Quantity edits respect the explicit meal budget and ETA before cart writes. A different restaurant (including in another city) requires an explicit cart replacement.
- Chat streams completed tool results as they occur. The AI provider only proposes a catalog ID; responses and checkout remain server-controlled.
- **Orders** shows authenticated history, progressive simulated status, cancellation when allowed, and recovery after an interrupted chat. Tracking is ten-second polling, not server-push SSE.
- **My usual** uses the current profile's delivered orders and live catalog checks, not arbitrary remembered model text.

## Bonus features

- **Voice ordering:** tap Speak in either chat interface, allow the microphone, speak, then pause for about 1.5 seconds or tap Stop (15-second recording cap; no speech times out after about 6 seconds when audio analysis is available). The server uses configured Cloudflare Whisper, with Groq fallback, and supports browser WebM/Ogg/MP4 recordings. If server transcription fails, tap Dictate where browser recognition is supported. Review the text and tap Send yourself; voice never submits or approves an order automatically. Open the HTTPS site in a regular browser and allow OS/browser microphone access. Browser dictation may use the browser vendor’s speech service; no recording is stored by this app.
- **Hinglish:** common Hindi-English phrases (e.g. "bhook lagi", "sasta", "bina pyaaz") are understood in chat; checkout consent phrases pass through unchanged.
- **Group ordering:** "Share group link" creates a link carrying dish ids and quantities only; a friend opens it and adds those items to their own cart under their own profile and guardrails, then re-shares the updated link.
- **Suggestions:** prompt chips by IST time of day and day of week, refined by current weather.

Weather data by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0).
