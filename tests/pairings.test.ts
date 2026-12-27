import assert from "node:assert/strict";
import test from "node:test";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { dishFamily, pairingRank } from "../src/lib/pairings.ts";
import type { Dish, Profile, Restaurant } from "../src/lib/types.ts";

const restaurant: Restaurant = {
  id: "r1", name: "Test kitchen", city: "Bengaluru", cuisine: "South Indian", description: "",
  lat: 12.9716, lng: 77.5946, rating: 4, open_hours: "10:00-22:00", is_open: true, price_band: 2,
};
const dish = (id: string, name: string, patch: Partial<Dish> = {}): Dish => ({
  id, name, restaurant_id: "r1", veg_type: "veg", jain_friendly: true,
  spice_level: 1, allergens: [], price: 50, prep_minutes: 5, rating: 4, ...patch,
});
const profile: Profile = {
  id: "p1", email: null, name: null, address: null, city: "Bengaluru", lat: null, lng: null,
  diet: "veg", allergens: ["peanut"], budget_inr: 200, is_eval: true,
};

function setup() {
  let now = new Date("2026-12-27T12:00:00+05:30");
  const repo = new MemoryRepository({ restaurants: [restaurant, { ...restaurant, id: "r2" }], dishes: [
    dish("main", "Masala Dosa", { price: 100 }),
    dish("duplicate", "Masala Dosa (Regular)"),
    dish("side", "Medu Vada", { price: 40 }),
    dish("side-large", "Medu Vada (Large)", { price: 50 }),
    dish("sweet", "Rasmalai", { price: 60, allergens: ["dairy"] }),
    dish("drink", "Lassi", { price: 70, prep_minutes: 30 }),
    dish("unsafe", "Peanut Chikki", { allergens: ["peanut"] }),
    dish("nonveg", "Chicken Curry", { veg_type: "nonveg" }),
    dish("expensive", "Paneer Curry", { price: 101 }),
    dish("other", "Medu Vada", { restaurant_id: "r2" }),
  ] });
  return { repo, svc: new CommerceService(repo, () => now), close: () => { now = new Date("2026-12-27T23:00:00+05:30"); } };
}

test("pairings favor complementary foods, not fake popularity or variants", async () => {
  const {svc} = setup();
  await svc.addToCart(profile, "main");
  const before = await svc.viewCart(profile);
  const res = await svc.recommendCart(profile);
  assert.deepEqual(res.recommendations.map(d => d.id), ["side", "sweet", "drink"]);
  assert.equal(res.recommendations[0].reason, "Side to go with your meal");
  assert.equal(res.recommendations[0].combined_total_inr, 140);
  assert.equal(res.remaining_budget_inr, 100);
  assert.deepEqual(await svc.viewCart(profile), before, "listing must be read-only");
  assert.deepEqual(await svc.listOrders(profile), []);
  assert.equal(dishFamily("Medu Vada (Large)"), "medu vada");
  assert.ok(pairingRank(["Jeera Rice"], "Dal Makhani").score > pairingRank(["Jeera Rice"], "Jeera Rice").score);
});

test("pairings combine profile and chat budget, diet, allergen, ETA restrictions", async () => {
  const {svc} = setup();
  await svc.addToCart(profile, "main");
  const res = await svc.recommendCart(profile, ["under ₹160, without dairy", "within 20 minutes"]);
  assert.deepEqual(res.recommendations.map(d => d.id), ["side"]);
  assert.equal(res.remaining_budget_inr, 60);
  assert.deepEqual((await svc.recommendCart(profile, ["under ₹125"])).recommendations, []);
  assert.deepEqual((await svc.recommendCart(profile, ["without onion"])).recommendations, []);
  assert.equal((await svc.recommendCart(profile, ["under ₹1000"])).remaining_budget_inr, 100);
});

test("empty, closed and other user's carts do not surface add-ons", async () => {
  const {svc, close} = setup();
  assert.deepEqual((await svc.recommendCart(profile)).recommendations, []);
  await svc.addToCart(profile, "main");
  assert.deepEqual((await svc.recommendCart({...profile, id: "p2"})).recommendations, []);
  close();
  assert.deepEqual((await svc.recommendCart(profile)).recommendations, []);
});

test("explicit pairings add one item, update total and invalidate an old checkout preview", async () => {
  const {svc} = setup();
  await svc.addToCart(profile, "main");
  const old = await svc.previewOrder(profile);
  const result = await svc.recommendCart(profile);
  const selection = { dish_id: "side", cart_version: result.cart_version!, total_inr: 140 };
  const after = await svc.addRecommended(profile, [], selection);
  assert.equal(after.total_inr, 140);
  assert.equal(after.items.length, 2);
  assert.ok(!(await svc.recommendCart(profile)).recommendations.some(d => dishFamily(d.name) === "medu vada"));
  await assert.rejects(svc.addRecommended(profile, [], selection), {code: "PREVIEW_STALE"});
  await assert.rejects(svc.placeOrder(profile, old.confirmation_id), {code: "PREVIEW_STALE"});
  assert.deepEqual(await svc.listOrders(profile), []);
});

test("forged and stale recommendations cannot add a dish or replace a restaurant", async () => {
  const {svc} = setup();
  await svc.addToCart(profile, "main");
  const result = await svc.recommendCart(profile);
  const quote = { cart_version: result.cart_version!, total_inr: 140 };
  for (const id of ["unsafe", "nonveg", "other", "duplicate", "expensive"]) {
    await assert.rejects(svc.addRecommended(profile, [], {...quote, dish_id: id}), {code: "PREVIEW_STALE"});
  }
  await assert.rejects(svc.addRecommended(profile, [], {...quote, dish_id: "side", total_inr: 110}), {code: "PREVIEW_STALE"});
  await assert.rejects(svc.addRecommended(profile, ["under ₹130"], {...quote, dish_id: "side"}), {code: "PREVIEW_STALE"});
  assert.equal((await svc.viewCart(profile)).total_inr, 100);
  await svc.clearCart(profile);
  await assert.rejects(svc.addRecommended(profile, [], {...quote, dish_id: "side"}), {code: "PREVIEW_STALE"});
  assert.equal((await svc.viewCart(profile)).items.length, 0);
});
