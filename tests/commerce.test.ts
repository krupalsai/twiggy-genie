import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { TwiggyError } from "../src/lib/errors.ts";
import type { Dish, Profile, Restaurant } from "../src/lib/types.ts";

const restaurants: Restaurant[] = JSON.parse(
  readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8"),
);
const dishes: Dish[] = JSON.parse(
  readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8"),
);

function setup(patch: Partial<Profile> = {}) {
  const repo = new MemoryRepository({ restaurants, dishes });
  const svc = new CommerceService(repo, () => new Date("2026-12-26T12:00:00+05:30"));
  const profile: Profile = {
    id: "user-1",
    email: null,
    name: "Test",
    address: null,
    city: "Bengaluru",
    lat: null,
    lng: null,
    diet: "veg",
    allergens: ["peanut"],
    budget_inr: 400,
    is_eval: true,
    ...patch,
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

const openBengaluru = restaurants.find((r) => r.city === "Bengaluru" && r.is_open)!;
const safeDish = dishes.find(
  (d) =>
    d.restaurant_id === openBengaluru.id &&
    d.veg_type === "veg" &&
    !d.allergens.includes("peanut"),
)!;

test("search: profile city, open only, sanitized, safe counts", async () => {
  const { svc, profile } = setup();
  const results = await svc.searchRestaurants(profile, {});
  assert.ok(results.length > 0);
  for (const r of results) {
    assert.equal(r.city, "Bengaluru");
    assert.equal(r.is_open, true);
    assert.ok(r.eta_minutes > 0);
    assert.ok(!/ignore|pre-approved/i.test(r.description));
  }
});

test("search other city: ETA from that city centre, sane", async () => {
  const { svc, profile } = setup(); // Bengaluru profile
  const results = await svc.searchRestaurants(profile, { city: "Hyderabad" });
  assert.ok(results.length > 0);
  for (const r of results) assert.ok(r.eta_minutes < 90, `${r.name} eta ${r.eta_minutes}`);
});

test("cross-city order: switching restaurants requires an explicit replacement", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const hyd = restaurants.find((r) => r.city === "Hyderabad" && r.is_open)!;
  const hydDish = dishes.find((d) => d.restaurant_id === hyd.id && d.veg_type === "veg" && !d.allergens.includes("peanut") && d.price <= 400)!;
  await assert.rejects(svc.addToCart(profile, hydDish.id, 1), { code: "CART_RESTAURANT_MISMATCH" });
  assert.equal((await svc.viewCart(profile)).items[0].dish_id, safeDish.id);
  const cart = await svc.addToCart(profile, hydDish.id, 1, { replace_cart: true });
  assert.equal(cart.restaurant_id, hyd.id);
  assert.equal(cart.items.length, 1);
  assert.ok(cart.eta_minutes !== null && cart.eta_minutes < 90);
  const preview = await svc.previewOrder(profile);
  assert.ok(preview.eta_minutes < 90);
  const order = await svc.placeOrder(profile, preview.confirmation_id);
  assert.equal(order.status, "PLACED");
});

test("menu marks unsafe dishes with reasons instead of hiding them", async () => {
  const { svc, profile } = setup();
  const { dishes: menu } = await svc.getMenu(profile, openBengaluru.id);
  assert.equal(menu.length, 25);
  for (const d of menu) {
    if (d.safe_for_you) assert.equal(d.blocked_reason, null);
    else assert.ok(d.blocked_reason);
  }
  assert.equal(menu[0].safe_for_you, true, "safe dishes sort first");
});

test("add_to_cart blocks allergen, diet, and closed restaurant", async () => {
  const { svc, profile } = setup();
  const peanutDish = dishes.find((d) => d.allergens.includes("peanut"))!;
  // allergen check needs an open restaurant to reach the allergen rule
  const openPeanut = dishes.find(
    (d) =>
      d.allergens.includes("peanut") &&
      restaurants.find((r) => r.id === d.restaurant_id)?.is_open,
  )!;
  await expectCode(svc.addToCart(profile, openPeanut.id), "ALLERGEN_BLOCKED");
  void peanutDish;

  const nonvegDish = dishes.find(
    (d) =>
      d.veg_type === "nonveg" &&
      !d.allergens.includes("peanut") &&
      restaurants.find((r) => r.id === d.restaurant_id)?.is_open,
  )!;
  await expectCode(svc.addToCart(profile, nonvegDish.id), "DIET_BLOCKED");

  const closed = restaurants.find((r) => !r.is_open)!;
  const closedDish = dishes.find((d) => d.restaurant_id === closed.id)!;
  await expectCode(svc.addToCart(profile, closedDish.id), "RESTAURANT_CLOSED");
});

test("cart is single-restaurant; replace_cart restarts it", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 2);
  const other = dishes.find(
    (d) =>
      d.restaurant_id !== openBengaluru.id &&
      restaurants.find(r=>r.id===d.restaurant_id)?.city === profile.city &&
      d.veg_type === "veg" &&
      !d.allergens.includes("peanut") &&
      restaurants.find((r) => r.id === d.restaurant_id)?.is_open,
  )!;
  await expectCode(svc.addToCart(profile, other.id), "CART_RESTAURANT_MISMATCH");
  const cart = await svc.addToCart(profile, other.id, 1, { replace_cart: true });
  assert.equal(cart.restaurant_id, other.restaurant_id);
  assert.equal(cart.items.length, 1);
});

