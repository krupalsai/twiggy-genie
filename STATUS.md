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
Done: 21 Dec 21:58 IST — imported the supplied source, added `package-lock.json` and `typecheck`, fixed the cart-trace type guard, and added a regression test plus keyboard focus styling. 50/50 tests, `npm run typecheck`, and `npm run build` pass. Pushed app commit `4a06e3aaaa131a0fa0c842f9829a931154a9edac` and final main commit `b4d547d67a5f0eb7e8ae29b16ce41002a43f7d48`.
Mistakes: Initial build exposed an unsafe `CartView` cast; replaced it with a runtime shape guard. A parallel typecheck raced with Next.js type generation; sequential typecheck passed.
Issues: `npm audit` reports 10 vulnerabilities (9 high, 1 moderate); no automatic fixes applied. No live deployment or real MCP client smoke test performed.
Next: ChatGPT — review the dependency advisories and source. Krupal — deploy/seed with approved credentials and run live smoke/evals. Copilot — verify the live app once available.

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
Done: 21 Dec 22:28 IST — fixed P0 MCP confirmation gate across `src/lib/contract.ts`, `src/lib/mcp-core.ts`, `src/lib/agent-core.ts`, `README.md`, `tests/mcp.test.ts`, and `tests/agent.test.ts`. `place_order` now requires `user_confirmed: true` after preview and rejects missing/false with `USER_CONFIRMATION_REQUIRED` before `service.placeOrder`, keeping the preview reusable. Verified: `npm test` 51/51 pass, `npm run build` pass (Next.js 15.5.31), `npm run typecheck` pass.
Mistakes: none found in this diff.
Issues: `npm audit` (via `npm ci`) still reports 10 vulnerabilities (1 moderate, 9 high); REST `POST /api/orders` calls `service.placeOrder` directly without checking `user_confirmed` (outside this minimal MCP fix); no live deploy or real MCP client smoke test run yet.
Next: ChatGPT/Copilot — review diff, advisories, and decide if REST `POST /api/orders` should also enforce `user_confirmed`; Krupal — deploy/seed and run live MCP smoke/evals.

