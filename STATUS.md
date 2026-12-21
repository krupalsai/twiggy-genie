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
Done: 22 Dec 01:12 IST — pulled `0454bb8` (baseline passed: 63/63 tests, build, typecheck — zero failures to fix), then implemented three minimal fixes: (1) `mapRpcError` in `src/lib/errors.ts` wired into `placeOrderAtomic`/`transitionOrder` (`src/lib/supabase-repo.ts`, comment updated to `migrations 0002–0004`) mapping `0003`/`0004` Postgres raises to `PREVIEW_STALE`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_INVALID`, `RESTAURANT_CLOSED`, `NOT_FOUND`, and `VALIDATION`; (2) idempotent `supabase/migrations/0005_profile_rls_hardening.sql` dropping broad `own profile` FOR ALL policy, adding read/update policies, and revoking direct `insert`/`update`/`delete` on `profiles` except user-editable columns (`name, address, city, lat, lng, diet, allergens, budget_inr`); (3) `sanitizeCatalogLabel` in `src/lib/sanitize.ts` applied in `src/lib/commerce.ts` (`searchRestaurants`, `getMenu`, `searchDishes`, `cartView`) leaving clean dataset labels untouched. Verified: `npm test` 66/66 pass, `npm run build` pass (Next.js 15.5.31), `npm run typecheck` pass.
Mistakes/findings: None in baseline `0454bb8` or this diff. Still open — **P0:** `evals/run.mjs:150-153` omits `user_confirmed: true` (blocks planner evals); **P2:** `0003:156-162` `create policy` lacks `drop policy if exists`, `evals/results/` not gitignored, `README.md` test count drift (`66/66`), `src/app/mcp/route.ts:77` omits `user_confirmed=true`.
Issues: `npm audit` 10 advisories (9 high, 1 moderate); migrations `0003`–`0005` not yet applied/tested on live Supabase; no live deploy/MCP client smoke yet.
Next: Muse/Copilot — add `user_confirmed: true` at `evals/run.mjs:150-153`, gitignore `evals/results/`, make `0003:156-162` idempotent, and run live CI/evals. Krupal — apply migrations `0003`–`0005` in Supabase and run live concurrency/MCP/eval smoke before 27 Dec 11:59 PM IST.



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
