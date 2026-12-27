# Verification: reliability and competitor-gap work

This revision builds on the existing Next.js, Supabase and MCP architecture; it does not replace the service, catalog, or historical grader.

## Reproduce on a disposable local instance

```bash
npm ci
npm test
npm run typecheck
npm run seed:dry
npm run eval:dry
npm run build
bash scripts/verify-http.sh
```

The HTTP script starts a local memory-backed server bound to 127.0.0.1, sets a fixed restaurant-hours clock, and removes model credentials from its environment. It uses the official MCP SDK and fresh synthetic profiles, verifies the actual REST and streaming chat endpoints, and runs the original sixteen checkout regressions. No shared production state or live model service is used. CI runs these same steps.

## Historical local results (earlier 27 December revisions, not the current release candidate)

| Check | Result |
|---|---|
| Unit/regression suite | 146/146 passed |
| TypeScript | Passed |
| Production build | Passed |
| Seed + intent validation | 125 restaurants, 3,084 rows (2,202 unique menu rows), 40 intents |
| Real local HTTP SDK/REST/SSE | 7/7 check groups passed |
| Chat checkout | 16/16 passed |
| Scripted MCP evaluation | 35/40, 17 orders; 17 no-match; 6 clarified |
| Scripted REST evaluation | 35/40, 17 orders; 17 no-match; 6 clarified |
| Browser smoke | Local Chromium executable unavailable; first remote desktop pass, mobile drawer obstructed checkout; corrected and rerun required |

The [sanitized per-case report](../evals/reports/2026-12-27-local-mcp-rest.csv) contains both scripted runs, without tokens/order IDs. Both returned the same five catalog-limited failures as the earlier benchmark. Neither is a live AI test. The browser script needs Playwright and Chromium; run `RUN_BROWSER_SMOKE=1 bash scripts/verify-http.sh` after installing them. To reproduce both scripted evaluations, use `RUN_FULL_EVAL=1 bash scripts/verify-http.sh`.

## What is checked

- MCP tool discovery, catalog safety, shared REST/MCP cart state, per-user isolation, invalid and cross-user previews, idempotent order placement, order tracking/cancellation, and SSE tool-result/done events.
- Deterministic approval: conditional, negative, ambiguous and injected replies cannot authorize simulated checkout.
- Cart changes preserve explicitly requested budgets and ETA limits, including follow-up quantity edits in the current chat. A rejected edit preserves the existing basket.
- Unavailable exact meals produce verified, separately labelled alternatives; no substitute is added automatically.
- Repeat ordering uses delivered orders owned by the authenticated profile, filters them against current profile and availability, and requires a fresh preview.
- Switching restaurants cannot silently clear a cart; user confirmation is required for replacement.
- Orders page polls the owner-scoped history/tracking routes. The app no longer claims that nothing was ordered when the connection drops before a final response.

## Remaining boundaries

The historical 35/40 live agent result remains unchanged: five official cases have catalog conflicts under the original grading rules. A safe refusal or suggestion is not a fabricated successful order. A new provider-backed evaluation against the deployed service is necessary to measure the updated agent. Local mocked selection and scripted MCP/REST paths are not equivalent to model evaluation.

The demo uses synthetic profile tokens. The orders UI refreshes by polling rather than push events. Durable diet/allergen preferences belong to the authenticated profile; meal-specific limits in chat are contextual and depend on the provided active-cart history. The simulated catalog cannot certify actual food allergens, cross-contamination, delivery estimates or restaurant inventory. No real payment or delivery is implemented. The local test clock is only applied in memory mode.

No external competitor code, assets, or datasets have been incorporated.


## Cart-aware meal pairings

