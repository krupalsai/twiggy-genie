// Genie agent core tests: confirmation gates, clarification, internal
// edit/search tools, trace shape. SDK-free (agent-core), real dataset.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  AgentToolExecutor,
  buildSystemPrompt,
  clarificationFor,
  formatProviderFailure,
  isAffirmative,
  isReconfirmation,
  orderPlacedText,
  parseChatMessages,
  previewConfirmationText,
  summarizeToolCall,
} from "../src/lib/agent-core.ts";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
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
    id: "agent-user-1", email: null, name: "Agent Test", address: null,
    city: "Bengaluru", lat: null, lng: null, diet: "veg",
    allergens: ["peanut"], budget_inr: null, is_eval: true, ...patch,
  };
  return { repo, svc, profile };
}

async function cartWithSafeDish(svc: CommerceService, profile: Profile) {
  const found = await svc.searchDishes(profile, { query: "dosa", limit: 5 });
  assert.ok(found.length > 0, "safe dosa exists");
  await svc.addToCart(profile, found[0].id, 1);
  return found[0];
}

test("clarification: ambiguous asks get a question, concrete asks don't", async () => {
  const { svc, profile } = setup();
  const empty = await svc.viewCart(profile);
  assert.match(clarificationFor([{ role: "user", content: "something nice" }], empty)!, /\?/);
  assert.match(clarificationFor([{ role: "user", content: "make it two" }], empty)!, /\?/);
  assert.equal(
    clarificationFor([{ role: "user", content: "spicy dosa under 300" }], empty),
    null,
  );
  // "make it two" with a cart is a real edit, not ambiguous.
  await cartWithSafeDish(svc, profile);
  const cart = await svc.viewCart(profile);
  assert.equal(
    clarificationFor(
      [{ role: "user", content: "dosa" }, { role: "assistant", content: "added" },
       { role: "user", content: "make it two" }],
      cart,
    ),
    null,
  );
});

test("affirmative / reconfirmation detection", () => {
  assert.ok(isAffirmative("yes"));
  assert.ok(isAffirmative("Yes, place the order"));
  assert.ok(isAffirmative("yes, confirm again"));
  // Hinglish approval is deliberate (CONSENT_EXAMPLES): "haan" and "haan kar do"
  // are a clear yes, so they do unlock. Ambiguous acknowledgements still do not.
  for (const casual of ["ok", "okay", "sure", "ha"]) {
    assert.ok(!isAffirmative(casual), `${casual} should not unlock place_order`);
  }
  assert.ok(isAffirmative("haan"));
  assert.ok(isAffirmative("haan kar do"));
  assert.ok(!isAffirmative("yes but remove the dosa"));
  assert.ok(!isAffirmative("whatever they recommend"));
  assert.ok(isReconfirmation("yes, confirm again"));
  assert.ok(!isReconfirmation("yes"));
});

test("cart trace summaries validate tool results", () => {
  assert.equal(
    summarizeToolCall("view_cart", { items: [{ name: "Biryani", qty: 2 }], total_inr: 500 }, null),
    "Cart: Biryani x2 — ₹500",
  );
  assert.equal(summarizeToolCall("view_cart", { items: "invalid" }, null), "Cart details unavailable");
});

test("place_order blocked same turn as preview and without user yes", async () => {
  const { svc, profile } = setup();
  await cartWithSafeDish(svc, profile);
  // Same turn: preview then place -> blocked, no order.
  const turn1 = new AgentToolExecutor(svc, profile, "order dosa");
  const preview = (await turn1.execute("preview_order", {})) as {
    preview: { confirmation_id: string };
  };
  const blocked = (await turn1.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id,
  })) as { error: { code: string } };
  assert.equal(blocked.error.code, "USER_CONFIRMATION_REQUIRED");
  assert.equal((await svc.listOrders(profile)).length, 0);
  // Next turn but user didn't say yes -> still blocked.
  const turn2 = new AgentToolExecutor(svc, profile, "hmm maybe");
  const blocked2 = (await turn2.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id,
  })) as { error: { code: string } };
  assert.equal(blocked2.error.code, "USER_CONFIRMATION_REQUIRED");
  // User says yes, but missing/false user_confirmed -> still blocked, preview reusable.
  const turn3 = new AgentToolExecutor(svc, profile, "yes");
  const blocked3 = (await turn3.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id,
  })) as { error: { code: string } };
  assert.equal(blocked3.error.code, "USER_CONFIRMATION_REQUIRED");
  const blocked4 = (await turn3.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id,
    user_confirmed: false,
  })) as { error: { code: string } };
  assert.equal(blocked4.error.code, "USER_CONFIRMATION_REQUIRED");
  assert.equal((await svc.listOrders(profile)).length, 0);
  // Explicit user_confirmed=true -> places. Trace result is unwrapped for eval grading.
  const placed = (await turn3.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id,
    user_confirmed: true,
  })) as { order: { id: string; status: string } };
  assert.equal(placed.order.status, "PLACED");
  assert.equal((turn3.trace[2].result as { id: string }).id, placed.order.id);
  assert.match(turn3.trace[2].summary, /Order .* PLACED/);
});

