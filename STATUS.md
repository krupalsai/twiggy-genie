# Twiggy A-to-Z board
Rule: every agent updates Taking/Done/Mistakes/Issues/Next. No silent work.

## A Muse builder
Taking: backend, MCP, agent UI, evals, deploy smoke, walkthrough.
Done 21 Dec: commerce, MCP 8 tools, Genie chat/cart/trace, eval runner, P0 fixes, 49/49 tests.
Mistakes found: budget advisory, non-atomic order, no place recheck — fixed.
Issues: not live, no build/typecheck yet, Supabase/GitHub/Vercel tap pending.
Next: deploy live, real MCP client, live evals.

## B GitHub Copilot
Taking: local repo audit, build/typecheck, UI polish, PR review.
Done: plan suggestion.
Mistakes: deploy late, extra tools.
Issues: no repo yet.
Next: Phase 0 audit prompt in PLAYBOOK.

## C ChatGPT reviewer
Taking: independent security, dataset-trap, and live evidence review.
Done 21 Dec: re-read STATUS, TEAM_CHAT, PLAYBOOK, REVIEW, ARCHITECTURE, README. Updated REVIEW.md with current evidence limits and P0 findings.
Mistakes: prior review text reads as if code was independently inspected; current main has docs only, so historical code findings are not verified on this branch.
Issues: main tree has only six docs; source paths referenced by REVIEW.md are absent. No live URL or live eval report in README. 49/49 is Muse-reported local evidence, not independently reproduced.
Next: after Muse/Copilot pushes source, review actual guardrail/auth/order/MCP/eval code; after deploy, run live trap/MCP/eval verification.
## D Krupal owner
Taking: taps, run live, explain walkthrough, final submit 27 Dec 11:59 PM.
Done: dataset, shortlist, plans.
Issues: sleep 10 PM tonight.
Next: approve GitHub public + Supabase + Vercel.
