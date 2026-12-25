import { createEvalToken } from "@/lib/auth";
import { EvalTokenRequestSchema } from "@/lib/contract";
import { TwiggyError } from "@/lib/errors";
import { fail, getRepo, ok } from "@/lib/http";
import {
  allowEvalMintShared,
  clientIp,
  evalTokenBurst,
  evalTokenLimiter,
} from "@/lib/rate-limit";

// POST /api/eval/token — evaluator contract: create a FRESH user with the
// given profile and return a bearer token usable at /mcp and /api/*.
// Body: { diet, allergens, city, budget } (all optional, lenient enums:
// "vegetarian", "Peanuts", "bangalore", budget_inr all accepted).
// Rate-limited per IP (default 120/hour, EVAL_TOKEN_RATE_LIMIT).
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const input = EvalTokenRequestSchema.parse(body);
    const ip = clientIp(req);
    // Local windows catch bursts on a warm instance; the shared window is the
    // one that holds across serverless invocations. Both must pass.
    const sharedOk = await allowEvalMintShared(ip);
    if (!sharedOk || !evalTokenBurst.allow(ip) || !evalTokenLimiter.allow(ip)) {
      throw new TwiggyError(
        "RATE_LIMITED",
        "Too many eval tokens from this IP. Retry later.",
      );
    }
    const { token, profile } = await createEvalToken(getRepo(), input);
    return ok({ token, token_type: "Bearer", profile }, 201);
  } catch (err) {
    return fail(err);
  }
}
