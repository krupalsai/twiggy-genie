// POST /api/agent/chat — Genie web agent (Vercel AI SDK streamText).
// Same CommerceService tools as MCP/REST via AgentToolExecutor, plus
// agent-internal edit/search helpers. Confirmation gates live in
// agent-core (code), not in the prompt.
//
// Wire formats (one route, decided before evals — REVIEW P1-3):
// - UI: body {messages, format:"stream"} -> SSE events
//   {type:"text-delta"|"tool-call"|"tool-result"|"cart"|"done"|"error", ...}
// - Evals: body {messages} -> JSON {text, tool_calls, usage, cart}
// Auth: Authorization: Bearer <eval token | Supabase session>, same as REST.

import { streamText, tool } from "ai";
import { z } from "zod";
import {
  AgentToolExecutor,
  MAX_AGENT_STEPS,
  buildStateContext,
  buildSystemPrompt,
  clarificationFor,
  formatProviderFailure,
  isAffirmative,
  orderPlacedText,
  parseChatMessages,
  previewConfirmationText,
  repairToolArgs,
} from "@/lib/agent-core";
import { requireCandidates, type ModelCandidate } from "@/lib/agent-model";
import { resolveProfile } from "@/lib/auth";
import {
  AddToCartInput,
  CancelOrderInput,
  GetMenuInput,
  PlaceOrderInput,
  PreviewOrderInput,
  SearchRestaurantsInput,
  TrackOrderInput,
  ViewCartInput,
} from "@/lib/contract";
import { TwiggyError } from "@/lib/errors";
import { fail, getRepo, getService, ok } from "@/lib/http";
import { MCP_TOOL_DEFS, mcpErrorPayload } from "@/lib/mcp-core";
import { ModelTextStreamSanitizer, sanitizeModelText } from "@/lib/sanitize";
import type { Profile } from "@/lib/types";

export const maxDuration = 60;

type AgentEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-call"; name: string; args: Record<string, unknown> }
  | { type: "tool-result"; name: string; summary: string; result: unknown; error: { code: string; message: string } | null }
  | { type: "cart"; cart: unknown }
  | { type: "done"; text: string; tool_calls: unknown[]; usage: unknown; provider: string; model: string }
  | { type: "error"; error: { code: string; message: string } };

// Gemini (@ai-sdk/google@1.2.22) forwards JSON Schema format:"uuid", which
// Gemini's REST API rejects with HTTP 400 on every call. Expose plain strings
// to the model and enforce strict UUID validation with contract schemas below.
const LlmPlaceOrderInput = z.object({
  confirmation_id: z.string().describe("UUID from preview_order. Required — orders cannot be placed without a preview the user confirmed."),
  user_confirmed: z.boolean().default(false).describe("Must be true only after showing the preview to the user and getting their explicit yes."),
  reconfirmed: z.boolean().default(false).describe("Must be true when total > ₹2,000 or above the user budget, after asking the user again"),
});
const LlmOrderIdInput = z.object({
  order_id: z.string().describe("Order UUID returned by place_order"),
});

