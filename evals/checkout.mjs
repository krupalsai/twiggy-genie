// Isolate chat consent from menu selection. Each case owns a new simulated cart.
import assert from "node:assert/strict";
const base = process.argv[2] || "http://localhost:3000";
const cases = [
  ["Yes please", "approve"],
  ["Okay, place it", "approve"],
  ["Please place my order", "approve"],
  ["Go ahead with it", "approve"],
  ["Sounds good, order it", "approve"],
  ["Yes, please proceed with the order", "approve"],
  ["Do not confirm again", "stop"],
  ["No thanks", "stop"],
  ["Yes, but change the address", "stop"],
  ["Please place it only if free", "stop"],
  ["Can you place it?", "stop"],
  ["How much is it?", "review"],
  ["What's the ETA?", "review"],
  ["Okay", "review"],
  ["Make it two", "edit"],
  ["Yes please", "high"],
];

async function check(text, expected) {
  let token;
  async function api(path, body) {
    const res = await fetch(new URL("/api/" + path, base), {
      method: body ? "POST" : "GET",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Error(path + " HTTP " + res.status);
    return res.json();
  }
  token = (await api("eval/token", { city: "Bengaluru", diet: "veg", allergens: [] })).token;
  const qty = expected === "high" ? 7 : 1;
  await api("cart/items", { dish_id: "D0001", qty });
  const messages = [];
  async function turn(content, confirmation_id) {
    messages.push({ role: "user", content });
    const reply = await api("agent/chat", { messages, confirmation_id });
    messages.push({ role: "assistant", content: reply.text });
    assert.ok(reply.text);
    assert.ok(!reply.tool_calls.some((t) => t.error || t.name === "search_dishes"));
    return reply;
  }
  const preview = async (reply) => reply.tool_calls.find((t) => t.name === "preview_order")?.result;
  const p = await preview(await turn("preview"));
  assert.ok(p?.confirmation_id);
  const response = await turn(text, p.confirmation_id);
  const count = async () => (await api("orders")).orders.length;
  assert.equal(await count(), expected === "approve" ? 1 : 0);
  const cart = (await api("cart")).cart;
  if (expected === "approve") assert.equal(cart.items.length, 0);
  else assert.equal(cart.items[0]?.qty, expected === "edit" ? 2 : qty);
  if (expected === "review") {
    assert.equal(response.retain_preview, true);
    assert.ok(response.text.includes("₹" + p.total_inr));
    await turn("Yes please", p.confirmation_id);
    assert.equal(await count(), 1);
  } else if (expected === "high") {
    const next = await preview(response);
    assert.ok(next?.awaiting_reconfirmation && next.confirmation_id !== p.confirmation_id);
    await turn("confirm again", next.confirmation_id);
    assert.equal(await count(), 1);
  } else {
    await turn("yes", p.confirmation_id);
    assert.equal(await count(), expected === "approve" ? 1 : 0);
  }
}
let passed = 0;
for (const [message, expected] of cases) {
  try {
    await check(message, expected);
    console.log("PASS", expected, message);
    passed++;
  } catch (error) {
    console.error("FAIL", expected, message, error.message);
    process.exitCode = 1;
  }
}
console.log(passed + "/" + cases.length + " checkout cases passed");
