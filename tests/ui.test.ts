import assert from "node:assert";
import test from "node:test";
import {
  applyToolResultState,
  isUnauthorizedStatus,
  nextStateAfterClearCart,
} from "../src/lib/ui-state.ts";

test("isUnauthorizedStatus detects only 401", () => {
  assert.equal(isUnauthorizedStatus(401), true);
  assert.equal(isUnauthorizedStatus(200), false);
  assert.equal(isUnauthorizedStatus(403), false);
  assert.equal(isUnauthorizedStatus(500), false);
});

test("preview_order clears stale placed banner and sets preview", () => {
  const next = applyToolResultState(
    { preview: null, placed: "Order old · PLACED · ₹100" },
    { name: "preview_order", error: null, result: { confirmation_id: "c1" } },
  );
  assert.deepEqual(next, { preview: { confirmation_id: "c1" }, placed: null });
});

test("place_order clears preview and sets placed banner", () => {
  const next = applyToolResultState(
    { preview: { confirmation_id: "c1" }, placed: null },
    { name: "place_order", error: null, result: { id: "o1", status: "PLACED", total_inr: 250 } },
  );
  assert.deepEqual(next, { preview: null, placed: "Order o1 · PLACED · ₹250" });
});

test("cart mutation clears preview and placed only when successful", () => {
  const current = { preview: { confirmation_id: "c1" }, placed: "Order old · PLACED · ₹100" };
  for (const name of ["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart"]) {
    assert.deepEqual(
      applyToolResultState(current, { name, error: { code: "ALLERGEN_BLOCKED" } }),
      current,
    );
    assert.deepEqual(applyToolResultState(current, { name, error: null }), {
      preview: null,
      placed: null,
    });
  }
});

test("clear cart clears preview/placed only when DELETE succeeds", () => {
  const current = { preview: { confirmation_id: "c1" }, placed: "Order old · PLACED · ₹100" };
  assert.deepEqual(nextStateAfterClearCart(current, false), current);
  assert.deepEqual(nextStateAfterClearCart(current, true), { preview: null, placed: null });
});
