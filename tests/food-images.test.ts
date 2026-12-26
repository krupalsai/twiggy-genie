import assert from "node:assert";
import test from "node:test";
import { FOOD_PHOTOS, foodPhotoFor } from "../src/lib/food-photos.ts";

test("every category photo is a Wikimedia Commons image with a credit page", () => {
  assert.ok(FOOD_PHOTOS.length >= 12);
  for (const p of FOOD_PHOTOS) {
    assert.match(p.src, /^https:\/\/upload\.wikimedia\.org\//, p.category);
    assert.match(p.creditPage, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, p.category);
    assert.ok(p.alt.length > 3 && p.keywords.length > 0, p.category);
  }
});

test("no Zomato/Swiggy asset hosts", () => {
  for (const p of FOOD_PHOTOS) assert.doesNotMatch(`${p.src} ${p.creditPage}`, /zomato|swiggy/i);
});

test("dish names map to their category photo", () => {
  assert.equal(foodPhotoFor("Mysore Masala Dosa").category, "dosa");
  assert.equal(foodPhotoFor("Hyderabadi Chicken Biryani").category, "biryani");
  assert.equal(foodPhotoFor("Pani Puri (Special)").category, "chaat");
  assert.equal(foodPhotoFor("Veg Hakka Noodles").category, "noodles");
  assert.equal(foodPhotoFor("Paneer Butter Masala").category, "curry");
  assert.equal(foodPhotoFor("Gulab Jamun").category, "dessert");
  assert.equal(foodPhotoFor("Idli Sambar").category, "idli");
});

test("longest keyword wins and unknown dishes rotate, not all thali", () => {
  assert.equal(foodPhotoFor("Schezwan Fried Rice").category, "fried-rice");
  assert.notEqual(foodPhotoFor("Mystery Special").category, "thali");
});

test("combo suffix does not hijack photo to thali", () => {
  assert.equal(foodPhotoFor("Masala Dosa (Combo)", "South Indian").category, "dosa");
  assert.equal(foodPhotoFor("Fruit Custard (Regular)", "Desserts").category, "dessert");
  assert.equal(foodPhotoFor("Veg Manchurian (Large)", "Chinese").category, "noodles");
  assert.equal(foodPhotoFor("Chole Bhature (Combo)", "North Indian").category, "chaat");
  assert.equal(foodPhotoFor("Veg Thali (Coastal) (Regular)", "Seafood").category, "thali");
  assert.notEqual(foodPhotoFor("Mystery Special Dish").category, "thali");
});
