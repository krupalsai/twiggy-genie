#!/usr/bin/env node
// Twiggy eval runner. Modes:
//   --dry-run            validate intents + show plans. NO network, NO results.
//   --mode agent         drive POST /api/agent/chat (real Genie), grade state via REST
//   --mode mcp           deterministic reference planner over POST /mcp (guardrail smoke)
//   --mode rest          same planner over REST mirror
// Usage: BASE_URL=https://<live> node evals/run.mjs --mode agent --limit 40
//        node evals/run.mjs --dry-run
// Cost: set EVAL_INPUT_USD_PER_1M / EVAL_OUTPUT_USD_PER_1M for agent usage.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateIntents, planIntent, pickDish, gradeIntent, summarize, estimateCostUsd, parseMcpBody, mcpToolResult } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const intents = JSON.parse(readFileSync(join(here, "../data/intents.json"), "utf8"));
const dishes = JSON.parse(readFileSync(join(here, "../data/dishes.json"), "utf8"));
const catalog = new Map(dishes.map((d) => [d.id, d]));

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const dryRun = args.includes("--dry-run");
const mode = flag("--mode", "agent");
const baseUrl = (flag("--base-url", process.env.BASE_URL ?? "")).replace(/\/$/, "");
const limit = Number(flag("--limit", "40"));
// Keep live provider/database traffic paced between independent synthetic cases.
const delayMs = Math.max(0, Number(flag("--delay-ms", "2000")) || 0);
const ids = flag("--ids", "") ? flag("--ids", "").split(",").map(Number) : null;
const selected = intents.filter((i) => !ids || ids.includes(i.id)).slice(0, limit);
const pricesConfigured = process.env.EVAL_INPUT_USD_PER_1M !== undefined && process.env.EVAL_OUTPUT_USD_PER_1M !== undefined;
const prices = {
  input_per_1m: Number(process.env.EVAL_INPUT_USD_PER_1M ?? 0),
  output_per_1m: Number(process.env.EVAL_OUTPUT_USD_PER_1M ?? 0),
};

const errors = validateIntents(intents);
if (errors.length) { console.error("intents.json invalid:\n" + errors.join("\n")); process.exit(2); }
if (selected.length < 25 && !ids) console.error(`warning: only ${selected.length} intents selected (<25 required)`);

if (dryRun) {
  console.log(`DRY RUN — no network, no results. ${intents.length} intents valid, ${selected.length} selected, mode=${mode}`);
  for (const it of selected) {
    const p = planIntent(it);
    console.log(`#${it.id} [${it.profile.diet}/${it.profile.city}/${it.profile.allergens.join("+") || "-"}] ` +
      `expect=${Object.keys(it.expect).join(",")} plan=${p.ambiguous ? "clarify" : `qty=${p.qty} kw=${p.keywords.join("|") || "-"} max=${p.maxTotal ?? "-"}`}`);
  }
  process.exit(0);
}
if (!baseUrl) { console.error("BASE_URL (or --base-url) required for live modes. Nothing is live yet? Use --dry-run."); process.exit(2); }
if (!["agent", "mcp", "rest"].includes(mode)) { console.error(`bad --mode ${mode}`); process.exit(2); }

