# Twiggy Genie architecture

A Next.js application exposes a chat UI, a manual menu, Streamable HTTP at `/mcp` and REST endpoints. All three callers use [CommerceService](src/lib/commerce.ts). Supabase persists state across requests. The in-memory repository is for local runs only.

## Identity and API

- A web demo or evaluator creates a synthetic profile at `POST /api/eval/token`. The browser stores its bearer token locally. The database stores a hash with a seven-day expiry. A Supabase session can also identify a user, although the web demo uses the synthetic flow.
- Anonymous MCP initialization issues an isolated session credential. Discovery has no persistent cart. The eight tool definitions are in [mcp-core.ts](src/lib/mcp-core.ts). Catalog output is sanitized before it reaches a caller.
- `GET /api/restaurants` and `GET /api/restaurants/{id}/menu` return the catalog. `GET` and `DELETE /api/cart` read and clear the cart. `POST` and `PATCH /api/cart/items` add or set a quantity. Zero removes an item.
- `POST /api/orders/preview` returns a five-minute snapshot. `POST /api/orders` places it. `GET /api/orders` lists orders, `GET /api/orders/{id}` tracks an order and `POST /api/orders/{id}/cancel` attempts cancellation.
- `POST /api/agent/chat` accepts `messages` and, when responding to a preview, its `confirmation_id`. JSON returns text, trace, usage, provider, model and cart. Set `format` to `stream` for server-sent tool, cart and reply events.

## Agent decisions

[The turn handler](src/lib/agent-turn.ts) routes questions, edits, tracking and approvals. It tightens the profile with recognized request constraints and searches open restaurants in the user's city. A provider receives a limited candidate list and can propose a dish ID or clarify. The server validates the ID, calculates quantity and price and invokes the shared tools. No provider receives an order-placement tool. A provider error leaves suggestions read-only.

Approval requires a complete affirmative reply tied to the active preview ID. Declining or switching topics invalidates the pending approval. When a second approval is required, the server issues a replacement preview tied to the same cart with the original expiry. Manual checkout uses the same turn handler. External REST and MCP clients attest to user consent with explicit boolean flags.

## State and limits

Each cart belongs to one profile and restaurant. The database compares the cart version while holding the row lock before replacing items. Placement rechecks restaurant, restrictions, totals and quantities. Its transaction locks the preview, restaurant and cart, inserts the order once, marks the preview used and clears the cart. Order status uses elapsed time as a fraction of estimated delivery time. Cancellation is terminal.

Amounts are integer rupees. Delivery fee and tax are zero in the simulation. ETA adds the slowest dish preparation to straight-line travel at 25 km/h plus a five-minute handover allowance. The user can supply latitude and longitude. Otherwise the app estimates to the city centre. The demo accepts matching-city restaurants and delivery points within 75 km of that centre. It has no geocoding or live traffic.

The catalog cache lasts 60 seconds per service. Checkout reads fresh data. Row-level policies and service-only RPCs are defined in [migrations](supabase/migrations). Only the server uses the service role.