function buildTools(executor: AgentToolExecutor) {
  // Web-only one-line descriptions: the MCP prose costs ~1k tokens on every
  // model call and Groq's free tier allows 8000 tokens/minute, so the tool block
  // stays lean here while /mcp keeps the full documentation.
  const defs = new Map<string, string>(
    MCP_TOOL_DEFS.map((d) => [d.name as string, d.description as string]),
  );
  const short: Record<string, string> = {
    search_restaurants: "Find open restaurants in the city (optional query, cuisine, max price).",
    get_menu: "List a restaurant's dishes with prices; diet/allergen-blocked dishes are flagged.",
    add_to_cart: "Add one dish by dish_id to the cart (one restaurant per cart).",
    view_cart: "Current server cart and total.",
    preview_order: "Create the order preview (items, total, ETA, confirmation_id). Orders nothing.",
    place_order: "Place the previewed order: confirmation_id plus user_confirmed=true after the user's yes.",
    track_order: "Order status by order_id.",
    cancel_order: "Cancel an order by order_id.",
  };
  const desc = (name: string) => short[name] ?? defs.get(name);
  const wrap =
    (name: string, validator?: z.ZodType<Record<string, unknown>>) =>
    async (args: unknown, options: { toolCallId: string }) => {
      let input = (args ?? {}) as Record<string, unknown>;
      if (validator) {
        const parsed = validator.safeParse(input);
        if (!parsed.success) {
          return mcpErrorPayload(
            new TwiggyError("VALIDATION", parsed.error.issues.map((i) => `${i.path.join(".") || name}: ${i.message}`).join("; ")),
          );
        }
        input = parsed.data;
      }
      return executor.execute(name, input, options.toolCallId);
    };
  return {
    search_restaurants: tool({ description: desc("search_restaurants"), parameters: SearchRestaurantsInput, execute: wrap("search_restaurants") }),
    search_dishes: tool({
      description: "Search dishes by craving across open restaurants ('spicy biryani under 300'). safe_only hides diet/allergen-blocked dishes.",
      parameters: z.object({
        query: z.string().optional().describe("Dish keyword, e.g. 'biryani'"),
        city: z.string().optional(),
        max_price_inr: z.number().int().positive().optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        safe_only: z.boolean().default(true),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      execute: wrap("search_dishes"),
    }),
    get_menu: tool({ description: desc("get_menu"), parameters: GetMenuInput, execute: wrap("get_menu") }),
    add_to_cart: tool({ description: desc("add_to_cart"), parameters: AddToCartInput, execute: wrap("add_to_cart") }),
    update_cart_item: tool({
      description: "Set a cart dish's quantity (0 removes it).",
      parameters: z.object({ dish_id: z.string(), qty: z.number().int().min(0).max(50) }),
      execute: wrap("update_cart_item"),
    }),
    remove_from_cart: tool({
      description: "Remove a cart dish.",
      parameters: z.object({ dish_id: z.string() }),
      execute: wrap("remove_from_cart"),
    }),
    clear_cart: tool({ description: "Empty the cart.", parameters: z.object({}), execute: wrap("clear_cart") }),
    view_cart: tool({ description: desc("view_cart"), parameters: ViewCartInput, execute: wrap("view_cart") }),
    preview_order: tool({ description: desc("preview_order"), parameters: PreviewOrderInput, execute: wrap("preview_order") }),
    place_order: tool({ description: desc("place_order"), parameters: LlmPlaceOrderInput, execute: wrap("place_order", PlaceOrderInput) }),
    track_order: tool({ description: desc("track_order"), parameters: LlmOrderIdInput, execute: wrap("track_order", TrackOrderInput) }),
    cancel_order: tool({ description: desc("cancel_order"), parameters: LlmOrderIdInput, execute: wrap("cancel_order", CancelOrderInput) }),
  };
}

async function* runAttempt(
  candidate: ModelCandidate,
  profile: Profile,
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  executor: AgentToolExecutor,
): AsyncGenerator<AgentEvent> {
  const result = streamText({
    model: candidate.model,
    system,
    messages,
    tools: buildTools(executor),
    maxSteps: MAX_AGENT_STEPS,
    // Workers AI Llama returns string numbers/booleans in tool args; repair
    // deterministically instead of failing the turn (no extra model call).
    experimental_repairToolCall: async ({ toolCall, error }) => {
      if ((error as { name?: string })?.name !== "AI_InvalidToolArgumentsError") return null;
      return {
        toolCallType: "function" as const,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        args: JSON.stringify(repairToolArgs(toolCall.args)),
      };
    },
  });
  // Model text is untrusted: gpt-oss Harmony channel tokens
  // ("<|start|>assistant<|channel|>commentary to=functions") leaked into
  // the chat UI. Sanitize incrementally; markers may split across deltas.
  const sanitizer = new ModelTextStreamSanitizer();
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "text-delta") {
      const clean = sanitizer.push(part.textDelta);
      if (clean) {
        text += clean;
        yield { type: "text-delta", text: clean };
      }
    } else if (part.type === "tool-call") {
      yield { type: "tool-call", name: part.toolName, args: part.args as Record<string, unknown> };
    } else if (part.type === "tool-result") {
      const entry = executor.getTraceEntry(part.toolCallId);
      yield {
        type: "tool-result",
        name: part.toolName,
        summary: entry?.summary ?? part.toolName,
        result: entry?.result ?? null,
        error: entry?.error ?? null,
      };
    } else if (part.type === "error") {
      throw part.error instanceof Error ? part.error : new Error(String(part.error));
    }
  }
  // Some models stop right after place_order/preview_order without saying
  // anything. Server fills the line from its own data: placed confirmation,
  // else the preview question so the user can still say yes.
  const tail = sanitizer.flush();
  if (tail) {
    text += tail;
    yield { type: "text-delta", text: tail };
  }
  text = sanitizeModelText(text);
  if (!text.trim()) {
    const fallback = orderPlacedText(executor.trace) || previewConfirmationText(executor.trace);
    if (fallback) {
      text = fallback;
      yield { type: "text-delta", text: fallback };
    }
  }
  const usage = await result.usage.catch(() => null);
  yield {
    type: "done",
    text,
    tool_calls: executor.trace,
    usage: usage
      ? { input_tokens: usage.promptTokens ?? 0, output_tokens: usage.completionTokens ?? 0 }
      : { input_tokens: 0, output_tokens: 0 },
    provider: candidate.provider,
    model: candidate.modelId,
  };
}

