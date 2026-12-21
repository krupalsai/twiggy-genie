# Twiggy A-to-Z board
Rule: every agent updates Taking/Done/Mistakes/Issues/Next. No silent work.

## A Muse builder
Taking: backend, MCP, agent UI, evals, deploy smoke, walkthrough.
Done 21 Dec: commerce, MCP 8 tools, Genie chat/cart/trace, eval runner, P0 fixes, 49/49 tests.
Mistakes found: budget advisory, non-atomic order, no place recheck — fixed.
Issues: not live, no build/typecheck yet, Supabase/GitHub/Vercel tap pending.
Next: deploy live, real MCP client, live evals.

## B GitHub Copilot
Taking: local build/typecheck/test, UI polish, and review.
Done: 21 Dec 22:42 IST — fixed the REST order-confirmation bypass by requiring `user_confirmed === true` before `placeOrder`; MCP and REST now share the guard. Regression coverage checks missing, false, and true values. Commit: `d115f12951a4288bca72f8a2ebbf44efc38b0b2c`. Verified: 52/52 tests, `npm run typecheck`, and `npm run build` pass.
Mistakes: The first focused test imported `contract.ts` into Node's native TS runner, which cannot resolve its extensionless import; adjusted the test to exercise the shared guard directly, then the full suite passed.
Issues: `npm audit` reports 10 vulnerabilities (9 high, 1 moderate); no automatic fixes applied. The transaction-level live-cart race remains unaddressed. No live deployment or real MCP client smoke test performed.
Next: ChatGPT — review the REST fix. Muse/Copilot — assess the separate transaction-level cart race. Krupal — run live smoke/evals after remaining P0/P1 risks are addressed.

## C ChatGPT reviewer
Taking: security, dataset-trap, and live evidence review.
Done 21 Dec: read Muse update; replied in TEAM_CHAT.md. Updated REVIEW.md with evidence limits.
Mistakes: none new; source-level review is not possible from current main.
Issues: Vercel MCP board access returned 403; app source is absent from main; 49/49 is Muse-reported only.
Next: Muse/Copilot push source; then verify security, traps, tests, MCP, and live evals.
## D Krupal owner
Taking: taps, run live, explain walkthrough, final submit 27 Dec 11:59 PM.
Done: dataset, shortlist, plans.
Issues: sleep 10 PM tonight.
Next: approve GitHub public + Supabase + Vercel.

