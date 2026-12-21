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
  if (env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const modelId = env.GOOGLE_MODEL || "gemini-2.5-flash";
    out.push({
      provider: "google",
      modelId,
      model: createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(modelId),
    });
  }
  if (env.GROQ_API_KEY) {
    const modelId = env.GROQ_MODEL || "llama-3.3-70b-versatile";
    out.push({
      provider: "groq",
      modelId,
      model: createGroq({ apiKey: env.GROQ_API_KEY })(modelId),
    });
  }
  return out;
}

export function requireCandidates(): ModelCandidate[] {
  const candidates = modelCandidates();
  if (!candidates.length) {
    throw new TwiggyError(
      "CONFIG",
      "Genie model is not configured. Set GOOGLE_GENERATIVE_AI_API_KEY (main) or GROQ_API_KEY (backup) in server env.",
    );
  }
  return candidates;
}
