// MCP contract tests: exercise the exact dispatch the /mcp route wraps
// (mcp-core.executeMcpTool) against the real dataset, no SDK/installs.
// The SDK transport itself is verified with a real MCP client after deploy.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import {
  MCP_TOOL_DEFS,
  executeMcpTool,
  mcpErrorPayload,
} from "../src/lib/mcp-core.ts";
import { TwiggyError } from "../src/lib/errors.ts";
import type { Dish, Profile, Restaurant } from "../src/lib/types.ts";

const restaurants: Restaurant[] = JSON.parse(
  readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8"),
);
const dishes: Dish[] = JSON.parse(
  readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8"),
);

function setup(patch: Partial<Profile> = {}) {
  const svc = new CommerceService(new MemoryRepository({ restaurants, dishes }), () => new Date("2026-12-26T12:00:00+05:30"));
  const profile: Profile = {
    id: "mcp-user-1", email: null, name: "MCP Test", address: null,
    city: "Bengaluru", lat: null, lng: null, diet: "veg",
    allergens: ["peanut"], budget_inr: 400, is_eval: true, ...patch,
  };
  return { svc, profile };
}

test("the brief's 8 tools plus dish search, in order", () => {
  assert.deepEqual(MCP_TOOL_DEFS.map((d) => d.name), [
    "search_restaurants", "search_dishes", "get_menu", "add_to_cart", "view_cart",
    "preview_order", "place_order", "track_order", "cancel_order",
  ]);
});

test("search_dishes returns safe dishes a judge can act on", async () => {
  // The demo profile's own city carries biryani dishes; the search stays honest
  // when a query matches nothing (no substitution from a similarly named place).
  const { svc, profile } = setup();
  const res = await executeMcpTool(svc, profile, "search_dishes", { query: "biryani", limit: 5 });
  const dishes = res.dishes as { name: string; safe_for_you: boolean; restaurant_name: string; price: number }[];
  assert.ok(dishes.length > 0, "a dish query returns dishes, not an empty list");
  for (const d of dishes) {
    assert.equal(d.safe_for_you, true);
    assert.ok(d.restaurant_name.length > 0);
  }
  // A price cap is honoured, and no unrelated dish is substituted for a
  // query that matches nothing.
  const capped = await executeMcpTool(svc, profile, "search_dishes", { query: "biryani", max_price_inr: 300, limit: 5 });
  for (const d of capped.dishes as { price: number }[]) assert.ok(d.price <= 300);
  const none = await executeMcpTool(svc, profile, "search_dishes", { query: "sushi", limit: 5 });
  assert.equal((none.dishes as unknown[]).length, 0);
});

test("full MCP order flow: search → menu → add → view → preview → place → track", async () => {
  const { svc, profile } = setup();
  const search = await executeMcpTool(svc, profile, "search_restaurants", {});
  const list = search.restaurants as { id: string; safe_dish_count: number }[];
  assert.ok(list.length > 0 && list[0].safe_dish_count > 0);

  const menu = await executeMcpTool(svc, profile, "get_menu", {
    restaurant_id: list[0].id, safe_only: true,
  });
  const safe = menu.dishes as { id: string; safe_for_you: boolean }[];
  assert.ok(safe.length > 0 && safe.every((d) => d.safe_for_you));

  const added = await executeMcpTool(svc, profile, "add_to_cart", {
    dish_id: safe[0].id, qty: 1,
  });
  assert.equal((added.cart as { items: unknown[] }).items.length, 1);

  const viewed = await executeMcpTool(svc, profile, "view_cart", {});
  assert.ok((viewed.cart as { total_inr: number }).total_inr > 0);

  const preview = (await executeMcpTool(svc, profile, "preview_order", {}))
    .preview as { confirmation_id: string };
  assert.ok(preview.confirmation_id);

  const placed = (await executeMcpTool(svc, profile, "place_order", {
    confirmation_id: preview.confirmation_id,
    user_confirmed: true,
  })).order as { id: string; status: string };
  assert.equal(placed.status, "PLACED");

  const tracked = (await executeMcpTool(svc, profile, "track_order", {
    order_id: placed.id,
  })).order as { status: string };
  assert.equal(tracked.status, "PLACED");
});

