// Genie model providers: Cloudflare Workers AI main while Groq is capped,
// Groq fallback, Gemini opt-in (keys server-only). OpenRouter free is capped
// at 50 requests/day — experiments only, never the live agent. Model ids are
// env-overridable because free-tier model names change.

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { TwiggyError } from "./errors";

export interface ModelCandidate {
  provider: "google" | "groq" | "cloudflare";
  modelId: string;
  model: LanguageModel;
}

export function modelCandidates(env: NodeJS.ProcessEnv = process.env): ModelCandidate[] {
  const out: ModelCandidate[] = [];
  // Cloudflare Workers AI first: Groq's free daily cap (100 req/day) killed
  // live chat on 22 Dec, and retrying a capped Groq first only adds delay.
  // Use the OpenAI-compatible provider, not the Groq provider with a custom
  // baseURL: Groq's chunk/tool parsing is Groq-shaped and rejects Workers AI
  // stream chunks. NOTE: @ai-sdk/openai-compatible must stay ^0.2 with
  // ai ^4.3 — 1.x returns LanguageModelV2 and breaks the build.
  const cfToken = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
  const cfAccount = (env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  if (cfToken && cfAccount) {
    const cf = createOpenAICompatible({
      name: "cloudflare",
      baseURL: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`,
      apiKey: cfToken,
    });
    const modelId =
      // gpt-oss-120b default: Llama 3.3 on Workers AI returns string-typed
      // tool args and stream chunks the AI SDK rejects
      // (AI_InvalidToolArgumentsError / AI_TypeValidationError, 22 Dec live).
      (env.CLOUDFLARE_MODEL ?? "").trim() || "@cf/openai/gpt-oss-120b";
    out.push({ provider: "cloudflare", modelId, model: cf(modelId) });
    // Cheaper same-family fallback (catalog-verified 22 Dec: exists,
    // function_calling true, $0.20/$0.30 per M tokens vs 120b $0.35/$0.75):
    // a capacity/rate 429 on 120b retries on 20b at roughly half the
    // neurons, stretching the daily free 10,000. It cannot help once the
    // daily neurons are spent — both then 429 until 00:00 UTC reset or
    // Workers Paid. Skipped when env already selects it.
    if (modelId !== "@cf/openai/gpt-oss-20b") {
      out.push({
        provider: "cloudflare",
        modelId: "@cf/openai/gpt-oss-20b",
        model: cf("@cf/openai/gpt-oss-20b"),
      });
    }
  }
  const groqKey = (env.GROQ_API_KEY ?? "").trim();
  if (groqKey) {
    const groq = createGroq({ apiKey: groqKey });
    // 120b stays primary for quality (playground-verified 22 Dec, both
    // models answer on a tiny prompt); the app 429 is likely the Vercel
    // key/project or a per-minute token limit on the large tool prompt.
    const modelId = (env.GROQ_MODEL ?? "").trim() || "openai/gpt-oss-120b";
    out.push({ provider: "groq", modelId, model: groq(modelId) });
    // Cheaper same-family fallback, same pattern as Cloudflare above: a
    // capacity/rate 429 on the primary retries on 20b. Skipped when env
    // already selects it.
    if (modelId !== "openai/gpt-oss-20b") {
      out.push({
        provider: "groq",
        modelId: "openai/gpt-oss-20b",
        model: groq("openai/gpt-oss-20b"),
      });
    }
  }
  // Google is opt-in: the configured key returns HTTP 404 for the default
  // `gemini-2.5-flash` id, and a broken candidate only burns an attempt before
  // the fallback. Set GOOGLE_MODEL to an id this key resolves to enable it.
  const googleKey = (env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GEMINI_API_KEY ?? "").trim();
  const googleModel = (env.GOOGLE_MODEL ?? "").trim();
  // gemini-2.0-flash is retired (404 live 22 Dec): a stale GOOGLE_MODEL env
  // must not burn a fallback attempt. Remove/update GOOGLE_MODEL in Vercel
  // to an id the key resolves to re-enable Google; never guess an id here.
  if (googleKey && googleModel && googleModel !== "gemini-2.0-flash") {
    out.push({
      provider: "google",
      modelId: googleModel,
      model: createGoogleGenerativeAI({ apiKey: googleKey })(googleModel),
    });
  }
  return out;
}

export function requireCandidates(): ModelCandidate[] {
  const candidates = modelCandidates();
  if (!candidates.length) {
    throw new TwiggyError(
      "CONFIG",
      "Genie model is not configured. Set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, GROQ_API_KEY, or GOOGLE_GENERATIVE_AI_API_KEY + GOOGLE_MODEL in server env.",
    );
  }
  return candidates;
}