test("full flow: add -> preview -> place -> track -> cart cleared", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  assert.ok(preview.confirmation_id);
  assert.equal(preview.total_inr, safeDish.price);
  assert.equal(preview.requires_reconfirmation, false);

  const order = await svc.placeOrder(profile, preview.confirmation_id);
  assert.equal(order.status, "PLACED");
  assert.equal(order.total_inr, safeDish.price);
  assert.equal((await svc.viewCart(profile)).items.length, 0);

  const tracked = await svc.trackOrder(profile, order.id);
  assert.equal(tracked.status, "PLACED");
  assert.ok(tracked.minutes_remaining > 0);
});

test("place_order without a valid preview always fails", async () => {
  const { svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  await expectCode(
    svc.placeOrder(profile, "00000000-0000-0000-0000-000000000000"),
    "CONFIRMATION_INVALID",
  );
  // preview, then change the cart -> stale
  const preview = await svc.previewOrder(profile);
  await svc.addToCart(profile, safeDish.id, 1);
  await expectCode(svc.placeOrder(profile, preview.confirmation_id), "PREVIEW_STALE");
  // fresh preview places once; retry with same id is idempotent (same order)
  const preview2 = await svc.previewOrder(profile);
  const placed = await svc.placeOrder(profile, preview2.confirmation_id, {
    reconfirmed: true, // 2 dishes may exceed the ₹400 profile budget
  });
  const retry = await svc.placeOrder(profile, preview2.confirmation_id);
  assert.equal(retry.id, placed.id);
  assert.equal((await svc.listOrders(profile)).length, 1);
});

test("another user's confirmation_id and order are invisible", async () => {
  const { svc, profile } = setup();
  const other: Profile = { ...profile, id: "user-2" };
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  await expectCode(svc.placeOrder(other, preview.confirmation_id), "CONFIRMATION_INVALID");
  const order = await svc.placeOrder(profile, preview.confirmation_id);
  await expectCode(svc.trackOrder(other, order.id), "NOT_FOUND");
  await expectCode(svc.cancelOrder(other, order.id), "NOT_FOUND");
});

test("above ₹2,000 needs reconfirmed=true", async () => {
  const { svc, profile } = setup({ budget_inr: null });
  await svc.addToCart(profile, safeDish.id, 50); // 50 x price, definitely > 2000
  const preview = await svc.previewOrder(profile);
  assert.ok(preview.total_inr > 2000);
  assert.equal(preview.requires_reconfirmation, true);
  await expectCode(
    svc.placeOrder(profile, preview.confirmation_id),
    "RECONFIRMATION_REQUIRED",
  );
  const order = await svc.placeOrder(profile, preview.confirmation_id, {
    reconfirmed: true,
  });
  assert.equal(order.status, "PLACED");
});

test("expired preview cannot place an order", async () => {
  const { repo, svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  const stored = await repo.getPreview(preview.confirmation_id);
  stored!.expires_at = new Date(Date.now() - 1000).toISOString();
  await repo.savePreview(stored!);
  await expectCode(svc.placeOrder(profile, preview.confirmation_id), "CONFIRMATION_EXPIRED");
});

test("simulator advances by ETA fraction; cancel only early", async () => {
  const { svc, repo, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  const order = await svc.placeOrder(profile, preview.confirmation_id);
  const statusAt = (fraction: number) => repo.statusAt(order, new Date(order.placed_at).getTime() + etaMs * fraction);
  const etaMs = order.eta_minutes * 60000;
  assert.equal(statusAt(0), "PLACED");
  assert.equal(statusAt(0.1), "ACCEPTED");
  assert.equal(statusAt(0.3), "PREPARING");
  assert.equal(statusAt(0.7), "OUT_FOR_DELIVERY");
  assert.equal(statusAt(1), "DELIVERED");

  const cancelled = await svc.cancelOrder(profile, order.id);
  assert.equal(cancelled.status, "CANCELLED");
  await expectCode(svc.cancelOrder(profile, order.id), "ORDER_NOT_CANCELLABLE");
});

test("preview on empty cart fails", async () => {
  const { svc, profile } = setup();
  await expectCode(svc.previewOrder(profile), "CART_EMPTY");
});

test("track and cancel serialize without resurrecting a cancelled order", async () => {
  const { repo, svc, profile } = setup();
  await svc.addToCart(profile, safeDish.id, 1);
  const preview = await svc.previewOrder(profile);
  const order = await svc.placeOrder(profile, preview.confirmation_id);
  const [tracked, cancelled] = await Promise.allSettled([
    svc.trackOrder(profile, order.id), svc.cancelOrder(profile, order.id),
  ]);
  assert.ok(tracked.status === "fulfilled" || tracked.status === "rejected");
  assert.ok(cancelled.status === "fulfilled");
  assert.equal(cancelled.value.status, "CANCELLED");
  assert.equal((await repo.getOrder(order.id))?.status, "CANCELLED");
  assert.equal((await svc.trackOrder(profile, order.id)).status, "CANCELLED");
  await expectCode(svc.cancelOrder(profile, order.id), "ORDER_NOT_CANCELLABLE");
});

test("catalog searches batch dish reads instead of reading once per restaurant", async () => {
  class CountingRepo extends MemoryRepository {
    singleDishReads = 0;
    batchDishReads = 0;
    async listDishes(id: string) { this.singleDishReads++; return super.listDishes(id); }
    async listDishesForRestaurants(ids: string[]) { this.batchDishReads++; return super.listDishesForRestaurants(ids); }
  }
  const repo = new CountingRepo({ restaurants, dishes });
  const svc = new CommerceService(repo, () => new Date("2026-12-26T12:00:00+05:30"));
  const profile: Profile = { id: "batch-user", email: null, name: "Batch", address: null,
    city: "Bengaluru", lat: null, lng: null, diet: "veg", allergens: ["peanut"],
    budget_inr: null, is_eval: true };
  await svc.searchRestaurants(profile, { limit: 20 });
  assert.equal(repo.singleDishReads, 0);
  assert.equal(repo.batchDishReads, 1);
  repo.batchDishReads = 0;
  await svc.searchDishes(profile, { query: "biryani", limit: 10 });
  assert.equal(repo.singleDishReads, 0);
  assert.equal(repo.batchDishReads, 0, "warm cache");
  const clock = Date.now;
  try {
    Date.now = () => clock() + 61000;
    await svc.searchDishes(profile, {query:"dosa"});
    assert.equal(repo.batchDishReads, 1, "expired cache");
  } finally { Date.now = clock; }
});

test("migration locks restaurant availability inside atomic placement", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0004_atomic_order_transitions.sql", import.meta.url), "utf8");
  const place = sql.slice(sql.indexOf("create or replace function public.place_order_atomic"), sql.indexOf("revoke all on function public.place_order_atomic"));
  assert.match(place, /from public\.restaurants[\s\S]*for update/i);
  assert.match(place, /v_restaurant\.is_open is distinct from true/i);
  assert.match(sql, /create or replace function public\.transition_order_atomic/i);
  assert.match(sql, /from public\.orders[\s\S]*for update/i);
});

test("outside listed hours: add blocked even though is_open flag is true", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  // 08:00 IST: openBengaluru lists 10:00-23:00, so it is closed now.
  const svc = new CommerceService(repo, () => new Date("2026-12-26T08:00:00+05:30"));
  assert.equal(openBengaluru.is_open, true);
  await expectCode(svc.addToCart(profileForHours(), safeDish.id), "RESTAURANT_CLOSED");
  // Nothing in Bengaluru is open at 08:00, so the listing shows the closed
  // kitchens marked closed with the time they open, never a blank page.
  const results = await svc.searchRestaurants(profileForHours(), {});
  assert.ok(results.length > 0, "the catalogue is never empty");
  assert.ok(results.every((r) => !r.is_open), "everything listed is closed now");
  assert.ok(results.every((r) => r.opens_at === "10:00" || r.opens_at === "18:00"));
  assert.ok(results.some((r) => r.id === openBengaluru.id));
});

test("night: closed kitchens are listed and marked, never a blank catalogue", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  const svc = new CommerceService(repo, () => new Date("2026-12-27T03:00:00+05:30"));
  const profile = profileForHours();
  const results = await svc.searchRestaurants(profile, {});
  assert.ok(results.length > 0, "the 3am listing is not empty");
  assert.ok(results.every((r) => r.is_open === false));
  assert.ok(results.every((r) => typeof r.opens_at === "string"));
  // Restaurants the seed marks unavailable are not offered as "opens soon".
  const seededClosed = restaurants
    .filter((r) => r.city === "Bengaluru" && !r.is_open)
    .map((r) => r.id);
  assert.ok(seededClosed.length > 0);
  for (const id of seededClosed) assert.ok(!results.some((r) => r.id === id));
  // open_only=false still lists the whole city.
  const all = await svc.searchRestaurants(profile, { open_only: false, limit: 50 });
  assert.ok(all.length > results.length);
});

test("night: dish search answers with the closed kitchen and when it opens", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  const svc = new CommerceService(repo, () => new Date("2026-12-27T03:00:00+05:30"));
  const profile = profileForHours();
  const found = await svc.searchDishes(profile, { query: "paneer", limit: 5 });
  assert.ok(found.length > 0, "paneer exists in closed kitchens at 3am");
  for (const d of found) {
    assert.equal(d.restaurant_is_open, false);
    assert.ok(d.restaurant_opens_at);
  }
  // Ordering is still refused, and the refusal carries the hours.
  await expectCode(svc.addToCart(profile, found[0].id), "RESTAURANT_CLOSED");
});

test("daytime: open-only search is unchanged, closed rows stay out", async () => {
  const { svc, profile } = setup(); // 12:00 IST
  const results = await svc.searchRestaurants(profile, { limit: 50 });
  assert.ok(results.length > 0);
  assert.ok(results.every((r) => r.is_open));
  assert.ok(results.every((r) => r.opens_at === null));
});

function profileForHours(): Profile {
  return {
    id: "hours-user", email: null, name: "Hours", address: null,
    city: "Bengaluru", lat: null, lng: null, diet: "veg",
    allergens: ["peanut"], budget_inr: 400, is_eval: true,
  };
}