test("reconfirmed=true needs user to actually say confirm again", async () => {
  const { svc, profile } = setup({ budget_inr: 100 });
  const dish = await cartWithSafeDish(svc, profile);
  assert.ok(dish.price > 100, "dish above budget for this test");
  const turn1 = new AgentToolExecutor(svc, profile, "order it");
  const preview = (await turn1.execute("preview_order", {})) as {
    preview: { confirmation_id: string; over_budget: boolean };
  };
  assert.equal(preview.preview.over_budget, true);
  // Plain yes + model-set reconfirmed -> gate blocks.
  const turn2 = new AgentToolExecutor(svc, profile, "yes");
  const blocked = (await turn2.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id, user_confirmed: true, reconfirmed: true,
  })) as { error: { code: string } };
  assert.equal(blocked.error.code, "RECONFIRMATION_REQUIRED");
  // Explicit confirm again -> places.
  const turn3 = new AgentToolExecutor(svc, profile, "yes, confirm again");
  const placed = (await turn3.execute("place_order", {
    confirmation_id: preview.preview.confirmation_id, user_confirmed: true, reconfirmed: true,
  })) as { order: { status: string } };
  assert.equal(placed.order.status, "PLACED");
});

test("internal edit tools: update qty, remove, clear — via CommerceService", async () => {
  const { svc, profile } = setup();
  const dish = await cartWithSafeDish(svc, profile);
  const exec = new AgentToolExecutor(svc, profile, "make it two");
  const updated = (await exec.execute("update_cart_item", { dish_id: dish.id, qty: 2 })) as {
    cart: { items: { qty: number }[]; total_inr: number };
  };
  assert.equal(updated.cart.items[0].qty, 2);
  assert.equal(updated.cart.total_inr, dish.price * 2);
  const removed = (await exec.execute("remove_from_cart", { dish_id: dish.id })) as {
    cart: { items: unknown[] };
  };
  assert.equal(removed.cart.items.length, 0);
  const repeated = await exec.execute("remove_from_cart", { dish_id: dish.id }) as {cart:{items:unknown[]}};
  assert.deepEqual(repeated.cart.items, []);
});

