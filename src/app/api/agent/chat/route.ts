import { streamText, tool } from "ai";
import { z } from "zod";
import { buildSystemPrompt, parseChatMessages, formatProviderFailure } from "@/lib/agent-core";
import { modelCandidates } from "@/lib/agent-model";
import { modelOption, takeTurn, type ChooseDish, type InterpretDiscovery, type ModelAttempt } from "@/lib/agent-turn";
import { CLARIFICATION_TOPICS, UNDERSTANDING_PROMPT, validateUnderstanding } from "@/lib/agent-understanding";
import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";
import { hinglishHint } from "@/lib/bonus";

export const maxDuration = 60;

// The model can request a tool, but has no direct access to writes or checkout.
// A failure here is always read-only. Retries cannot duplicate a cart change.
const choose: ChooseDish = async (profile, message, dishes, qty) => {
  const candidates = modelCandidates();
  const attempts: ModelAttempt[] = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const deadline = Date.now() + 30000;
  for (const { model, modelId, provider } of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < 1000) break;
    const started = performance.now();
    const attempt: ModelAttempt = {
      provider,
      model: modelId,
      first_output_ms: null,
      model_ms: 0,
      input_tokens: null,
      output_tokens: null,
    };
    attempts.push(attempt);
    try {
      const result = streamText({
        toolCallStreaming: true,
        onError: () => {}, // errors handled below without logging the raw provider response
        model,
        system: buildSystemPrompt(profile),
        maxRetries: 0,
        maxTokens: 1024,
        abortSignal: AbortSignal.timeout(Math.min(12000, remaining)),
        prompt: JSON.stringify({
          message,
          qty,
          options: dishes.map(modelOption),
        }),
        tools: {
          add_to_cart: tool({
            description: "Propose one exact match from options by its dish ID.",
            parameters: z.object({ dish_id: z.string() }),
          }),
          clarify: tool({
            description: "Ambiguous, negative or informational message. Do not add anything.",
            parameters: z.object({}),
          }),
        },
        toolChoice: "required",
      });
      // Measure the first content-bearing model chunk, never the UI's working event.
      // Only timings leave the server. No raw model stream is exposed to the user.
      for await (const part of result.fullStream) {
        if (part.type === "error") throw part.error;
        if (
          attempt.first_output_ms === null &&
          (((part.type === "text-delta" || part.type === "reasoning") && part.textDelta) ||
            (part.type === "tool-call-delta" && part.argsTextDelta))
        ) {
          attempt.first_output_ms = Math.round(performance.now() - started);
        }
      }
      const tokens = await result.usage;
      attempt.input_tokens = Number.isFinite(tokens.promptTokens) ? tokens.promptTokens : null;
      attempt.output_tokens = Number.isFinite(tokens.completionTokens) ? tokens.completionTokens : null;
      usage.input_tokens += attempt.input_tokens ?? 0;
      usage.output_tokens += attempt.output_tokens ?? 0;
      const calls = await result.toolCalls;
      const call = calls.length === 1 ? calls[0] : undefined;
      if (!call && (await result.finishReason) === "length") continue;
      return {
        provider,
        model: modelId,
        id: call?.toolName === "add_to_cart" ? call.args.dish_id : undefined,
        usage,
        attempts,
      };
    } catch (error) {
      console.warn(formatProviderFailure([{ provider, modelId, error }]));
    } finally {
      attempt.model_ms = Math.round(performance.now() - started);
    }
  }
  return {
    provider: "server-fallback",
    model: candidates.length ? "provider-error" : "unconfigured",
    usage,
    attempts,
  };
};

