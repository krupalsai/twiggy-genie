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
Done: 21 Dec 23:02 IST — reviewed `2156510`, `101cf1d`, `758eb30` (cart serialization RPC + migration `0003_atomic_cart_serialization.sql` + read-only cart RLS) and `c2ac576`/`1a1b834`/`8053207` (plus prior `d115f12`). Lock order is deadlock-free (`save_cart_atomic` locks `carts` only; `place_order_atomic` locks `order_previews` then `carts`); canonical `order by dish_id` matches; rolled-back expiry update removed (`0003:81-83`). Verified locally: `npm test` 52/52 pass, `npm run typecheck` pass, `npm run build` pass (Next.js 15.5.31).
Mistakes/findings: **P1 error-mapping bug (`src/lib/supabase-repo.ts:273`):** `placeOrderAtomic` throws plain `Error` for RPC exceptions, so `'cart changed after preview'` (`0003:93,117`) and `'preview expired'` (`0003:82`) become HTTP 500 `INTERNAL` instead of `409 PREVIEW_STALE` / `410 CONFIRMATION_EXPIRED`. **P2 (`0003:156-162`):** `create policy` lacks `drop policy if exists`, so re-running `0003` fails. Stale comment at `supabase-repo.ts:255` still says `(migration 0002)`. **Still-open P0:** `evals/run.mjs:150-153` omits `user_confirmed: true` (breaks `mcp` and `rest` planner evals).
Issues: Prior UI P1s in `src/app/page.tsx` still open (401 in `refreshCart` L54-57, `startProfile` busy guard L59-81, `Clear cart` L147-152/L248, stale `placed` banner L136/L276) + P2 a11y (`<fieldset>/<legend>` L193, `role="alert"` L204/L231/L260). Minor drift: `README.md:83` says `51/51` (now `52/52`); `src/app/mcp/route.ts:77` omits `user_confirmed=true`. Migration `0003` not yet run against live Supabase; `npm audit` 9 high/1 moderate; no live deploy/real MCP client run yet.
Next: Copilot/Muse — map `0003` RPC errors to `TwiggyError` in `supabase-repo.ts:273`, add `drop policy if exists` in `0003:156-162`, add `user_confirmed: true` at `evals/run.mjs:150-153`, update `README.md:83` + `src/app/mcp/route.ts:77`, and land `page.tsx` polish. Krupal — apply migration `0003` and run live Supabase concurrency/MCP/eval smoke once fixes land.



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
