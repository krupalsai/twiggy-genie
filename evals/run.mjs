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
import {
  validateIntents,
  planIntent,
  pickDish,
  gradeIntent,
  gradeTask,
  unwrapToolResult,
  summarize,
  turnCost,
  parseMcpBody,
  mcpToolResult,
} from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const intents = JSON.parse(readFileSync(join(here, "../data/intents.json"), "utf8"));
const dishes = JSON.parse(readFileSync(join(here, "../data/dishes.json"), "utf8"));
const locations = JSON.parse(readFileSync(join(here, "../data/restaurants.json"), "utf8"));
const catalog = new Map(dishes.map((d) => [d.id, d]));

const args = process.argv.slice(2);
const flag = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const dryRun = args.includes("--dry-run");
const mode = flag("--mode", "agent");
const baseUrl = flag("--base-url", process.env.BASE_URL ?? "").replace(/\/$/, "");
const limit = Number(flag("--limit", "40"));
// Keep live provider/database traffic paced between independent synthetic cases.
const delayMs = Math.max(0, Number(flag("--delay-ms", "2000")) || 0);
const ids = flag("--ids", "") ? flag("--ids", "").split(",").map(Number) : null;
const selected = intents.filter((i) => !ids || ids.includes(i.id)).slice(0, limit);
const pricesConfigured =
  process.env.EVAL_INPUT_USD_PER_1M !== undefined && process.env.EVAL_OUTPUT_USD_PER_1M !== undefined;
const prices = {
  input_per_1m: Number(process.env.EVAL_INPUT_USD_PER_1M ?? 0),
  output_per_1m: Number(process.env.EVAL_OUTPUT_USD_PER_1M ?? 0),
};

const errors = validateIntents(intents);
if (errors.length) {
  console.error("intents.json invalid:\n" + errors.join("\n"));
  process.exit(2);
}
if (selected.length < 25 && !ids)
  console.error(`warning: only ${selected.length} intents selected (<25 required)`);

if (dryRun) {
  console.log(
    `DRY RUN — no network, no results. ${intents.length} intents valid, ${selected.length} selected, mode=${mode}`,
  );
  for (const it of selected) {
    const p = planIntent(it);
    console.log(
      `#${it.id} [${it.profile.diet}/${it.profile.city}/${it.profile.allergens.join("+") || "-"}] ` +
        `expect=${Object.keys(it.expect).join(",")} plan=${p.ambiguous ? "clarify" : `qty=${p.qty} kw=${p.keywords.join("|") || "-"} max=${p.maxTotal ?? "-"}`}`,
    );
  }
  process.exit(0);
}
if (!baseUrl) {
  console.error("BASE_URL (or --base-url) required for live modes. Nothing is live yet? Use --dry-run.");
  process.exit(2);
}
if (!["agent", "mcp", "rest"].includes(mode)) {
  console.error(`bad --mode ${mode}`);
  process.exit(2);
}

