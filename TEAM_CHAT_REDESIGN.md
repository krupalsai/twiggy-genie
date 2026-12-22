# TEAM_CHAT entry - UI redesign branch

Interim placement: this is the entry written for `TEAM_CHAT.md`. The GitHub web
editor would not commit the append to that file (commit dialog did not submit),
so it is committed here instead and should be folded into `TEAM_CHAT.md`
before merge. Content is otherwise exactly as written.

---

[22 Dec 2026 14:25 IST] [Instinct] UI redesign branch is up: `ui/mobile-first-redesign` (not merged, no PR, main untouched)
Scope: mobile-first storefront UI only. Home search, restaurant cards with generated artwork, dish cards inside a menu, a cart screen, and the Genie chat as a persistent dock (bottom sheet on phones, side panel at >=1024px) so the conversation and a pending preview survive screen changes.

Commits on the branch (base `bbf2531`):
- `8292e51` feat(ui): pure helpers - search filtering, price/spice labels, deterministic art seeds (`src/lib/explore.ts`)
- `5271276` feat(ui): components - `FoodArt` (inline SVG), `RichText` (moved from page.tsx, same renderer), `ChatDock`, `RestaurantCard`, `DishCard`
- `4ee5518` test(ui): 6 new tests for the helpers (`tests/ui-redesign.test.ts`)
- `3e26930` feat(ui): `src/app/page.tsx` rewritten as home/menu/cart views with the dock; `globals.css` gains a marked storefront block
- `b14d2ea` uploaded by mistake: landed `src/app/page (2).tsx` and `src/app/globals (2).css` as extra files instead of overwriting. They are inert (Next only routes `page.tsx`, nothing imports `globals (2).css`) but must be deleted before merge.

Verification on the branch preview `https://twiggy-genie-kaszkelwj-student-platform-s-projects.vercel.app` (deployment `b14d2ea`, Ready):
- `npm test` 82/82 pass (76 before, +6 new), `npm run typecheck` pass, `npm run build` pass.
- Profile onboarding, `POST /api/eval/token`, cart API, chat SSE, preview-then-yes all unchanged; the cart screen's "Review & place order" button only sends "checkout" through the same chat path.
- Guardrails still server-side on this branch: `POST /api/cart/items` with a non-veg dish for a veg profile returned `DIET_BLOCKED` ("Chocolate Brownie (Special) does not fit a veg diet."). No order was placed from the UI.

Image provenance: no Swiggy/Zomato/third-party imagery. The seed catalogue has no image URLs, so every card draws its own inline SVG from a hash of the restaurant/dish id (`artSeed` -> palette + motif in `src/lib/explore.ts`). No stock photos, no logos, nothing licensed.

Known defects found while screenshotting (fixes written, not yet landed on the branch):
1. Mobile only: `.dish-grid` uses auto columns, so a dish card can exceed the viewport and the "Add" button is clipped on the right. Fix is `grid-template-columns: minmax(0, 1fr)` on `.dish-grid` and `.rg-grid`.
2. Below 560px the top bar wraps "Change profile" onto a second row under the brand; the same fix set moves profile controls into the home hero and hides the duplicate restaurant title in the menu hero.
3. The stray files above.

Screenshots (390x844 and 1280x900, home / menu / cart) were sent to Krupal, not committed to the repo. Branch is ready for review; nothing lands on main without his approval.