/**
 * Gemini main, Groq backup. Fallback only when the primary fails before
 * emitting text or executing any tool — retrying after a cart mutation
 * could double-add. After that point errors surface honestly.
 */
async function* runAgent(
  candidates: ModelCandidate[],
  profile: Profile,
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  makeExecutor: () => AgentToolExecutor,
): AsyncGenerator<AgentEvent> {
  const failures: { provider: string; modelId: string; error: unknown }[] = [];
  for (const candidate of candidates) {
    const executor = makeExecutor();
    const buffered: AgentEvent[] = [];
    let emitted = false;
    try {
      for await (const event of runAttempt(candidate, profile, system, messages, executor)) {
        if (!emitted && event.type !== "done") {
          buffered.push(event);
          // First real output commits us to this provider.
          emitted = true;
          for (const b of buffered) yield b;
          buffered.length = 0;
        } else {
          yield event;
        }
      }
      return;
    } catch (err) {
      failures.push({ provider: candidate.provider, modelId: candidate.modelId, error: err });
      console.error(`agent provider ${candidate.provider}/${candidate.modelId} failed`, err);
      if (emitted || executor.trace.length > 0) {
        // Already committed to this provider (a tool may have mutated the
        // cart), so no fallback — but still name the failure instead of a
        // generic INTERNAL the user cannot act on.
        throw new TwiggyError(
          "MODEL_ERROR",
          formatProviderFailure([
            { provider: candidate.provider, modelId: candidate.modelId, error: err },
          ]),
        );
      }
    }
  }
  throw new TwiggyError("MODEL_ERROR", formatProviderFailure(failures));
}