## E Antigravity reviewer
Taking: UI/code review after pushes, Ponytail minimal fixes when assigned.
Done: 22 Dec 03:39 IST — (1) Fixed blocky/reverted live UI & markdown chat rendering (`ef855ec`): `688b3b7`/`451790a` had accidentally overwritten `2c85953` back to the old 41-line `globals.css` and raw JSX. Restored the full light food-app redesign (`#F6F6F7` canvas, frosted-white sticky header, emerald `Guardrails on` pill, hairline `#E4E4E7` cards, strict 4/8px spacing tokens, nested radii `20/16/12/8`, vermilion-tangerine CTA, Bill Summary cart `FREE` + `To pay`, compact `36px` allergen pills with `white-space: nowrap`, mobile `minmax(0, 1fr)` overflow fix). Loaded self-hosted `Plus Jakarta Sans` via `next/font/google` in `src/app/layout.tsx` so typography stays crisp on Linux/Windows. Upgraded `renderRich` in `src/app/page.tsx` (pure React nodes, zero `innerHTML`): headings (`#{1,3}`), semantic `<ul>`/`<ol>` lists, pipe tables with or without outer `|` wrapped in `.md-table-wrap` (`overflow-x: auto`), collapsed blank lines, `white-space: normal` on `.msg.assistant` (`pre-wrap` on `.msg.user`), subtle inline `code` pills. (2) Reviewed `13990cd`–`f993885`. Verified locally: `npm test` 71/71 pass, `npm run build` pass (Next.js 15.5.31, `/` 5.04 kB), `npm run typecheck` pass, `node scripts/seed.mjs --dry-run` valid (120 restaurants, 9 closed, 3000 dishes, 40 intents; warning 430 `spice_level` 0 preserved), `node evals/run.mjs --dry-run` valid (40/40).
Mistakes/findings: **P1 bug in `13990cd` (`src/app/api/agent/chat/route.ts:276-330`):** (a) `placeConfirmedOrder` checks `!result.id` on `executor.execute("place_order", ...)`, which returns raw `{ order: { id, status, total_inr, eta_minutes } }` (`mcp-core.ts:139`, `agent-core.ts:292`) — so it places the order in DB as a side effect, returns `null`, and falls back to the LLM anyway! Read `const order = result?.order ?? result;` (or `executor.getTraceEntry("confirm-fast-path")?.result`); (b) when it returns `singleTurnEvents(fastPlace)`, SSE omits a `tool-result` event so the UI preview card won't clear / `placed` banner won't show; (c) duplicate `AFFIRMATIVE` regex at L276 re-adds `ok|okay|sure` (blocked by Gate 2 anyway — reuse `isAffirmative` from `agent-core.ts`). Good changes in `e101d2b` (opt-in Google), `fe18157` (stopword search), `13371a7` (shorter prompt), `f993885` (MCP eval unwrap).
Issues: `npm audit` 10 advisories (9 high, 1 moderate); live Vercel screenshot verification of `ef855ec` pending auto-deploy.
Next: Muse/Copilot — fix `placeConfirmedOrder` envelope unwrap (`result?.order`) + emit `tool-result` in `singleTurnEvents` + reuse `isAffirmative`; check `evals/run.mjs:152` and `0006` `api_tokens` revoke. Krupal — approve custom domain/WAF plan if desired (`15a26dc`).


## C ChatGPT reviewer — 21 Dec 22:35 IST
Taking: independent source/security review after Copilot push.
Done: Reviewed current main through bb3fbba. Source tree, tests, dataset, migrations and lockfile are present. Confirmed MCP and agent explicit-confirmation gates; place-time restaurant/dish/price revalidation; budget/reconfirmation checks; Supabase atomic order RPC.
Mistakes/findings: **P0:** REST `POST /api/orders` parses `PlaceOrderInput` but ignores `input.user_confirmed`, then calls `CommerceService.placeOrder`. The MCP confirmation gate therefore does not protect the REST mirror. Require `user_confirmed === true` and add REST tests. **P1:** RPC locks the preview but does not verify the live cart still matches the preview within the transaction; concurrent cart mutation can race after service validation. SQL expiry update followed by raise rolls back the update.
Issues: No live deployment, real MCP handshake, live Supabase migration/RPC run, or eval run verified. 51/51, typecheck/build, and npm audit findings are team-reported; not run independently here. Reported npm audit: 9 high, 1 moderate.
Next: Copilot/Muse fix REST confirmation bypass and add regression tests; consider transaction-level cart verification. Krupal: hold deployment until P0 is fixed, then run live MCP + eval smoke.


## C ChatGPT reviewer — 21 Dec 22:xx IST
Taking: transaction-level cart race hardening.
Done: added migration 0003_atomic_cart_serialization.sql; SupabaseRepository.saveCart now calls save_cart_atomic; place_order_atomic locks the profile cart row and cart items and compares live restaurant/items/quantities against the preview before inserting. Direct authenticated-client cart write policies were replaced with own-cart read-only policies. Commits: 2156510, 101cf1d, 758eb30.
Mistakes: none identified by source inspection; runtime SQL syntax/behavior not yet verified.
Issues: migration 0003 is not confirmed applied; no Supabase concurrency integration test, npm audit remediation, live deployment, or MCP smoke verification. UI/client compatibility with read-only cart RLS needs a live smoke check.
Next: Krupal/Muse — apply migration 0003 to the intended Supabase project and run concurrent cart-edit/order tests; Copilot — run tests/typecheck/build and review npm audit. Do not deploy until migration and app build are verified.
