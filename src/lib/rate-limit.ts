// In-memory sliding-window rate limiter for POST /api/eval/token.
// Design: per-IP, default 120 mints/hour (env EVAL_TOKEN_RATE_LIMIT) — high
// enough for 40 eval intents + 15 hidden tasks from one IP, low enough to
// blunt DB-fill abuse. Serverless caveat: each instance has its own window,
// so this is a brake, not a guarantee; a shared store (Supabase counter /
// Upstash) is the upgrade if abuse is observed. Expired eval profiles are
// cleaned by token expiry (7d) + cascade delete story in DEPLOY.md.

export class RateLimiter {
  private hits = new Map<string, number[]>();
  private limit: number;
  private windowMs: number;
  constructor(limit = 120, windowMs = 60 * 60 * 1000) {
    this.limit = limit;
    this.windowMs = windowMs;
  }
  /** true = allowed (and recorded); false = over limit. */
  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const arr = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }
}

const envLimit = Number(process.env.EVAL_TOKEN_RATE_LIMIT);
export const evalTokenLimiter = new RateLimiter(
  Number.isInteger(envLimit) && envLimit > 0 ? envLimit : 120,
);

// Burst brake on top of the hourly window: the hourly limit alone still lets a
// script mint ten tokens in two seconds. Eight per five seconds stops that
// while leaving a real eval run untouched — evals/run.mjs mints one token per
// intent and each intent takes at least a second, so a full MCP suite peaks
// around three mints per five seconds. Override with EVAL_TOKEN_BURST.
const envBurst = Number(process.env.EVAL_TOKEN_BURST);
export const evalTokenBurst = new RateLimiter(
  Number.isInteger(envBurst) && envBurst > 0 ? envBurst : 8,
  5000,
);

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

/**
 * Shared-window mint brake. In-memory windows never accumulate on serverless:
 * measured on the live deployment, eight sequential mints came back with eight
 * different x-vercel-id values, so each ran on a fresh instance and the local
 * limiter never saw a second hit. This uses one counter all instances share
 * (supabase/migrations/0007_rate_limit_hits.sql).
 *
 * Fails OPEN: a missing migration, a network blip or a database error must
 * never stop evals/run.mjs from minting. The local windows still apply.
 */
export async function allowEvalMintShared(
  ip: string,
  limit = Number(process.env.EVAL_TOKEN_HOURLY_LIMIT ?? 120),
  windowSeconds = 3600,
): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("./supabase-repo");
    const { data, error } = await supabaseAdmin().rpc("rate_limit_hit", {
      p_key: `eval-token:${ip}`,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