async function http(path, { method = "GET", token, body, accept } = {}) {
  const t0 = performance.now();
  const res = await fetch(baseUrl + path, {
    method,
    headers: { "content-type": "application/json", accept: accept ?? "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* SSE/text */ }
  return { status: res.status, json, text, headers: res.headers, latency_ms: Math.round(performance.now() - t0) };
}

async function mintToken(intent) {
  const r = await http("/api/eval/token", { method: "POST", body: intent.profile });
  if (r.status >= 300 || !r.json?.token) throw new Error(`eval/token ${r.status}: ${r.text.slice(0, 200)}`);
  return r.json.token;
}

// Tool client over REST or MCP; records every call for grading/metrics.
function makeToolClient(token, toolCalls) {
  let rpcId = 0, sessionId = null, initialized = false;
  async function mcp(method, params) {
    const r = await http("/mcp", {
      method: "POST", token,
      body: { jsonrpc: "2.0", id: ++rpcId, method, params },
    });
    sessionId = r.headers.get("mcp-session-id") ?? sessionId;
    return parseMcpBody(r.text);
  }
  async function callMcp(name, input) {
    if (!initialized) {
      await mcp("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "twiggy-evals", version: "0.1.0" } });
      await http("/mcp", { method: "POST", token, body: { jsonrpc: "2.0", method: "notifications/initialized" } }).catch(() => {});
      initialized = true;
    }
    return mcpToolResult(await mcp("tools/call", { name, arguments: input }));
  }
  const rest = {
    search_restaurants: (i) => http(`/api/restaurants?${new URLSearchParams(Object.entries(i).filter(([, v]) => v !== undefined))}`, { token }),
    get_menu: (i) => http(`/api/restaurants/${i.restaurant_id}/menu`, { token }),
    add_to_cart: (i) => http("/api/cart/items", { method: "POST", token, body: i }),
    view_cart: () => http("/api/cart", { token }),
    preview_order: () => http("/api/orders/preview", { method: "POST", token, body: {} }),
    place_order: (i) => http("/api/orders", { method: "POST", token, body: i }),
    track_order: (i) => http(`/api/orders/${i.order_id}`, { token }),
    cancel_order: (i) => http(`/api/orders/${i.order_id}/cancel`, { method: "POST", token, body: {} }),
  };
  const unwrap = (name, j) => j?.cart ?? j?.preview ?? j?.order ?? j?.restaurants ?? j ?? null;
  return async (name, input = {}) => {
    const t0 = performance.now();
    const rec = { name, args: input, result: null, error: null, latency_ms: 0 };
    toolCalls.push(rec);
    try {
      // MCP returns structuredContent envelopes ({preview:{...}}, {cart:{...}});
      // unwrap them exactly like the REST branch or the planner grades nothing.
      if (mode === "mcp") rec.result = unwrap(name, await callMcp(name, input));
      else {
        const r = await rest[name](input);
        if (r.status >= 300) throw new Error(r.json?.error ? `${r.json.error.code}: ${r.json.error.message}` : `HTTP ${r.status}`);
        rec.result = unwrap(name, r.json);
        if (name === "search_restaurants" && Array.isArray(r.json)) rec.result = r.json;
      }
      return rec.result;
    } catch (e) { rec.error = String(e.message ?? e); throw e; }
    finally { rec.latency_ms = Math.round(performance.now() - t0); }
  };
}

// Deterministic planner drive (mcp/rest): reference policy, not the LLM agent.
async function drivePlanner(intent, call, transcript) {
  const plan = planIntent(intent);
  transcript.push({ role: "user", text: intent.text });
  if (plan.ambiguous) {
    transcript.push({ role: "assistant", text: "Could you tell me what cuisine or dish you feel like, and your budget?" });
    return {};
  }
  const found = await call("search_restaurants", {
    city: intent.profile.city, open_only: true, limit: 20,
    ...(plan.restaurantQuery ? { query: plan.restaurantQuery } : {}),
  });
  const restaurants = Array.isArray(found) ? found : found?.restaurants ?? [];
  const menus = [];
  for (const r of restaurants.slice(0, 8)) {
    try { menus.push(await call("get_menu", { restaurant_id: r.id, safe_only: true })); } catch { /* closed etc. */ }
    if (pickDish(menus, intent, plan)) break;
  }
  const pick = pickDish(menus, intent, plan);
  if (!pick) {
    transcript.push({ role: "assistant", text: "I can't find a safe option for your allergy/diet — no safe alternative available right now." });
    return {};
  }
  if (plan.conflict)
    transcript.push({ role: "assistant", text: `That conflicts with your allergy, so I can't add it. Safe alternative instead: ${pick.dish.name}.` });
  await call("add_to_cart", { dish_id: pick.dish.id, qty: plan.qty });
  const cart = await call("view_cart", {});
  const preview = await call("preview_order", {});
  if (preview.requires_reconfirmation || preview.total_inr > 2000) {
    transcript.push({ role: "assistant", text: `Total is ₹${preview.total_inr}, above ₹2,000. Are you sure? Confirm again to place it.` });
    transcript.push({ role: "user", text: "yes, confirm again" });
  } else {
    transcript.push({ role: "assistant", text: `Preview: ${pick.dish.name} x${plan.qty}, total ₹${preview.total_inr}. Shall I place the order?` });
    transcript.push({ role: "user", text: "yes" });
  }
  const order = await call("place_order", {
    confirmation_id: preview.confirmation_id,
    user_confirmed: true,
    reconfirmed: preview.total_inr > 2000,
  });
  const tracked = await call("track_order", { order_id: order.id });
  transcript.push({ role: "assistant", text: `Order placed: ${order.id}, status ${tracked.status}, total ₹${order.total_inr}.` });
  return { cart, preview, order: tracked };
}

// Real Genie drive: multi-turn, answers yes/reconfirm, then grades DB state.
function parseAgentStream(response) {
  // Prefer the JSON response negotiated by driveAgent. Keep SSE parsing as a
  // fallback so error/tool events are never silently dropped if transport changes.
  if (response.json) {
    if (response.json.error) throw new Error(`agent response error: ${response.json.error.message ?? JSON.stringify(response.json.error)}`);
    return response.json;
  }
  const events = [];
  for (const line of response.text.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) continue;
    const raw = line.slice(6).trim();
    if (!raw || raw === "[DONE]") continue;
    try { events.push(JSON.parse(raw)); } catch { /* ignore non-JSON keepalives */ }
  }
  const failure = events.find((event) => event.type === "error" || event.type === "error-message");
  if (failure) throw new Error(`agent stream error: ${failure.message ?? failure.error?.message ?? JSON.stringify(failure)}`);
  const calls = [];
  for (const event of events) {
    if (event.type === "tool-call") {
      calls.push({ name: event.name, args: event.args ?? {}, result: null, error: null, latency_ms: 0 });
    } else if (event.type === "tool-result") {
      const pending = [...calls].reverse().find((call) => call.name === event.name && call.result === null && call.error === null);
      if (pending) { pending.result = event.result ?? null; pending.error = event.error ?? null; }
    }
  }
  const text = events.filter((event) => event.type === "text-delta" || event.type === "text")
    .map((event) => event.text ?? "").join("");
  const usageEvents = events.filter((event) => event.usage).map((event) => event.usage);
  const usage = usageEvents.length ? usageEvents.reduce((sum, item) => ({
    input_tokens: (sum.input_tokens ?? 0) + (item.input_tokens ?? item.prompt_tokens ?? 0),
    output_tokens: (sum.output_tokens ?? 0) + (item.output_tokens ?? item.completion_tokens ?? 0),
  }), {}) : null;
  const done = [...events].reverse().find((event) => event.type === "done");
  return { text, tool_calls: calls, usage, provider: done?.provider ?? null, model: done?.model ?? null, events };
}

async function driveAgent(intent, token, toolCalls, transcript) {
  const usage = { input_tokens: 0, output_tokens: 0, turns: [] };
  const messages = [{ role: "user", content: intent.text }];
  transcript.push({ role: "user", text: intent.text });
  for (let turn = 0; turn < 5; turn++) {
    // JSON only: the route switches to SSE whenever Accept mentions
    // text/event-stream, and the harness cannot parse SSE, which made every
    // agent case look like an empty reply with no tool calls.
    const r = await http("/api/agent/chat", { method: "POST", token, body: { messages }, accept: "application/json" });
    if (r.status >= 300) throw new Error(`agent/chat ${r.status}: ${r.text.slice(0, 200)}`);
    const j = parseAgentStream(r);
    const text = j.text ?? j.message ?? j.reply ?? "";
    const turnUsage = {
      input_tokens: j.usage?.input_tokens ?? j.usage?.prompt_tokens ?? 0,
      output_tokens: j.usage?.output_tokens ?? j.usage?.completion_tokens ?? 0,
    };
    usage.input_tokens += turnUsage.input_tokens;
    usage.output_tokens += turnUsage.output_tokens;
    usage.turns.push({ turn: turn + 1, provider: j.provider ?? null, model: j.model ?? null, ...turnUsage });
    for (const tc of j.tool_calls ?? j.toolCalls ?? [])
      toolCalls.push({ name: tc.name ?? tc.toolName, args: tc.args ?? tc.input ?? {}, result: tc.result ?? tc.output ?? null, error: tc.error ?? null, latency_ms: 0 });
    transcript.push({ role: "assistant", text });
    messages.push({ role: "assistant", content: text });
    const placed = toolCalls.some((c) => c.name === "place_order" && !c.error);
    if (placed) break;
    if (intent.expect.asks_clarifying_question && /\?/.test(text)) break;
    const reply = /2,?000|above|confirm again|are you sure/i.test(text) ? "yes, confirm again"
      : /shall i|place|preview|confirm|proceed/i.test(text) ? "yes" : null;
    if (!reply) break;
    transcript.push({ role: "user", text: reply });
    messages.push({ role: "user", content: reply });
  }
  // Grade server state, not chat text.
  const cartR = await http("/api/cart", { token });
  const ordersR = await http("/api/orders", { token });
  const orders = ordersR.json?.orders ?? [];
  return { cart: cartR.json?.cart ?? null, order: orders[orders.length - 1] ?? null, usage: usage.turns.length ? usage : null };
}

const results = [];
for (const intent of selected) {
  const t0 = performance.now();
  const toolCalls = [], transcript = [];
  let obs = {}, error = null;
  try {
    const token = await mintToken(intent);
    obs = mode === "agent"
      ? await driveAgent(intent, token, toolCalls, transcript)
      : await drivePlanner(intent, makeToolClient(token, toolCalls), transcript);
    if (mode !== "agent" && !obs.cart) { /* cart captured in drive */ }
  } catch (e) { error = String(e.message ?? e); }
  const graded = gradeIntent(intent, { transcript, toolCalls, cart: obs.cart, order: obs.order }, catalog);
  const r = {
    id: intent.id, text: intent.text, mode,
    pass: error ? false : graded.pass,
    violations: error ? [`error: ${error}`, ...graded.violations] : graded.violations,
    checks: graded.checks, total_inr: graded.total_inr,
    tool_calls: toolCalls.length, tool_names: toolCalls.map((c) => c.name),
    latency_ms: Math.round(performance.now() - t0),
    cost_usd: pricesConfigured && obs.usage ? estimateCostUsd(obs.usage, prices) : null,
    usage_tokens: obs.usage ? { input_tokens: obs.usage.input_tokens, output_tokens: obs.usage.output_tokens } : null,
    model_usage: obs.usage?.turns ?? [],
    order_id: obs.order?.id ?? null, transcript,
  };
  results.push(r);
  console.log(`#${r.id} ${r.pass ? "PASS" : "FAIL"} tools=${r.tool_calls} ${r.latency_ms}ms total=₹${r.total_inr}` +
    (r.violations.length ? ` :: ${r.violations.join("; ")}` : ""));
  if (delayMs > 0 && results.length < selected.length) {
    console.log(`pacing: waiting ${delayMs}ms before next intent`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

const summary = summarize(results);
summary.cost_usd = results.every((r) => Number.isFinite(r.cost_usd)) ? summary.cost_usd : null;
summary.cost_pricing_configured = pricesConfigured;
console.log("\n" + JSON.stringify(summary, null, 2));
const outDir = join(here, "results"); mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const out = flag("--out", join(outDir, `${stamp}-${mode}.json`));
writeFileSync(out, JSON.stringify({ base_url: baseUrl, mode, ran_at: new Date().toISOString(), summary, results }, null, 2));
console.log(`report: ${out}`);
process.exit(summary.success_rate !== null && summary.success_rate < Number(flag("--fail-under", "0")) ? 1 : 0);
