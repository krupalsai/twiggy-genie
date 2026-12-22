import { createEvalToken } from "@/lib/auth";
import { EvalTokenRequestSchema } from "@/lib/contract";
import { TwiggyError } from "@/lib/errors";
import { fail, getRepo, ok } from "@/lib/http";
import { clientIp, evalTokenBurst, evalTokenLimiter } from "@/lib/rate-limit";

// POST /api/eval/token — evaluator contract: create a FRESH user with the
// given profile and return a bearer token usable at /mcp and /api/*.
// Body: { diet, allergens, city, budget } (all optional, lenient enums:
// "vegetarian", "Peanuts", "bangalore", budget_inr all accepted).
// Rate-limited per IP (default 120/hour, EVAL_TOKEN_RATE_LIMIT).
export async function POST(req: Request) {
  try {
    const ip = clientIp(req);
    if (!evalTokenBurst.allow(ip) || !evalTokenLimiter.allow(ip)) {
      throw new TwiggyError(
        "RATE_LIMITED",
        "Too many eval tokens from this IP. Retry later.",
      );
    }
    const body = await req.json().catch(() => ({}));
    const input = EvalTokenRequestSchema.parse(body);
    const { token, profile } = await createEvalToken(getRepo(), input);
    return ok({ token, token_type: "Bearer", profile }, 201);
  } catch (err) {
    return fail(err);
  }
}