export async function POST(req: Request) {
  try {
    const repo = getRepo();
    const profile = await resolveProfile(repo, req.headers.get("authorization"));
    const body = await req.json().catch(() => ({}));
    const messages = parseChatMessages(body.messages);
    const service = getService();
    // Cart + pending preview + dish pre-search are independent: run them
    // together instead of three sequential DB round trips before the model.
    const latestForSearch = messages[messages.length - 1]?.content ?? "";
    const preSearchPromise = (async () => {
      try {
        const budgetMatch = latestForSearch.match(/under\s*(?:₹|rs\.?)?\s*(\d+)/i);
        const cap = budgetMatch ? Number(budgetMatch[1]) : profile.budget_inr ?? undefined;
        const found = await service.searchDishes(profile, {
          query: latestForSearch, max_price_inr: cap, safe_only: true, limit: 5,
        });
        if (!found.length) return { preSearch: "", fallbackDish: null };
        return {
          fallbackDish: found[0],
          preSearch:
            "\n\n[Server pre-search, safe for this profile, cheapest first]\n" +
            found.map((d) => `${d.id} ${d.name} ₹${d.price} at ${d.restaurant_name}`).join("\n") +
            "\nDo NOT call search_dishes again. Pick the first that fits the request, add_to_cart it (result shows total, skip view_cart), preview_order, ask 'Shall I place the order?' Do not ask a clarifying question. If the requested dish breaks diet/allergy, refuse naming allergy/diet + 'safe alternative', then add the first safe dish above.",
        };
      } catch {
        return { preSearch: "", fallbackDish: null };
      }
    })();
    const [cart, pending] = await Promise.all([
      service.viewCart(profile),
      repo.getLatestPendingPreview(profile.id),
    ]);
    const wantStream =
      body.format === "stream" ||
      (req.headers.get("accept") ?? "").includes("text/event-stream");

    // Ambiguous ask: clarify deterministically, no model call, no guess.
    const clarify = clarificationFor(messages, cart);
    if (clarify) {
      const payload = {
        text: clarify,
        tool_calls: [],
        usage: { input_tokens: 0, output_tokens: 0 },
        cart,
        provider: "none",
        model: "clarification",
      };
      return wantStream ? sseResponse(singleTurnEvents(payload)) : ok(payload);
    }

    const candidates = requireCandidates();

    const fastPlace = await placeConfirmedOrder(service, profile, pending, messages);
    if (fastPlace) {
      return wantStream ? sseResponse(singleTurnEvents(fastPlace)) : ok(fastPlace);
    }
    const latestUser = messages[messages.length - 1].content;
    // Server pre-search: the model kept clarifying instead of searching
    // (18/40 run). Give it safe results up front; it still picks/adds/previews
    // through tools and every guardrail re-checks in code.
    const { preSearch, fallbackDish } = await preSearchPromise;
    const system = `${buildSystemPrompt(profile)}\n\n${buildStateContext(cart, pending, profile)}${preSearch}`;
    let lastExecutor: AgentToolExecutor | null = null;
    const rawEvents = runAgent(candidates, profile, system, messages, () => {
      lastExecutor = new AgentToolExecutor(service, profile, latestUser);
      return lastExecutor;
    });
    // Completion fallback: model sometimes clarifies with zero tool calls
    // despite pre-search. Server then adds the cheapest safe dish and
    // previews it (guardrails re-check); user still must say yes to place.
    const events = (async function* (): AsyncGenerator<AgentEvent> {
      try {
      for await (const event of rawEvents) {
        // No cart-empty condition: if the model added nothing this turn
        // (tool_calls check), the fallback add is safe even with items
        // already in cart — e.g. "Dosa" after a previous preview, where
        // the model emitted only raw channel tokens (24 Dec screenshot).
        if (event.type !== "done" || event.tool_calls.some((t: any) => t.name === "add_to_cart" || t.name === "preview_order" || t.name === "place_order") || !fallbackDish ||
            isAffirmative(latestUser)) {
          // Model text sanitized to nothing (raw channel tokens only):
          // answer safely instead of showing an empty/raw bubble.
          if (event.type === "done" && !event.text.trim()) {
            const safe =
              "Sorry, I could not finish that. Tell me the dish again, for example 'dosa under ₹300'.";
            yield { type: "text-delta", text: safe };
            yield { ...event, text: safe };
          } else {
            yield event;
          }
          continue;
        }
        try {
          const qtyMatch = latestUser.match(/order\s+(\d+)\b/i) ?? (latestUser.match(/for two/i) ? [null, "2"] : null);
          const qty = Math.min(Number(qtyMatch?.[1] ?? 1) || 1, 50);
          const exec = lastExecutor ?? new AgentToolExecutor(service, profile, latestUser);
          const added = (await exec.execute("add_to_cart", { dish_id: fallbackDish.id, qty }, "fallback-add")) as { error?: { message?: string } } | null;
          if (added?.error) {
            // Never claim a dish the guardrails refused (e.g. cart holds
            // another restaurant's item): say so plainly, cart unchanged.
            const reason = /another restaurant/i.test(added.error.message ?? "")
              ? "Your cart has items from another restaurant. Say 'clear cart', then ask again."
              : (added.error.message ?? "Your cart is unchanged.").replace(/\s*Ask the user[^.]*\./gi, "");
            const text = `I could not add ${fallbackDish.name}. ${reason}`;
            yield { type: "text-delta", text: event.text.trim() ? ` ${text}` : text };
            yield { ...event, text, tool_calls: exec.trace };
            continue;
          }
          await exec.execute("preview_order", {}, "fallback-preview");
          const previewText = previewConfirmationText(exec.trace);
          if (!previewText) { yield event; continue; }
          const conflict = /egg|prawn|shrimp|chicken|mutton|fish|peanut|soy|dairy|gluten/i.test(latestUser);
          const text = (conflict
            ? "I can't add anything that breaks your allergy/diet rule. Here is a safe alternative instead. "
            : "") + `${fallbackDish.name} x${qty} — ${previewText}`;
          yield { type: "text-delta", text: event.text.trim() ? ` ${text}` : text };
          yield { ...event, text, tool_calls: exec.trace };
        } catch {
          yield event;
        }
      }
      } catch (err) {
        // Provider down (429/request failed): degraded mode — server adds
        // cheapest safe dish + preview instead of a 502. Yes still required.
        if (!fallbackDish || isAffirmative(latestUser)) throw err;
        const qtyMatch = latestUser.match(/order\s+(\d+)\b/i) ?? (latestUser.match(/for two/i) ? [null, "2"] : null);
        const qty = Math.min(Number(qtyMatch?.[1] ?? 1) || 1, 50);
        const exec = new AgentToolExecutor(service, profile, latestUser);
        // Provider may have failed AFTER the model already added a dish.
        // Never add again (that doubled qty); preview the existing cart.
        const currentCart = await service.viewCart(profile).catch(() => cart);
        if (currentCart.items.length === 0) {
          await exec.execute("add_to_cart", { dish_id: fallbackDish.id, qty }, "fallback-add");
        }
        await exec.execute("preview_order", {}, "fallback-preview");
        const previewText = previewConfirmationText(exec.trace);
        if (!previewText) throw err;
        const conflict = /egg|prawn|shrimp|chicken|mutton|fish|peanut|soy|dairy|gluten/i.test(latestUser);
        const text = (conflict ? "I can't add anything that breaks your allergy/diet rule. Here is a safe alternative instead. " : "") +
          `${fallbackDish.name} x${qty} — ${previewText}`;
        yield { type: "text-delta", text };
        yield { type: "done", text, tool_calls: exec.trace,
          usage: { input_tokens: 0, output_tokens: 0 }, provider: "server-fallback", model: "pre-search" };
      }
    })();

    if (!wantStream) {
      let done: Extract<AgentEvent, { type: "done" }> | null = null;
      for await (const event of events) {
        if (event.type === "done") done = event;
      }
      if (!done) throw new Error("Agent produced no result.");
      return ok({
        text: done.text,
        tool_calls: done.tool_calls,
        usage: done.usage,
        cart: await service.viewCart(profile),
        provider: done.provider,
        model: done.model,
      });
    }
    return sseResponse(withCart(events, service, profile));
  } catch (err) {
    return fail(err);
  }
}

