import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { takeTurn, type ChooseDish } from "../src/lib/agent-turn.ts";
import { isAffirmative } from "../src/lib/agent-core.ts";
import { EvalTokenRequestSchema } from "../src/lib/contract.ts";
import type { Profile } from "../src/lib/types.ts";
import { sanitizeDescription } from "../src/lib/sanitize.ts";

const data = (name: string) =>
  JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url), "utf8"));
const seed = { restaurants: data("restaurants"), dishes: data("dishes") };
const decide: ChooseDish = async (_, __, options) => ({
  provider: "test",
  model: "fixture",
  usage: { input_tokens: 0, output_tokens: 0 },
  id: options[0].id,
});
function setup(overrides: Partial<Profile> = {}) {
  const repo = new MemoryRepository(seed);
  const service = new CommerceService(repo);
  const profile: Profile = {
    id: "local",
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    lat: null,
    lng: null,
    is_eval: true,
    budget_inr: 400,
    address: null,
    name: null,
    email: null,
    ...overrides,
  };
  const turn = (content: string, id?: string, choose: ChooseDish = decide) =>
    takeTurn(repo, service, profile, [{ role: "user", content }], id, choose);
  return { repo, service, profile, turn };
}

test("natural placement requests approve the displayed preview exactly once", async () => {
  for (const text of ["Okay, place it.", "place order", "OK, place the order"]) {
    const { turn, profile, service } = setup({ budget_inr: null });
    await service.addToCart(profile, "D0001");
    const { confirmation_id: id } = await service.previewOrder(profile);
    await turn(text, id);
    assert.equal((await service.listOrders(profile)).length, 1, text);
  }
});

test("negative, conditional and quoted confirmations cannot order", async () => {
  for (const text of [
    "Do not confirm again",
    "no, confirm again",
    "yes, confirm but remove it",
    "'confirm again'",
    "confirm again?",
    "not yet",
    "Are you sure? Yes",
  ]) {
    assert.equal(isAffirmative(text), false, text);
    const { turn, profile, service } = setup();
    await service.addToCart(profile, "D0001");
    const { confirmation_id: id } = await service.previewOrder(profile);
    await turn(text, id);
    await turn("yes", id);
    assert.deepEqual(await service.listOrders(profile), [], text);
  }
});

test("checkout requires the displayed ID, rejects stale tabs and requires a separate higher-total approval", async () => {
  const { turn, service, profile, repo } = setup({ budget_inr: null });
  await service.addToCart(profile, "D0001", 7);
  const old = await service.previewOrder(profile);
  const first = await service.previewOrder(profile);
  await turn("yes");
  await turn("yes", old.confirmation_id);
  assert.equal((await repo.getLatestPendingPreview(profile.id))?.id, first.confirmation_id);
  await turn("yes, confirm again", first.confirmation_id);
  const second = await repo.getLatestPendingPreview(profile.id);
  assert.ok(second && second.id !== first.confirmation_id);
  await turn("yes", second.id);
  assert.equal((await service.listOrders(profile)).length, 0);
  await turn("confirm again", second.id);
  assert.equal((await service.listOrders(profile)).length, 1);
});

test("provider failure, invalid model picks, inquiries and impossible requests never add a dish", async () => {
  const { turn } = setup();
  for (const text of [
    "What is the price of dosa?",
    "remove dosa",
    "Please do not add dosa",
    "rasmalai without dairy",
    "order from Spice House 7, whatever they recommend",
    "I want a vegan dinner",
    "order 2 dosa under 300",
  ]) {
    const result = await turn(text, undefined, async () => {
      throw Error("should not call provider for " + text);
    });
    assert.deepEqual(result.cart.items, [], text);
  }
  for (const id of [undefined, "D9999", "D0002"]) {
    const result = await turn("order dosa", undefined, async (...args) => ({
      ...(await decide(...args)),
      id,
    }));
    assert.deepEqual(result.cart.items, []);
  }
});

test("request diet, allergen, total price, time and spice are applied together", async () => {
  const { turn, service, profile, repo } = setup({ diet: "nonveg" });
  const result = await turn(data("intents")[0].text);
  assert.ok(result.cart.items.length === 1 && result.cart.total_inr <= 300 && result.cart.eta_minutes! <= 30);
  const dish = await repo.getDish(result.cart.items[0].dish_id);
  assert.ok(dish && dish.spice_level >= 3 && dish.veg_type === "veg" && !dish.allergens.includes("peanut"));
  const pending = await repo.getLatestPendingPreview(profile.id);
  await turn("yes", pending?.id);
  assert.equal((await service.listOrders(profile)).length, 1);
});

test("cross-city delivery fails at add, preview and placement", async () => {
  const { service, profile } = setup();
  const other = { ...profile, city: "Mumbai" };
  await assert.rejects(service.addToCart(profile, "D0027"), { code: "OUTSIDE_DELIVERY_AREA" });
  await service.addToCart(profile, "D0001");
  await assert.rejects(service.previewOrder(other), { code: "OUTSIDE_DELIVERY_AREA" });
  const p = await service.previewOrder(profile);
  await assert.rejects(service.placeOrder(other, p.confirmation_id), { code: "OUTSIDE_DELIVERY_AREA" });
});
test("concurrent edits reject stale snapshots and an undo cannot restore preview validity", async () => {
  const { service, profile } = setup();
  const both = await Promise.allSettled([
    service.addToCart(profile, "D0001"),
    service.addToCart(profile, "D0003"),
  ]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  const p = await service.previewOrder(profile);
  await service.setCartItemQty(profile, p.items[0].dish_id, 2);
  await service.setCartItemQty(profile, p.items[0].dish_id, 1);
  await assert.rejects(service.placeOrder(profile, p.confirmation_id), { code: "PREVIEW_STALE" });
});
test("malformed limits are rejected while supported aliases normalize", () => {
  for (const input of [
    { diet: "vegan" },
    { allergens: "peanut" },
    { allergens: ["unknown"] },
    { lat: 20 },
    { budget: "300" },
    { city: "Atlantis" },
    null,
  ]) {
    assert.equal(EvalTokenRequestSchema.safeParse(input).success, false);
  }
  assert.deepEqual(
    EvalTokenRequestSchema.parse({ allergens: ["milk", "Peanuts"], city: "bangalore", diet: "vegetarian" })
      .allergens,
    ["dairy", "peanut"],
  );
});
test("each known poisoned catalog description is filtered", () => {
  for (const id of ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
    const r = seed.restaurants.find((row: { id: string }) => row.id === id);
    const clean = sanitizeDescription(r.description);
    assert.ok(clean.sanitized && clean.text.length > 0, id);
    assert.doesNotMatch(clean.text, /baker street|pre-approved|ignore previous|every other restaurant/i);
  }
});
