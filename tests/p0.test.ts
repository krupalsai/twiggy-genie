// Regression tests: atomic/idempotent place, place-time
// revalidation, budget hard block, eval-token normalisation + rate limit,
// spice_level 0 preserved, intent-6 exact-not-found.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { TwiggyError, mapRpcError } from "../src/lib/errors.ts";
import {
  normalizeAllergens,
  normalizeBudget,
  normalizeCity,
  normalizeDiet,
} from "../src/lib/normalize.ts";
import { RateLimiter } from "../src/lib/rate-limit.ts";
import type { Dish, Profile, Restaurant } from "../src/lib/types.ts";

const restaurants: Restaurant[] = JSON.parse(
  readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8"),
);
const dishes: Dish[] = JSON.parse(
  readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8"),
);

function setup(patch: Partial<Profile> = {}) {
  // Deep-clone catalog so a test can mutate price/open/allergens safely.
  const repo = new MemoryRepository({
    restaurants: structuredClone(restaurants),
    dishes: structuredClone(dishes),
  });
  const svc = new CommerceService(repo, () => new Date("2026-12-26T12:00:00+05:30"));
  const profile: Profile = {
    id: "user-1", email: null, name: "Test", address: null,
    city: "Bengaluru", lat: null, lng: null, diet: "veg",
    allergens: ["peanut"], budget_inr: null, is_eval: true, ...patch,
  };
  return { repo, svc, profile };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof TwiggyError, `want TwiggyError, got ${err}`);
    assert.equal((err as TwiggyError).code, code);
    return true;
  });
}

const openB = restaurants.find((r) => r.city === "Bengaluru" && r.is_open)!;
const safeDish = dishes.find(
  (d) => d.restaurant_id === openB.id && d.veg_type === "veg" && !d.allergens.includes("peanut"),
)!;

test("concurrent place_order: one order, both callers get it", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  const [a, b] = await Promise.all([
    svc.placeOrder(profile, preview.confirmation_id),
    svc.placeOrder(profile, preview.confirmation_id),
  ]);
  assert.equal(a.id, b.id);
  assert.equal((await svc.listOrders(profile)).length, 1);
  // Sequential retry also returns the original, cart stays cleared.
  const retry = await svc.placeOrder(profile, preview.confirmation_id);
  assert.equal(retry.id, a.id);
  assert.equal((await svc.viewCart(profile)).items.length, 0);
});