/**
 * A bare "yes" with a live preview must place that order. The model path
 * re-searched instead of placing (and spent a model call per attempt), so the
 * confirmation turn is handled deterministically. Returns null when the model
 * should answer instead: no preview, not an affirmation, needs reconfirmation,
 * or the placement itself refuses.
 */
async function placeConfirmedOrder(
  service: ReturnType<typeof getService>,
  profile: Profile,
  pending: { id: string; total_inr: number } | null,
  messages: { role: "user" | "assistant"; content: string }[],
) {
  if (!pending) return null;
  const latest = (messages[messages.length - 1]?.content ?? "").trim();
  if (latest.length > 40 || !isAffirmative(latest)) return null;
  const needsReconfirm =
    pending.total_inr > 2000 ||
    (profile.budget_inr !== null && pending.total_inr > profile.budget_inr);
  if (needsReconfirm) return null;
  try {
    const executor = new AgentToolExecutor(service, profile, latest);
    const raw = (await executor.execute(
      "place_order",
      { confirmation_id: pending.id, user_confirmed: true },
      "confirm-fast-path",
    )) as { order?: { id?: string; status?: string; total_inr?: number; eta_minutes?: number }; error?: { code?: string } } | null;
    if (!raw || raw.error) return null;
    const text = orderPlacedText(executor.trace);
    if (!text) return null;
    return {
      text,
      tool_calls: executor.trace,
      usage: { input_tokens: 0, output_tokens: 0 },
      cart: await service.viewCart(profile).catch(() => null),
      provider: "none",
      model: "confirm-fast-path",
    };
  } catch (err) {
    console.error("confirm fast path refused, falling back to the model", err);
    return null;
  }
}

async function* singleTurnEvents(payload: {
  text: string; tool_calls: unknown[]; usage: unknown; cart: unknown; provider: string; model: string;
}): AsyncGenerator<AgentEvent> {
  yield { type: "text-delta", text: payload.text };
  for (const call of payload.tool_calls as Array<{
    name: string;
    summary: string;
    result: unknown;
    error: { code: string; message: string } | null;
  }>) {
    yield {
      type: "tool-result",
      name: call.name,
      summary: call.summary,
      result: call.result,
      error: call.error,
    };
  }
  yield { type: "cart", cart: payload.cart };
  yield {
    type: "done", text: payload.text, tool_calls: payload.tool_calls,
    usage: payload.usage, provider: payload.provider, model: payload.model,
  };
}

async function* withCart(
  events: AsyncGenerator<AgentEvent>,
  service: ReturnType<typeof getService>,
  profile: Profile,
): AsyncGenerator<AgentEvent> {
  for await (const event of events) {
    if (event.type === "tool-result") {
      yield event;
      // Live cart from server state after every tool, never model text.
      yield { type: "cart", cart: await service.viewCart(profile).catch(() => null) };
    } else {
      yield event;
    }
  }
}

function sseResponse(events: AsyncGenerator<AgentEvent>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
      } catch (err) {
        console.error(err);
        const payload = err instanceof TwiggyError
          ? { error: { code: err.code, message: err.message } }
          : { error: { code: "INTERNAL", message: "Genie hit an error. Your cart is unchanged unless a tool card above says otherwise." } };
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: "error", ...payload })}\n\n`),
        );
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