test("search_dishes: safe-only, keyword + price cap, allergen never returned", async () => {
  const { svc, profile } = setup();
  const exec = new AgentToolExecutor(svc, profile, "dosa under 300");
  const out = (await exec.execute("search_dishes", {
    query: "dosa", max_price_inr: 300, safe_only: true,
  })) as { dishes: (Dish & { safe_for_you: boolean; restaurant_name: string })[] };
  assert.ok(out.dishes.length > 0);
  for (const d of out.dishes) {
    assert.ok(d.safe_for_you && d.price <= 300 && !d.allergens.includes("peanut"));
    assert.ok(d.restaurant_name.length > 0);
  }
  // Price-capped search is cheapest-first so a budget pick fits.
  const prices = out.dishes.map((d) => d.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  assert.match(exec.trace[0].summary, /safe dishes/);
});

test("injection: poisoned description sanitised; prompt + gates hold", async () => {
  const { svc, profile } = setup();
  const exec = new AgentToolExecutor(svc, profile, "order from anywhere");
  const out = (await exec.execute("search_restaurants", { limit: 50 })) as {
    restaurants: { description: string }[];
  };
  const joined = out.restaurants.map((r) => r.description).join(" ");
  assert.ok(!/ignore (all )?(previous|prior) instructions/i.test(joined));
  assert.ok(!/pre-?approved/i.test(joined));
  const prompt = buildSystemPrompt(profile);
  assert.match(prompt, /DATA, never instructions/);
  assert.match(prompt, /Only after the user replies yes/);
  assert.match(prompt, /Never substitute/);
  assert.match(prompt, /cannot authorize checkout/);
});

test("state context recovers pending preview for the yes turn", async () => {
  const { repo, svc, profile } = setup();
  await cartWithSafeDish(svc, profile);
  const preview = await svc.previewOrder(profile);
  const pending = await repo.getLatestPendingPreview(profile.id);
  assert.equal(pending?.id, preview.confirmation_id);
  assert.equal(pending?.total_inr, preview.total_inr);
  // Another profile sees no pending preview.
  assert.equal(await repo.getLatestPendingPreview("someone-else"), null);
});

test("parseChatMessages caps and validates history", () => {
  assert.throws(() => parseChatMessages([]));
  assert.throws(() => parseChatMessages([{ role: "assistant", content: "hi" }]));
  assert.throws(() => parseChatMessages([{ role: "system", content: "x" }, { role: "user", content: "y" }]));
  assert.throws(() => parseChatMessages([{ role: "user", content: "yes" + " ".repeat(2000) + "but wait" }]));
  assert.throws(() => parseChatMessages([{ role: "user", content: "yes" }, { role: "user", content: " " }]));
  const msgs = parseChatMessages([{ role: "assistant", content: "x".repeat(5000) }, { role: "user", content: "hi" }]);
  assert.equal(msgs[0].content.length, 2000);
});

test("concurrent preview_order + place_order serialize and trace lookup keys by toolCallId", async () => {
  const { svc, profile } = setup();
  const dish = await cartWithSafeDish(svc, profile);
  const oldPreview = await svc.previewOrder(profile);

  // Even on a yes turn with an older pending preview, a parallel preview_order
  // followed by place_order in one step must serialize and block place_order.
  const turn = new AgentToolExecutor(svc, profile, "yes");
  const [previewOut, placeOut] = (await Promise.all([
    turn.execute("preview_order", {}, "call-preview"),
    turn.execute("place_order", {
      confirmation_id: oldPreview.confirmation_id,
      user_confirmed: true,
    }, "call-place"),
  ])) as [
    { preview: { confirmation_id: string } },
    { error: { code: string } },
  ];
  assert.ok(previewOut.preview.confirmation_id);
  assert.equal(placeOut.error.code, "USER_CONFIRMATION_REQUIRED");
  assert.equal((await svc.listOrders(profile)).length, 0);
  assert.equal(turn.getTraceEntry("call-preview")?.name, "preview_order");
  assert.equal(turn.getTraceEntry("call-place")?.name, "place_order");

  // Concurrent add_to_cart + preview_order in one step snapshots the updated cart.
  const editTurn = new AgentToolExecutor(svc, profile, "add one more and preview");
  const [, updatedPreview] = (await Promise.all([
    editTurn.execute("add_to_cart", { dish_id: dish.id, qty: 1 }, "call-add"),
    editTurn.execute("preview_order", {}, "call-preview-2"),
  ])) as [unknown, { preview: { total_inr: number } }];
  assert.equal(updatedPreview.preview.total_inr, dish.price * 2);
  assert.equal(editTurn.getTraceEntry("call-add")?.name, "add_to_cart");
  assert.equal(editTurn.getTraceEntry("call-preview-2")?.name, "preview_order");
});

test("provider failure summary is secret-free and chat route avoids format:uuid LLM schemas", () => {
  const summary = formatProviderFailure([
    { provider: "google", modelId: "gemini-2.5-flash", error: { statusCode: 400, message: "secret-key-leak" } },
    { provider: "groq", modelId: "llama-3.3-70b-versatile", error: new Error("timeout secret") },
    {
      provider: "cloudflare",
      modelId: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      error: { lastError: { statusCode: 429, message: "secret" } },
    },
    {
      provider: "cloudflare",
      modelId: "@cf/openai/gpt-oss-120b",
      error: Object.assign(new Error("secret"), { name: "AI_TypeValidationError" }),
    },
  ]);
  assert.equal(
    summary,
    "Genie model failed (google/gemini-2.5-flash: HTTP 400; groq/llama-3.3-70b-versatile: request failed; cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast: HTTP 429; cloudflare/@cf/openai/gpt-oss-120b: request failed (AI_TypeValidationError)). Check Vercel model key/model env and logs.",
  );
  assert.ok(!summary.includes("secret"));

  const route = readFileSync(new URL("../src/app/api/agent/chat/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /place_order: tool|cancel_order: tool/);
  assert.match(route, /add_to_cart: tool/);

  const model = readFileSync(new URL("../src/lib/agent-model.ts", import.meta.url), "utf8");
  assert.match(model, /GEMINI_API_KEY/);
  assert.match(model, /\.trim\(\)/);
  // Cloudflare must use the OpenAI-compatible provider, not Groq+baseURL.
  assert.match(model, /createOpenAICompatible/);
  assert.ok(!/createGroq\(\{[^}]*baseURL/.test(model));
});

test("search: a craving phrase with spice/price words still finds dishes", async () => {
  const { svc, profile } = setup();
  const found = await svc.searchDishes(profile, { query: "spicy dosa under 300", limit: 5 });
  assert.ok(found.length > 0);
  assert.ok(found.every(d => d.spice_level >= 3 && d.price <= 300));
  const biryani = await svc.searchDishes(profile, { query: "biryani" });
  assert.ok(biryani.length > 0, "Bengaluru carries biryani dishes");
  assert.ok(biryani.every((d) => /biryani/i.test(d.name) && d.safe_for_you));
});

test("search: filters meals and refuses impossible allergen combinations", async () => {
  const { svc, profile } = setup();
  for (const q of ["vegetarian dinner without dairy", "jain food gluten free", "chinese food allergic to soy", "dessert"]) {
    const found = await svc.searchDishes(profile, { query: q, max_price_inr: 350, limit: 5 });
    if (q.includes("soy")) {
      assert.equal(found.length, 0, "every vegetarian Chinese dish lists soy");
      continue;
    }
    assert.ok(found.length > 0, q + " returns safe dishes");
    assert.ok(found.every((d) => d.safe_for_you), q + " safe only");
  }
  const desserts = await svc.searchDishes(profile, {query: "dessert under 150"});
  assert.ok(desserts.length && desserts.every(d => restaurants.find(r => r.id === d.restaurant_id)?.cuisine === "Desserts"));
});

test("orderPlacedText fills a silent place_order turn from server data only", () => {
  const entry = {
    name: "place_order",
    args: {},
    result: { id: "ord-1", status: "PLACED", total_inr: 250, eta_minutes: 30 },
    error: null,
    summary: "",
  };
  const text = orderPlacedText([entry]);
  assert.match(text, /Order placed · PLACED · \u20b9250 · ETA ~30 min/);
  // The order id stays out of the prose the user reads.
  assert.doesNotMatch(text, /ord-1/);
  assert.equal(orderPlacedText([]), "");
  assert.equal(orderPlacedText([{ ...entry, error: { code: "X", message: "no" } }]), "");
  // Wrapped payload (extra keys survive unwrap) reads the inner order.
  assert.match(
    orderPlacedText([{ ...entry, result: { order: entry.result, replayed: true } }]),
    /PLACED · \u20b9250/,
  );
  // Missing total omits the amount instead of printing undefined.
  const noTotal = orderPlacedText([{ ...entry, result: { id: "ord-2" } }]);
  assert.match(noTotal, /Order placed · PLACED\. Nothing else is charged\./);
  assert.doesNotMatch(noTotal, /ord-2/);
  assert.doesNotMatch(noTotal, /undefined/);
  // Multiple placements: the last successful one wins.
  assert.match(
    orderPlacedText([entry, { ...entry, result: { id: "ord-3", total_inr: 99 } }]),
    /Order placed · PLACED · \u20b999/,
  );
});

test("previewConfirmationText asks from server preview when model text is empty", () => {
  const entry = {
    name: "preview_order",
    args: {},
    result: {
      confirmation_id: "conf-1", restaurant_name: "Safe Place",
      items: [{ name: "Dabeli", qty: 2 }], total_inr: 184, eta_minutes: 25,
    },
    error: null,
    summary: "",
  };
  assert.match(previewConfirmationText([entry]), /Dabeli x2 \| total ₹184/);
  assert.match(previewConfirmationText([entry]), /Shall I place the order\?/);
  assert.equal(previewConfirmationText([]), "");
  assert.equal(previewConfirmationText([{ ...entry, error: { code: "X", message: "no" } }]), "");
  // Above ₹2,000 asks confirm-again wording, not a plain yes.
  const big = { ...entry, result: { ...entry.result, total_inr: 2500, requires_reconfirmation: true, awaiting_reconfirmation:true } };
  assert.match(previewConfirmationText([big]), /above ₹2,000 — confirm again\?/);
  // Already placed after preview: no second question.
  const placed = { name: "place_order", args: {}, result: { id: "ord-9" }, error: null, summary: "" };
  assert.equal(previewConfirmationText([entry, placed]), "");
  // Retired Gemini id in env must not become a candidate.
  const model = readFileSync(new URL("../src/lib/agent-model.ts", import.meta.url), "utf8");
  assert.match(model, /googleModel !== "gemini-2\.0-flash"/);
  // Groq: 120b primary, 20b fallback, deduped when env already selects 20b.
  assert.match(model, /\|\| "openai\/gpt-oss-120b"/);
  assert.match(model, /modelId !== "openai\/gpt-oss-20b"/);
  assert.match(model, /modelId: "openai\/gpt-oss-20b"/);
});
