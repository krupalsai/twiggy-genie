import assert from "node:assert";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { dishImage, restaurantImage } from "../src/lib/food-images.ts";
import {
  artMotif,
  artPalette,
  artSeed,
  cartCount,
  filterDishes,
  filterRestaurants,
  matchesDish,
  priceBandLabel,
  spiceLabel,
  vegLabel,
  type DishCardData,
  type RestaurantCardData,
} from "../src/lib/explore.ts";

const restaurant: RestaurantCardData = {
  id: "R001",
  name: "Spice House 7",
  cuisine: "North Indian",
  description: "Tandoor kitchen",
  rating: 4.3,
  price_band: 2,
  eta_minutes: 31,
  is_open: true,
  safe_dish_count: 9,
  min_safe_price_inr: 120,
};

const other: RestaurantCardData = {
  ...restaurant,
  id: "R002",
  name: "Coastal Point",
  cuisine: "South Indian",
  description: "Dosa and filter coffee",
};

const dish: DishCardData = {
  id: "D0001",
  restaurant_id: "R001",
  name: "Paneer Tikka",
  price: 240,
  veg_type: "veg",
  spice_level: 2,
  rating: 4.1,
  jain_friendly: true,
  allergens: ["dairy"],
  safe_for_you: true,
  blocked_reason: null,
};

test("generated artwork seeds are stable and id-specific", () => {
  assert.equal(artSeed("R001"), artSeed("R001"));
  assert.notEqual(artSeed("R001"), artSeed("R002"));
  assert.ok(artSeed("D0001") >= 0);
  for (const id of ["R001", "R002", "D0001", "D2999", "menu"]) {
    const palette = artPalette(artSeed(id));
    assert.match(palette.from, /^#[0-9a-f]{6}$/);
    assert.match(palette.ink, /^#[0-9a-f]{6}$/);
    const motif = artMotif(artSeed(id));
    assert.ok(motif >= 0 && motif < 4);
  }
});

test("restaurant search matches name, cuisine and description tokens", () => {
  const all = [restaurant, other];
  assert.equal(filterRestaurants(all, "").length, 2);
  assert.deepEqual(filterRestaurants(all, "  ").length, 2);
  assert.deepEqual(filterRestaurants(all, "south indian").map((r) => r.id), ["R002"]);
  assert.deepEqual(filterRestaurants(all, "tandoor").map((r) => r.id), ["R001"]);
  assert.deepEqual(filterRestaurants(all, "spice house").map((r) => r.id), ["R001"]);
  assert.deepEqual(filterRestaurants(all, "sushi"), []);
});

test("dish search filters on the dish name only", () => {
  assert.equal(matchesDish(dish, ""), true);
  assert.equal(matchesDish(dish, "paneer"), true);
  assert.equal(matchesDish(dish, "dosa"), false);
  assert.deepEqual(filterDishes([dish], "PAN").length, 1);
});

test("price band and spice labels stay in range", () => {
  assert.equal(priceBandLabel(1), "\u20b9");
  assert.equal(priceBandLabel(4), "\u20b9\u20b9\u20b9\u20b9");
  assert.equal(priceBandLabel(0), "\u20b9");
  assert.equal(priceBandLabel(9), "\u20b9\u20b9\u20b9\u20b9");
  assert.equal(spiceLabel(0), "No heat");
  assert.equal(spiceLabel(2), "Medium");
  assert.equal(spiceLabel(9), "Fiery");
  assert.equal(spiceLabel(-3), "No heat");
});

test("veg labels keep egg distinct from veg and non-veg", () => {
  assert.equal(vegLabel("veg"), "Veg");
  assert.equal(vegLabel("egg"), "Egg");
  assert.equal(vegLabel("nonveg"), "Non-veg");
});

test("cart count sums quantities", () => {
  assert.equal(cartCount([]), 0);
  assert.equal(cartCount([{ qty: 2 }, { qty: 3 }]), 5);
});

test("every dish in the seed maps to a committed photo", () => {
  const dishes = JSON.parse(readFileSync("data/dishes.json", "utf8")) as { name: string }[];
  const missing = dishes.filter((d) => !dishImage(d.name));
  assert.equal(missing.length, 0, `unmapped dishes: ${missing.slice(0, 5).map((d) => d.name).join(", ")}`);
  const files = new Set(dishes.map((d) => dishImage(d.name)));
  for (const f of files) {
    assert.ok(existsSync(`public${f}`), `missing file for ${f}`);
  }
});

test("restaurants resolve to a photo by name or cuisine", () => {
  assert.equal(restaurantImage("Biryani Express 31", "Desserts"), "/food/biryani.jpg");
  assert.equal(restaurantImage("Coastal Point", "Seafood"), "/food/seafood.jpg");
  assert.equal(restaurantImage("Some Place", "Unknown"), "/food/thali.jpg");
});
