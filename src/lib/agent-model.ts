// Genie model providers: Gemini main, Groq backup (keys server-only).
// OpenRouter free is capped at 50 requests/day — experiments only, never
// the live agent. Model ids are env-overridable because free-tier model
// names change; defaults below are the plan, verify on deploy day.

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { TwiggyError } from "./errors";

export interface ModelCandidate {
  provider: "google" | "groq";
  modelId: string;
  model: LanguageModel;
}

export function modelCandidates(env: NodeJS.ProcessEnv = process.env): ModelCandidate[] {
  const out: ModelCandidate[] = [];
  const groqKey = (env.GROQ_API_KEY ?? "").trim();
  if (groqKey) {
    const modelId = (env.GROQ_MODEL ?? "").trim() || "llama-3.3-70b-versatile";
    out.push({
      provider: "groq",
      modelId,
      model: createGroq({ apiKey: groqKey })(modelId),
    });
  }
  // Google is opt-in: the configured key returns HTTP 404 for the default
  // `gemini-2.5-flash` id, and a broken candidate only burns an attempt before
  // the Groq fallback. Set GOOGLE_MODEL to an id this key resolves to enable it.
  const googleKey = (env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GEMINI_API_KEY ?? "").trim();
  const googleModel = (env.GOOGLE_MODEL ?? "").trim();
  if (googleKey && googleModel) {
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
      "Genie model is not configured. Set GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) and/or GROQ_API_KEY in server env.",
    );
  }
  return candidates;
}
