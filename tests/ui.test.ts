import assert from "node:assert";
import test from "node:test";
import {
  GREETING_TEXT,
  appendAssistantDelta,
  applyToolResultState,
  isUnauthorizedStatus,
  nextStateAfterClearCart,
} from "../src/lib/ui-state.ts";
import { listingSummary } from "../src/lib/explore.ts";

test("listingSummary counts open kitchens, and says so when none are open", () => {
  const open = { is_open: true, opens_at: null };
  const shut = { is_open: false, opens_at: "10:00" };
  assert.equal(listingSummary([open, open, shut], "Bengaluru"), "2 open in Bengaluru");
  assert.equal(listingSummary([shut, shut], "Bengaluru"), "All closed in Bengaluru \u00b7 opens 10:00");
  assert.equal(listingSummary([{ is_open: false, opens_at: null }], "Pune"), "All closed in Pune");
  assert.equal(listingSummary([], "Delhi"), "Delhi");
});

test("GREETING_TEXT is defined for initial load and reload", () => {
  assert.match(GREETING_TEXT, /Genie/);
});

test("appendAssistantDelta is pure under StrictMode double-invoke", () => {
  const start = [{ kind: "msg" as const, role: "user" as const, text: "biryani" }];
  const firstA = appendAssistantDelta(start, "Hi", false);
  const firstB = appendAssistantDelta(start, "Hi", false);
  assert.deepEqual(firstA, firstB);
  assert.equal(firstA.length, 2);

  const next = appendAssistantDelta(firstA, " there", true);
  assert.deepEqual(next, [
    { kind: "msg", role: "user", text: "biryani" },
    { kind: "msg", role: "assistant", text: "Hi there" },
  ]);

  const afterTrace = appendAssistantDelta(
    [...next, { kind: "trace", name: "view_cart", summary: "Cart", error: false }],
    "Done",
    false,
  );
  assert.equal(afterTrace.length, 4);
  assert.deepEqual(afterTrace[3], { kind: "msg", role: "assistant", text: "Done" });
});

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
  assert.deepEqual(next, { preview: { confirmation_id: "c1" }, placed: null, placedRef: null });
});

test("place_order clears preview and sets placed banner", () => {
  const next = applyToolResultState(
    { preview: { confirmation_id: "c1" }, placed: null },
    { name: "place_order", error: null, result: { id: "o1", status: "PLACED", total_inr: 250, eta_minutes: 39 } },
  );
  assert.deepEqual(next, {
    preview: null,
    placed: "Order placed · PLACED · ₹250 · ETA ~39 min",
    placedRef: "o1",
  });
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
      placedRef: null,
    });
  }
});

test("clear cart clears preview/placed only when DELETE succeeds", () => {
  const current = { preview: { confirmation_id: "c1" }, placed: "Order old · PLACED · ₹100" };
  assert.deepEqual(nextStateAfterClearCart(current, false), current);
  assert.deepEqual(nextStateAfterClearCart(current, true), { preview: null, placed: null, placedRef: null });
});
