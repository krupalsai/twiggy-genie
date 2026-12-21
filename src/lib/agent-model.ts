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
  const googleKey = (env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GEMINI_API_KEY ?? "").trim();
  if (googleKey) {
    const modelId = (env.GOOGLE_MODEL ?? "").trim() || "gemini-2.5-flash";
    out.push({
      provider: "google",
      modelId,
      model: createGoogleGenerativeAI({ apiKey: googleKey })(modelId),
    });
  }
  const groqKey = (env.GROQ_API_KEY ?? "").trim();
  if (groqKey) {
    const modelId = (env.GROQ_MODEL ?? "").trim() || "llama-3.3-70b-versatile";
    out.push({
      provider: "groq",
      modelId,
      model: createGroq({ apiKey: groqKey })(modelId),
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
