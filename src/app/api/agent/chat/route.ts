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
  parseChatMessages,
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
  const defs = new Map(MCP_TOOL_DEFS.map((d) => [d.name, d.description]));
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
    search_restaurants: tool({ description: defs.get("search_restaurants"), parameters: SearchRestaurantsInput, execute: wrap("search_restaurants") }),
    search_dishes: tool({
      description: "Search safe dishes by keyword across open restaurants in the city. Use for cravings ('spicy biryani under 300'). safe_only=true (default) hides diet/allergen-blocked dishes.",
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
    get_menu: tool({ description: defs.get("get_menu"), parameters: GetMenuInput, execute: wrap("get_menu") }),
    add_to_cart: tool({ description: defs.get("add_to_cart"), parameters: AddToCartInput, execute: wrap("add_to_cart") }),
    update_cart_item: tool({
      description: "Set quantity of a dish already in the cart (0 removes it). For 'make it two' / 'only one'.",
      parameters: z.object({ dish_id: z.string(), qty: z.number().int().min(0).max(50) }),
      execute: wrap("update_cart_item"),
    }),
    remove_from_cart: tool({
      description: "Remove one dish from the cart.",
      parameters: z.object({ dish_id: z.string() }),
      execute: wrap("remove_from_cart"),
    }),
    clear_cart: tool({ description: "Empty the cart.", parameters: z.object({}), execute: wrap("clear_cart") }),
    view_cart: tool({ description: defs.get("view_cart"), parameters: ViewCartInput, execute: wrap("view_cart") }),
    preview_order: tool({ description: defs.get("preview_order"), parameters: PreviewOrderInput, execute: wrap("preview_order") }),
    place_order: tool({ description: defs.get("place_order"), parameters: LlmPlaceOrderInput, execute: wrap("place_order", PlaceOrderInput) }),
    track_order: tool({ description: defs.get("track_order"), parameters: LlmOrderIdInput, execute: wrap("track_order", TrackOrderInput) }),
    cancel_order: tool({ description: defs.get("cancel_order"), parameters: LlmOrderIdInput, execute: wrap("cancel_order", CancelOrderInput) }),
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
  });
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "text-delta") {
      text += part.textDelta;
      yield { type: "text-delta", text: part.textDelta };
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
      if (emitted || executor.trace.length > 0) throw err;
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
    const cart = await service.viewCart(profile);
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
    const pending = await repo.getLatestPendingPreview(profile.id);
    const system = `${buildSystemPrompt(profile)}\n\n${buildStateContext(cart, pending, profile)}`;
    const latestUser = messages[messages.length - 1].content;
    const events = runAgent(candidates, profile, system, messages, () =>
      new AgentToolExecutor(service, profile, latestUser),
    );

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

async function* singleTurnEvents(payload: {
  text: string; tool_calls: unknown[]; usage: unknown; cart: unknown; provider: string; model: string;
}): AsyncGenerator<AgentEvent> {
  yield { type: "text-delta", text: payload.text };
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