The POST /api/cart/recommendations route reads an authenticated cart and fresh menu; optional selection with an exact cart version and total explicitly adds one item. Up to three distinct dishes are ranked by complementary food category, then price/rating; no invented food, discounts or popularity statistics. A stale quote, changed basket, closed kitchen, blocked diet/allergen, exceeded budget or ETA, or unsupported exclusion fails closed. Existing preview IDs become stale after an add; checkout remains separate. Tests cover ranking, read-only behavior, filtering, identity isolation, explicit add and forged/stale quotes. Browser smoke covers the main cart and Browse at both resolutions. Profile restrictions are durable; optional chat context is page-local and does not survive a reload. These recommendations use rules rather than an external AI call.

Pairing revision local verification: 151/151 unit/regression tests, TypeScript and production build passed; 8/8 HTTP groups and 16/16 checkout cases passed. Local Chromium executable was unavailable; the updated desktop/mobile browser smoke is run by GitHub CI. The official dataset and evaluation scorer remain unchanged.


## Microphone reliability

Voice uses the authenticated transcription endpoint with bounded requests, correct Cloudflare base64 JSON, correct Groq multipart extensions, and a second-click browser speech fallback when supported. Recordings stop after a detected 1.5-second speech pause, or at a 15-second hard cap; about 6 seconds of silence before speech is rejected when analysis is available. Browser dictation retains a separate 12-second limit; closing the chat or cancelling releases the microphone and aborts outstanding transcription. A transcript only populates the editable composer. Unit tests mock Cloudflare/Groq. HTTP smoke verifies authorization, content type, empty audio, and no-provider behavior. Browser smoke uses a synthetic Chromium microphone with mocked transcription and browser dictation, at desktop/mobile widths; it verifies no automatic cart/order mutations, outage recovery and permission errors. Physical-device microphone permissions, real iOS/Safari capture and production provider quotas/credentials must still be tested on real devices. The same feature is available in the Browse chat.

## Current release candidate

Preview: [website](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/) · [MCP connection](https://twiggy-genie-git-improve-dec-bd8af1-student-platform-s-projects.vercel.app/connect).

- Original responsive storefront and compact chat with verifiable catalogue cards, expandable tool traces, review-only voice transcripts, and an origin-specific MCP connection page.
- Budget shorthand (1k and 2k), family meal planning, typo clarification, and persistent tightening of dietary constraints within discovery history. No automatic substitute purchase.
- Bounded provider-backed LLM discovery; the server validates query, returned catalogue items, budgets, diet, allergens and checkout consent. A live Groq smoke test before this release synchronization verified vague-craving search and clarification; a separate live MCP initialization listed nine tools.
- The prior preview audit ran 183 available offline tests (one dependency-specific schema test excluded because local dependency downloads failed), plus live read-only MCP and discovery checks. This is not a clean full-suite result.
- Check the [latest CI runs](https://github.com/krupalsai/twiggy-genie/actions) for the exact candidate commit, including npm install, the unmodified full tests, typecheck, build, HTTP smoke, and browser captures. A successful Vercel deployment alone does not establish that suite passed.
- No new full provider-backed 40-case score is claimed. Local scripted evaluation is separate from live model evaluation.

A partial live evaluation of the first synchronized candidate surfaced a regression: some direct meal requests were incorrectly turned into read-only discovery. It was stopped early rather than represented as a full score. The corrected direct request routing preserves the original query and validated preview; regression tests exercise delegated and literal requests, exploratory search, and read-only queries. A fresh live run is required for the corrected candidate.

Candidate `4d31b9a` passed [full CI](https://github.com/krupalsai/twiggy-genie/actions/runs/52094504180) (187 tests, 9 HTTP groups, 16 checkout cases and desktop/mobile browser/voice smoke), [CodeQL](https://github.com/krupalsai/twiggy-genie/actions/runs/52094504290) and Vercel. A fresh provider-backed run executed the first 22 of 40 cases before execution-network access was blocked: 18 passed, three catalog-limited failures (5, 15, 20), and one unclear response on a blocked egg-fried-rice request (12). This is a partial run, not an updated 40-case score. Polite direct food requests now preserve their literal query and return verified alternatives if no match; a focused regression test covers that case. The unchanged official grader and seed remain the source of benchmark truth.