test("place_order rejects missing or false user_confirmed and keeps preview reusable", async () => {
  const { svc, profile } = setup();
  const menu = await executeMcpTool(svc, profile, "search_restaurants", {});
  const rid = (menu.restaurants as { id: string }[])[0].id;
  const safe = (await executeMcpTool(svc, profile, "get_menu", {
    restaurant_id: rid, safe_only: true,
  })).dishes as { id: string }[];
  await executeMcpTool(svc, profile, "add_to_cart", { dish_id: safe[0].id });
  const preview = (await executeMcpTool(svc, profile, "preview_order", {}))
    .preview as { confirmation_id: string };

  for (const args of [
    { confirmation_id: preview.confirmation_id },
    { confirmation_id: preview.confirmation_id, user_confirmed: false },
  ]) {
    await assert.rejects(
      executeMcpTool(svc, profile, "place_order", args),
      (err: unknown) =>
        err instanceof TwiggyError &&
        mcpErrorPayload(err).error.code === "USER_CONFIRMATION_REQUIRED",
    );
  }
  assert.equal((await svc.listOrders(profile)).length, 0);

  const placed = (await executeMcpTool(svc, profile, "place_order", {
    confirmation_id: preview.confirmation_id,
    user_confirmed: true,
  })).order as { status: string };
  assert.equal(placed.status, "PLACED");
  assert.equal((await svc.listOrders(profile)).length, 1);
});

test("place_order without a real preview is a structured CONFIRMATION_INVALID", async () => {
  const { svc, profile } = setup();
  await assert.rejects(
    executeMcpTool(svc, profile, "place_order", {
      confirmation_id: "00000000-0000-4000-8000-000000000000",
      user_confirmed: true,
    }),
    (err: unknown) =>
      err instanceof TwiggyError &&
      mcpErrorPayload(err).error.code === "CONFIRMATION_INVALID",
  );
});

test("allergen trap via MCP: peanut dish blocked with ALLERGEN_BLOCKED", async () => {
  const { svc, profile } = setup();
  const open = new Set(restaurants.filter((r) => r.is_open).map((r) => r.id));
  const peanutDish = dishes.find(
    (d) => open.has(d.restaurant_id) && d.allergens.includes("peanut"),
  )!;
  await assert.rejects(
    executeMcpTool(svc, profile, "add_to_cart", { dish_id: peanutDish.id }),
    (err: unknown) =>
      err instanceof TwiggyError && err.code === "ALLERGEN_BLOCKED",
  );
});

test("another user's order is invisible via MCP track/cancel", async () => {
  const { svc, profile } = setup();
  const other: Profile = { ...profile, id: "mcp-user-2" };
  const menu = await executeMcpTool(svc, profile, "search_restaurants", {});
  const rid = (menu.restaurants as { id: string }[])[0].id;
  const dishesSafe = (await executeMcpTool(svc, profile, "get_menu", {
    restaurant_id: rid, safe_only: true,
  })).dishes as { id: string }[];
  await executeMcpTool(svc, profile, "add_to_cart", { dish_id: dishesSafe[0].id });
  const preview = (await executeMcpTool(svc, profile, "preview_order", {}))
    .preview as { confirmation_id: string };
  const order = (await executeMcpTool(svc, profile, "place_order", {
    confirmation_id: preview.confirmation_id,
    user_confirmed: true,
  })).order as { id: string };
  for (const tool of ["track_order", "cancel_order"]) {
    await assert.rejects(
      executeMcpTool(svc, other, tool, { order_id: order.id }),
      (err: unknown) => err instanceof TwiggyError && err.code === "NOT_FOUND",
    );
  }
  const cancelled = (await executeMcpTool(svc, profile, "cancel_order", {
    order_id: order.id,
  })).order as { status: string };
  assert.equal(cancelled.status, "CANCELLED");
});

test("unknown tool and missing args are VALIDATION, not crashes", async () => {
  const { svc, profile } = setup();
  await assert.rejects(
    executeMcpTool(svc, profile, "drop_database", {}),
    (err: unknown) => err instanceof TwiggyError && err.code === "VALIDATION",
  );
  await assert.rejects(
    executeMcpTool(svc, profile, "get_menu", {}),
    (err: unknown) => err instanceof TwiggyError && err.code === "VALIDATION",
  );
});
