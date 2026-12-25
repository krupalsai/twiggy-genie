// Providers in priority order. Configure API keys only on the server.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";


export interface ModelCandidate {
  provider: "google" | "groq" | "cloudflare";
  modelId: string;
  model: LanguageModel;
}

export function modelCandidates(env: NodeJS.ProcessEnv = process.env): ModelCandidate[] {
  const out: ModelCandidate[] = [];
  const cfToken = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
  const cfAccount = (env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  if (cfToken && cfAccount) {
    const cf = createOpenAICompatible({
      name: "cloudflare",
      baseURL: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`,
      apiKey: cfToken,
    });
    const modelId =
      (env.CLOUDFLARE_MODEL ?? "").trim() || "@cf/openai/gpt-oss-120b";
    out.push({ provider: "cloudflare", modelId, model: cf(modelId) });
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
    const modelId = (env.GROQ_MODEL ?? "").trim() || "openai/gpt-oss-120b";
    out.push({ provider: "groq", modelId, model: groq(modelId) });
    if (modelId !== "openai/gpt-oss-20b") {
      out.push({
        provider: "groq",
        modelId: "openai/gpt-oss-20b",
        model: groq("openai/gpt-oss-20b"),
      });
    }
  }
  const googleKey = (env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GEMINI_API_KEY ?? "").trim();
  const googleModel = (env.GOOGLE_MODEL ?? "").trim();
  if (googleKey && googleModel && googleModel !== "gemini-2.0-flash") {
    out.push({
      provider: "google",
      modelId: googleModel,
      model: createGoogleGenerativeAI({ apiKey: googleKey })(googleModel),
    });
  }
  return out;
}