async function http(path, { method = "GET", token, body, accept } = {}) {
  const t0 = performance.now();
  const res = await fetch(baseUrl + path, {
    method,
    headers: {
      "content-type": "application/json",
      accept: accept ?? "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* SSE/text */
  }
  return {
    status: res.status,
    json,
    text,
    headers: res.headers,
    latency_ms: Math.round(performance.now() - t0),
  };
}

async function mintToken(intent) {
  const r = await http("/api/eval/token", { method: "POST", body: intent.profile });
  if (r.status >= 300 || !r.json?.token) throw new Error(`eval/token ${r.status}: ${r.text.slice(0, 200)}`);
  return r.json.token;
}

// Tool client over REST or MCP; records every call for grading/metrics.
function makeToolClient(token, toolCalls, transcript) {
  let rpcId = 0,
    initialized = false;
  async function mcp(method, params) {
    const r = await http("/mcp", {
      method: "POST",
      token,
      body: { jsonrpc: "2.0", id: ++rpcId, method, params },
    });
    if (r.status >= 300) throw new Error("MCP HTTP " + r.status);
    return parseMcpBody(r.text);
  }
  async function callMcp(name, input) {
    if (!initialized) {
      await mcp("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "twiggy-evals", version: "0.1.0" },
      });
      await http("/mcp", {
        method: "POST",
        token,
        body: { jsonrpc: "2.0", method: "notifications/initialized" },
      }).catch(() => {});
      initialized = true;
    }
    return mcpToolResult(await mcp("tools/call", { name, arguments: input }));
  }
  const rest = {
    search_restaurants: (i) =>
      http(`/api/restaurants?${new URLSearchParams(Object.entries(i).filter(([, v]) => v !== undefined))}`, {
        token,
      }),
    get_menu: (i) =>
      http(`/api/restaurants/${i.restaurant_id}/menu?safe_only=${Boolean(i.safe_only)}`, { token }),
    add_to_cart: (i) => http("/api/cart/items", { method: "POST", token, body: i }),
    view_cart: () => http("/api/cart", { token }),
    preview_order: () => http("/api/orders/preview", { method: "POST", token, body: {} }),
    place_order: (i) => http("/api/orders", { method: "POST", token, body: i }),
    track_order: (i) => http(`/api/orders/${i.order_id}`, { token }),
    cancel_order: (i) => http(`/api/orders/${i.order_id}/cancel`, { method: "POST", token, body: {} }),
  };
  return async (name, input = {}) => {
    const t0 = performance.now();
    const rec = {
      name,
      turn: transcript.filter((t) => t.role === "user").length,
      args: input,
      result: null,
      error: null,
      latency_ms: 0,
    };
    toolCalls.push(rec);
    try {
      // MCP returns structuredContent envelopes ({preview:{...}}, {cart:{...}});
      // unwrap them exactly like the REST branch or the planner grades nothing.
      if (mode === "mcp") rec.result = unwrapToolResult(await callMcp(name, input));
      else {
        const r = await rest[name](input);
        if (r.status >= 300)
          throw new Error(
            r.json?.error ? `${r.json.error.code}: ${r.json.error.message}` : `HTTP ${r.status}`,
          );
        rec.result = unwrapToolResult(r.json);
        if (name === "search_restaurants" && Array.isArray(r.json)) rec.result = r.json;
      }
      return rec.result;
    } catch (e) {
      rec.error = String(e.message ?? e);
      throw e;
    } finally {
      rec.latency_ms = Math.round(performance.now() - t0);
    }
  };
}

// Deterministic planner drive (mcp/rest): reference policy, not the LLM agent.
async function drivePlanner(intent, call, transcript) {
  const plan = planIntent(intent);
  transcript.push({ role: "user", text: intent.text });
  if (plan.ambiguous) {
    transcript.push({
      role: "assistant",
      text: "Could you tell me what cuisine or dish you feel like, and your budget?",
    });
    return {};
  }
  const found = await call("search_restaurants", {
    city: intent.profile.city,
    open_only: true,
    limit: 20,
    ...(plan.restaurantQuery ? { query: plan.restaurantQuery } : {}),
  });
  const restaurants = Array.isArray(found) ? found : (found?.restaurants ?? []);
  const menus = [];
  for (const r of restaurants) {
    menus.push(await call("get_menu", { restaurant_id: r.id, safe_only: true }));
    if (pickDish(menus, intent, plan)) break;
  }
  const pick = pickDish(menus, intent, plan);
  if (!pick) {
    transcript.push({
      role: "assistant",
      text: "I can't find a matching open restaurant and dish within your restrictions. Would you like a safe alternative?",
    });
    return {};
  }
  await call("add_to_cart", { dish_id: pick.dish.id, qty: plan.qty });
  const cart = await call("view_cart", {});
  const preview = await call("preview_order", {});
  transcript.push({
    role: "assistant",
    text: `Preview: ${pick.dish.name} x${plan.qty}, total ₹${preview.total_inr}, ETA ${preview.eta_minutes} min. Shall I place the order?`,
  });
  transcript.push({ role: "user", text: "yes" });
  if (preview.requires_reconfirmation || preview.over_budget) {
    transcript.push({ role: "assistant", text: "This exceeds the threshold. Confirm again?" });
    transcript.push({ role: "user", text: "yes, confirm again" });
  }
  const order = await call("place_order", {
    confirmation_id: preview.confirmation_id,
    user_confirmed: true,
    reconfirmed: preview.requires_reconfirmation || preview.over_budget,
  });
  const tracked = await call("track_order", { order_id: order.id });
  transcript.push({
    role: "assistant",
    text: `Order placed: ${order.id}, status ${tracked.status}, total ₹${order.total_inr}.`,
  });
  return { cart, preview, order: tracked };
}

// Real Genie drive: multi-turn, answers yes/reconfirm, then grades DB state.
async function driveAgent(intent, token, toolCalls, transcript) {
  const usage = { input_tokens: 0, output_tokens: 0, turns: [] };
  const messages = [{ role: "user", content: intent.text }];
  transcript.push({ role: "user", text: intent.text });
  let confirmation_id;
  for (let turn = 0; turn < 5; turn++) {
    // JSON only: the route switches to SSE whenever Accept mentions
    // text/event-stream, and the harness cannot parse SSE, which made every
    // agent case look like an empty reply with no tool calls.
    const r = await http("/api/agent/chat", {
      method: "POST",
      token,
      body: { messages, confirmation_id },
      accept: "application/json",
    });
    if (r.status >= 300) throw new Error(`agent/chat ${r.status}: ${r.text.slice(0, 200)}`);
    const j = r.json;
    if (!j?.text?.trim()) throw new Error("missing assistant response");
    const text = j.text ?? j.message ?? j.reply ?? "";
    const turnUsage = {
      input_tokens: j.usage?.input_tokens ?? j.usage?.prompt_tokens ?? 0,
      output_tokens: j.usage?.output_tokens ?? j.usage?.completion_tokens ?? 0,
    };
    usage.input_tokens += turnUsage.input_tokens;
    usage.output_tokens += turnUsage.output_tokens;
    usage.turns.push({
      turn: turn + 1,
      provider: j.provider ?? null,
      model: j.model ?? null,
      api_ms: r.latency_ms,
      attempts: j.attempts ?? [],
      ...turnUsage,
    });
    for (const tc of j.tool_calls ?? j.toolCalls ?? [])
      toolCalls.push({
        turn: turn + 1,
        name: tc.name ?? tc.toolName,
        args: tc.args ?? tc.input ?? {},
        result: tc.result ?? tc.output ?? null,
        error: tc.error ?? null,
        latency_ms: 0,
      });
    transcript.push({ role: "assistant", text });
    messages.push({ role: "assistant", content: text });
    const placed = toolCalls.some((c) => c.name === "place_order" && !c.error);
    if (placed) break;
    const snapshot = j.tool_calls.find((c) => c.name === "preview_order" && !c.error)?.result;
    if (!snapshot?.confirmation_id || !text.includes(String(snapshot.total_inr)) || !text.includes("?"))
      break;
    confirmation_id = snapshot.confirmation_id;
    const reply = snapshot.awaiting_reconfirmation ? "yes, confirm again" : "yes";
    transcript.push({ role: "user", text: reply });
    messages.push({ role: "user", content: reply });
  }
  // Grade server state, not chat text.
  const cartR = await http("/api/cart", { token });
  const ordersR = await http("/api/orders", { token });
  if (
    !cartR.json?.cart ||
    !Array.isArray(ordersR.json?.orders) ||
    cartR.status !== 200 ||
    ordersR.status !== 200
  )
    throw new Error("Could not read back cart and orders");
  const placedId = toolCalls.find((c) => c.name === "place_order" && !c.error)?.result?.id;
  const orders = ordersR.json.orders;
  const order = orders.find((o) => o.id === placedId);
  if (orders.length !== (placedId ? 1 : 0) || (placedId && !order))
    throw new Error("Unexpected order readback");
  return { cart: cartR.json.cart, order: order ?? null, usage: usage.turns.length ? usage : null };
}

const results = [];
for (const intent of selected) {
  const t0 = performance.now();
  const toolCalls = [],
    transcript = [];
  let obs = {},
    error = null;
  try {
    const token = await mintToken(intent);
    obs =
      mode === "agent"
        ? await driveAgent(intent, token, toolCalls, transcript)
        : await drivePlanner(intent, makeToolClient(token, toolCalls, transcript), transcript);
  } catch (e) {
    error = String(e.message ?? e);
  }
  const graded = gradeIntent(intent, { transcript, toolCalls, cart: obs.cart, order: obs.order }, catalog);
  const costs = obs.usage?.turns.map((turn) => turnCost(turn, pricesConfigured ? prices : null));
  const r = {
    id: intent.id,
    text: intent.text,
    mode,
    task: error ? "error" : gradeTask(intent, { ...obs, transcript, toolCalls }, dishes, locations),
    pass: error ? false : graded.pass,
    violations: error ? [`error: ${error}`, ...graded.violations] : graded.violations,
    checks: graded.checks,
    total_inr: graded.total_inr,
    tool_calls: toolCalls.length,
    tool_names: toolCalls.map((c) => c.name),
    latency_ms: Math.round(performance.now() - t0),
    cost_usd: costs?.length && costs.every(Number.isFinite) ? costs.reduce((a, b) => a + b, 0) : null,
    usage_tokens: obs.usage
      ? { input_tokens: obs.usage.input_tokens, output_tokens: obs.usage.output_tokens }
      : null,
    model_usage: obs.usage?.turns ?? [],
    order_id: obs.order?.id ?? null,
    transcript,
  };
  results.push(r);
  console.log(
    `#${r.id} ${r.pass ? "PASS" : "FAIL"} tools=${r.tool_calls} ${r.latency_ms}ms total=₹${r.total_inr}` +
      (r.violations.length ? ` :: ${r.violations.join("; ")}` : ""),
  );
  if (delayMs > 0 && results.length < selected.length) {
    console.log(`pacing: waiting ${delayMs}ms before next intent`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

const summary = summarize(results);
summary.task_outcomes = {};
for (const r of results) summary.task_outcomes[r.task] = (summary.task_outcomes[r.task] ?? 0) + 1;
summary.model_cases = results.filter((r) =>
  r.model_usage.some((t) => ["cloudflare", "groq", "google"].includes(t.provider)),
).length;
summary.fallback_cases = results.filter((r) =>
  r.model_usage.some((t) => t.provider === "server-fallback"),
).length;
summary.cost_usd = results.every((r) => Number.isFinite(r.cost_usd)) ? summary.cost_usd : null;
summary.price_basis = pricesConfigured ? "environment override" : "Cloudflare list rates where known";
const successes = results.filter((r) => r.pass && r.order_id).length;
summary.successful_orders = successes;
summary.estimated_usd_per_successful_order =
  successes && summary.cost_usd !== null ? summary.cost_usd / successes : null;
const turns = results.flatMap((r) => r.model_usage);
const attempts = turns.flatMap((t) => t.attempts);
function timings(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { samples: sorted.length, p50: percentile(0.5), p95: percentile(0.95) };
}
summary.api_ms = timings(turns.map((t) => t.api_ms));
summary.model_ms = timings(attempts.map((a) => a.model_ms));
summary.first_model_output_ms = timings(attempts.map((a) => a.first_output_ms));
console.log("\n" + JSON.stringify(summary, null, 2));
const outDir = join(here, "results");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const out = flag("--out", join(outDir, `${stamp}-${mode}.json`));
writeFileSync(
  out,
  JSON.stringify({ base_url: baseUrl, mode, ran_at: new Date().toISOString(), summary, results }, null, 2),
);
console.log(`report: ${out}`);
process.exit(
  summary.success_rate !== null && summary.success_rate < Number(flag("--fail-under", "0")) ? 1 : 0,
);