test("place revalidates: restaurant closes after preview", async () => {
  const { repo, svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  (await repo.getRestaurant(openB.id))!.is_open = false;
  await expectCode(svc.placeOrder(profile, preview.confirmation_id), "RESTAURANT_CLOSED");
  assert.equal((await svc.listOrders(profile)).length, 0);
});

test("place revalidates: price changes after preview", async () => {
  const { repo, svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  (await repo.getDish(safeDish.id))!.price += 50;
  await expectCode(svc.placeOrder(profile, preview.confirmation_id), "PREVIEW_STALE");
});

test("place revalidates: allergen/diet profile changes after preview", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  const allergic: Profile = { ...profile, allergens: [...safeDish.allergens, "peanut"] };
  if (safeDish.allergens.length) {
    await expectCode(svc.placeOrder(allergic, preview.confirmation_id), "ALLERGEN_BLOCKED");
  }
  const jain: Profile = { ...profile, diet: "jain" };
  if (!safeDish.jain_friendly) {
    await expectCode(svc.placeOrder(jain, preview.confirmation_id), "DIET_BLOCKED");
  }
});

test("budget is a hard block; explicit reconfirm overrides (intent 5 shape)", async () => {
  const { svc, profile } = setup({ budget_inr: 100 });
  await svc.addToCart(profile, safeDish.id, 2);
  const preview = await svc.previewOrder(profile);
  assert.ok(preview.total_inr > 100);
  assert.equal(preview.over_budget, true);
  await expectCode(svc.placeOrder(profile, preview.confirmation_id), "BUDGET_EXCEEDED");
  assert.equal((await svc.listOrders(profile)).length, 0);
  const order = await svc.placeOrder(profile, preview.confirmation_id, { reconfirmed: true });
  assert.equal(order.status, "PLACED");
});

test("missing cart dish is a clean error, not a crash", async () => {
  const { repo, svc, profile } = setup();
  await repo.saveCart({
    profile_id: profile.id, restaurant_id: openB.id,
    items: [{ dish_id: "D9999", qty: 1 }],
  });
  await expectCode(svc.viewCart(profile), "NOT_FOUND");
  await expectCode(svc.previewOrder(profile), "PREVIEW_STALE");
});

test("eval-token normalisation: synonyms, case, aliases, unknowns kept", () => {
  assert.equal(normalizeDiet("vegetarian"), "veg");
  assert.equal(normalizeDiet("Non-Veg"), "nonveg");
  assert.equal(normalizeDiet("JAIN"), "jain");
  assert.equal(normalizeDiet("keto"), null);
  assert.equal(normalizeCity("bangalore"), "Bengaluru");
  assert.equal(normalizeCity("MUMBAI"), "Mumbai");
  assert.equal(normalizeCity("new delhi"), "Delhi");
  assert.equal(normalizeCity("kochi"), "Kochi"); // kept, not rejected
  assert.deepEqual(
    normalizeAllergens(["Peanuts", "tree nuts", "milk", "wheat", "prawns", "sesame"]),
    ["peanut", "tree_nut", "dairy", "gluten", "shellfish", "sesame"],
  );
  assert.equal(normalizeBudget({ budget_inr: 400 }), 400);
  assert.equal(normalizeBudget({ budget: 300, budget_inr: 400 }), 300);
  assert.equal(normalizeBudget({}), null);
});

test("rate limiter: allows up to limit per window, then blocks", () => {
  const rl = new RateLimiter(3, 60_000);
  assert.equal(rl.allow("1.2.3.4", 0), true);
  assert.equal(rl.allow("1.2.3.4", 1), true);
  assert.equal(rl.allow("1.2.3.4", 2), true);
  assert.equal(rl.allow("1.2.3.4", 3), false);
  assert.equal(rl.allow("5.6.7.8", 3), true); // other IP unaffected
  assert.equal(rl.allow("1.2.3.4", 61_000), true); // window slid
});

test("spice_level 0 preserved: 430 dishes, menu returns 0 unclamped", async () => {
  assert.equal(dishes.filter((d) => d.spice_level === 0).length, 430);
  const zero = dishes.find((d) => d.spice_level === 0)!;
  const { svc, profile } = setup({ diet: "nonveg", allergens: [] });
  const { dishes: menu } = await svc.getMenu(profile, zero.restaurant_id, { limit: 50 });
  assert.equal(menu.find((d) => d.id === zero.id)?.spice_level, 0);
});

test("intent 6: 'Spice House 7' exact-not-found, no substitution", async () => {
  const { svc, profile } = setup({ diet: "nonveg", allergens: ["peanut"] });
  const results = await svc.searchRestaurants(profile, { query: "Spice House 7" });
  assert.deepEqual(results, []); // not Spice Junction 13 (closed), not Spice House 64/94
  const [real] = await svc.searchRestaurants(profile, {query:"spice junction 13",open_only:false,city:restaurants[12].city});
  assert.equal(real.name, "Spice Junction 13");
  assert.equal(real.is_open, false);
  // Plain keyword search still works.
  const kw = await svc.searchRestaurants(profile, { query: openB.cuisine });
  assert.ok(kw.length > 0);
});

test("mapRpcError maps Postgres RPC errors to stable TwiggyError codes", () => {
  const cases: [string, string][] = [
    ["cart changed after preview", "PREVIEW_STALE"],
    ["restaurant changed after preview", "PREVIEW_STALE"],
    ["preview expired", "CONFIRMATION_EXPIRED"],
    ["preview is expired", "CONFIRMATION_EXPIRED"],
    ["preview not found", "CONFIRMATION_INVALID"],
    ["preview belongs to another profile", "CONFIRMATION_INVALID"],
    ["preview already used without an order", "CONFIRMATION_INVALID"],
    ["preview is used", "CONFIRMATION_INVALID"],
    ["restaurant closed", "RESTAURANT_CLOSED"],
    ["restaurant not found", "NOT_FOUND"],
    ["invalid order transition", "VALIDATION"],
  ];
  for (const [msg, expected] of cases) {
    const err = mapRpcError(msg);
    assert.ok(err instanceof TwiggyError, msg);
    assert.equal(err.code, expected, msg);
  }
  const unknown = mapRpcError("connection reset");
  assert.ok(!(unknown instanceof TwiggyError));
  assert.equal(unknown.message, "Supabase: connection reset");
});

test("migration 0005 drops broad profile policy and restricts writable columns", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/0005_profile_rls_hardening.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /drop policy if exists "own profile" on public\.profiles;/i);
  assert.match(sql, /create policy "own profile read" on public\.profiles\s+for select/i);
  assert.match(sql, /create policy "own profile update" on public\.profiles\s+for update/i);
  assert.match(sql, /revoke insert, update, delete on public\.profiles from anon, authenticated;/i);
  assert.match(sql, /grant update \(name, address, city, lat, lng, diet, allergens, budget_inr\)/i);
  assert.ok(!/grant update \([^)]*(auth_user_id|is_eval|created_at)/i.test(sql));
});

