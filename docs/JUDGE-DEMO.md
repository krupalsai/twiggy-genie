# Twiggy Genie — 3-minute judge walkthrough

**Purpose:** Show a real end-to-end food ordering simulation, with data-backed suggestions and a strict consent boundary. No real payments or delivery.

## Suggested presentation

| Time | Show | Explain |
|---|---|---|
| 0:00–0:20 | Home and profile setup | Open the improved preview from README, set a Bengaluru vegetarian profile with a ₹1,500 budget for the pairing demonstration. The user can also set allergens and coordinates. No real customer details are needed. |
| 0:20–0:55 | Menu and add-ons | Search for Chaat Hub 1; open the menu and add Mysore Masala Dosa. Point out **Complete your meal**: optional dishes from the same restaurant, prices, new cart total and ETA. Select Medu Vada if offered. In the seeded noon test, the dosa is ₹343 and Medu Vada is ₹286, a ₹629 basket. Actual open hours and profile choices affect the live options. |
| 0:55–1:25 | Consent and tracking | Open cart, request a preview, and explain that no order exists yet. Explicitly approve. Show order history, status and cancel. Model output alone cannot place an order. |
| 1:25–2:00 | Genie / safety | Start an empty cart and ask “something tangy and crunchy under ₹300.” Show verified suggestions or a focused clarification; then ask “1k budget” and confirm the updated temporary budget. Explain the tool traces and deterministic checkout. Try a known conflict (e.g. a non-vegetarian item for a veg profile); review the refusal. Provider availability affects model selection; a safe fallback or clarification is expected if unavailable. |
| 2:00–2:30 | MCP | Open Connect MCP; show the public streamable HTTP endpoint and the nine tools, without revealing a bearer token. The same commerce service backs REST, the MCP endpoint and Genie. |
| 2:30–3:00 | Evidence and limits | Open Evaluation and the GitHub CI run. Show the historical strict 35/40 live result, explain five dataset-limited cases, and distinguish unit/HTTP/browser verification from provider-backed evaluation. Do not claim 40/40. |

## Reproducible demo captures (desktop + mobile)

The CI workflow runs against a fresh in-memory server with the restaurant clock fixed at noon IST and no model credentials. It creates a synthetic profile, adds an actual menu item through the UI, selects a recommended add-on, previews, approves, tracks, cancels, and exercises Browse. It checks that no order exists before approval. Captures are produced by the same browser smoke test, **not** hand-designed mock screenshots.

1. Open [GitHub Actions](https://github.com/krupalsai/twiggy-genie/actions) and select the latest successful CI run for the revision you are submitting.
2. Download the **twiggy-demo** artifact: PNG checkpoints and WebM recordings for desktop (1280px) and mobile (390px). CI artifacts expire after 14 days.
3. Use the actual recordings as proof or as the basis for a narrated demo. The recordings show the local browser workflow, not a live AI or Supabase run. Use the artifact from the current candidate revision, not an older recording. The script above also covers a separate live AI/MCP explanation; those steps are not included in the automated video.

To produce the captures locally, after installing the documented Playwright browser:

```bash
npm ci
npm run build
RUN_BROWSER_SMOKE=1 DEMO_CAPTURE_DIR="$PWD/artifacts/demo" bash scripts/verify-http.sh
```

The capture uses only the provided dataset and synthetic orders, and never displays API keys, hidden access tokens or actual customer details. If recording a public demo, do not open developer tools, reveal a bearer token, or expose private provider dashboards. A narrated video or public YouTube upload is deliberately left to the submitter.
