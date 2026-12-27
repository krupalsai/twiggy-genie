import assert from "node:assert/strict";
import test from "node:test";
import { catalogCards, toolTitle } from "../src/lib/chat-cards.ts";

const result = { dishes: [
  { id: "D1", restaurant_id: "R1", name: "Pani Puri", restaurant_name: "Urban Junction 109", price: 92, eta_minutes: 28, safe_for_you: true, restaurant_is_open: true },
  { id: "D2", restaurant_id: "R1", name: "Unsafe", price: 50, safe_for_you: false },
  { id: "D3", restaurant_id: "", name: "Missing restaurant", price: 1, safe_for_you: true },
  { id: "D4", restaurant_id: "R1", name: "Vada Pav", price: 95, safe_for_you: true, restaurant_is_open: false },
  { id: "D5", restaurant_id: "R1", name: "Malformed price", price: NaN, safe_for_you: true },
] };

test("dish cards use verified results and exclude unsafe or malformed records", () => {
  const cards = catalogCards("search_dishes", result, false);
  assert.deepEqual(cards.map(x => x.name), ["Pani Puri", "Vada Pav"]);
  assert.equal(cards[0].price, 92);
  assert.equal(cards[0].eta, 28);
  assert.equal(cards[1].open, false);
});
test("restaurant cards keep only real selectable menu results", () => {
  const cards = catalogCards("search_restaurants", [{ id: "R1", name: "Urban Junction 109", safe_dish_count: 4, min_safe_price_inr: 92, is_open: true },
    { id: "R2", name: "No matches for profile", safe_dish_count: 0 }], false);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].restaurantId, "R1");
});
test("errors and non-discovery tools cannot generate catalogue cards", () => {
  assert.deepEqual(catalogCards("search_dishes", result, true), []);
  assert.deepEqual(catalogCards("place_order", result, false), []);
  assert.deepEqual(catalogCards("search_restaurants", [], false), []);
  assert.equal(toolTitle("search_restaurants"), "Checking restaurants");
});