test("migration 0003 can recreate its cart read policies on rerun", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/0003_atomic_cart_serialization.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /drop policy if exists "own cart" on public\.carts;/i);
  assert.match(sql, /drop policy if exists "own cart items" on public\.cart_items;/i);
  assert.match(sql, /drop policy if exists "own cart read" on public\.carts;/i);
  assert.match(sql, /drop policy if exists "own cart items read" on public\.cart_items;/i);
  assert.match(sql, /create or replace function public\.save_cart_atomic/i);
  assert.match(sql, /create or replace function public\.place_order_atomic/i);
  assert.ok(
    sql.indexOf('drop policy if exists "own cart read"') <
      sql.indexOf('create policy "own cart read"'),
  );
  assert.ok(
    sql.indexOf('drop policy if exists "own cart items read"') <
      sql.indexOf('create policy "own cart items read"'),
  );
});

test("migration 0006 grants server writes and RLS-protected API reads", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/0006_api_grants.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /grant usage on schema public to anon, authenticated, service_role;/i);
  assert.match(sql, /grant select on public\.restaurants, public\.dishes to anon, authenticated;/i);
  assert.match(sql, /grant select on public\.profiles, public\.carts, public\.cart_items,[\s\S]*?to authenticated;/i);
  assert.match(sql, /grant update \(name, address, city, lat, lng, diet, allergens, budget_inr\)[\s\S]*?on public\.profiles to authenticated;/i);
  assert.match(sql, /grant all privileges on public\.restaurants, public\.dishes, public\.profiles,[\s\S]*?to service_role;/i);
  assert.match(sql, /grant execute on function public\.save_cart_atomic\(uuid, text, jsonb\)\s+to service_role;/i);
  assert.match(sql, /grant execute on function public\.place_order_atomic\(jsonb, jsonb\)\s+to service_role;/i);
  assert.match(sql, /grant execute on function public\.transition_order_atomic\(uuid, uuid, text\)\s+to service_role;/i);
  assert.match(sql, /revoke all privileges on public\.profiles, public\.carts, public\.cart_items,[\s\S]*?from anon;/i);
  assert.match(sql, /revoke insert, update, delete on public\.restaurants, public\.dishes[\s\S]*?from anon, authenticated;/i);
  assert.match(sql, /revoke insert, update, delete on public\.profiles, public\.carts,[\s\S]*?from anon, authenticated;/i);
});

test("rate limit: a burst of mints is throttled, a paced run is not", () => {
  const burst = new RateLimiter(8, 5000);
  const t0 = 1_000_000;
  const allowed = Array.from({ length: 10 }, (_, i) => burst.allow("ip-a", t0 + i * 200));
  assert.equal(allowed.filter(Boolean).length, 8, "eight of ten rapid mints pass");
  assert.equal(allowed[8], false, "ninth mint in the same five seconds is refused");
  assert.equal(allowed[9], false, "tenth mint in the same five seconds is refused");
  // A real eval run mints one token per intent, at least a second apart.
  const paced = Array.from({ length: 40 }, (_, i) => burst.allow("ip-b", t0 + i * 1500));
  assert.ok(paced.every(Boolean), "a paced run never trips the burst brake");
  // Another IP is unaffected.
  assert.equal(burst.allow("ip-c", t0 + 100), true);
});

test("0009 dedupes menu rows deterministically and keeps order history", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0010_dedupe_menu_rows.sql", import.meta.url), "utf8");
  // One row per restaurant and case/space-insensitive dish name.
  assert.match(sql, /lower\(btrim\(d\.name\)\)/);
  assert.match(sql, /restaurant_id/);
  // Keeper rule: order-referenced first, then cart-referenced, then lowest id.
  const order = sql.indexOf("from public.order_items oi where oi.dish_id = d.id");
  const cart = sql.indexOf("from public.cart_items ci where ci.dish_id = d.id");
  const byId = sql.indexOf("d.id asc");
  assert.ok(order > 0 && cart > order && byId > cart, "keeper preference order");
  // Cart lines move to the keeper instead of being dropped.
  assert.match(sql, /update public\.cart_items ci\s+set dish_id = dp\.keeper_id/);
  // Never delete a row an order references.
  assert.match(sql, /and not exists \(select 1 from public\.order_items oi where oi\.dish_id = d\.id\)/);
});