// Interpret conversational food discovery before applying server catalogue
// filters. None of these model tools is an actual commerce tool: the output
// is an untrusted proposal validated in the shared turn handler.
const interpret: InterpretDiscovery = async (input) => {
  const candidates = modelCandidates();
  const attempts: ModelAttempt[] = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const deadline = Date.now() + 15000;
  for (const { model, modelId, provider } of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < 1000) break;
    const started = performance.now();
    const attempt: ModelAttempt = { provider, model: modelId, first_output_ms: null, model_ms: 0, input_tokens: null, output_tokens: null };
    attempts.push(attempt);
    try {
      const result = streamText({
        model, system: UNDERSTANDING_PROMPT, prompt: JSON.stringify(input),
        maxRetries: 0, maxTokens: 768, toolCallStreaming: true,
        abortSignal: AbortSignal.timeout(Math.min(6000, remaining)),
        onError: () => {},
        tools: {
          exact_request: tool({ description: "The original message has an exact searchable food request; keep it unchanged.", parameters: z.object({}) }),
          suggest_catalog: tool({ description: "Interpret the craving as one dish/cuisine search; show verified matches, never add.", parameters: z.object({ query: z.string().max(64) }) }),
          ask_clarification: tool({ description: "Ask for one missing or uncertain preference; do not search or change the cart.", parameters: z.object({ topic: z.enum(CLARIFICATION_TOPICS), question: z.string().max(160) }) }),
        },
        toolChoice: "required",
      });
      for await (const part of result.fullStream) {
        if (part.type === "error") throw part.error;
        if (attempt.first_output_ms === null && (((part.type === "text-delta" || part.type === "reasoning") && part.textDelta) ||
          (part.type === "tool-call-delta" && part.argsTextDelta))) attempt.first_output_ms = Math.round(performance.now() - started);
      }
      const tokens = await result.usage;
      attempt.input_tokens = Number.isFinite(tokens.promptTokens) ? tokens.promptTokens : null;
      attempt.output_tokens = Number.isFinite(tokens.completionTokens) ? tokens.completionTokens : null;
      usage.input_tokens += attempt.input_tokens ?? 0;
      usage.output_tokens += attempt.output_tokens ?? 0;
      const calls = await result.toolCalls;
      const call = calls.length === 1 ? calls[0] : undefined;
      const plan = call?.toolName === "exact_request" ? { action: "literal" }
        : call?.toolName === "suggest_catalog" ? { action: "search", query: call.args.query }
        : call?.toolName === "ask_clarification" ? { action: "clarify", topic: call.args.topic, question: call.args.question }
        : null;
      if (validateUnderstanding(plan)) return { plan, provider, model: modelId, usage, attempts };
    } catch (error) {
      console.warn(formatProviderFailure([{ provider, modelId, error }]));
    } finally {
      attempt.model_ms = Math.round(performance.now() - started);
    }
  }
  return { plan: null, provider: "server-fallback", model: candidates.length ? "provider-error" : "unconfigured", usage, attempts };
};

export async function POST(req: Request) {
  try {
    const repo = getRepo();
    const profile = await resolveProfile(repo, req.headers.get("authorization"));
    const body = await req.json();
    const messages = parseChatMessages(body?.messages);
    // Hinglish bonus: hint only on the latest message; consent phrases
    // pass through unchanged (see bonus.ts), so checkout gating is intact.
    const last = messages[messages.length - 1];
    messages[messages.length - 1] = { ...last, content: hinglishHint(last.content) };
    if (body.format !== "stream" && !req.headers.get("accept")?.includes("text/event-stream")) {
      return ok(await takeTurn(repo, getService(), profile, messages, body.confirmation_id, choose, undefined, interpret));
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: unknown) => {
          try { controller.enqueue(encoder.encode("data: " + JSON.stringify(event) + "\n\n")); } catch { /* client disconnected */ }
        };
        try {
          send({ type: "working" });
          const { cart, ...done } = await takeTurn(repo, getService(), profile, messages, body.confirmation_id, choose, call => {
            send({ type: "tool-call", name: call.name, args: call.args });
            send({ type: "tool-result", ...call });
          }, interpret);
          send({ type: "cart", cart });
          send({ type: "text-delta", text: done.text });
          send({ type: "done", ...done });
        } catch (error) {
          send({ type: "error", ...(await fail(error).json()) });
        } finally {
          try { controller.close(); } catch { /* client disconnected */ }
        }
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform" },
    });
  } catch (error) {
    return fail(error);
  }
}
