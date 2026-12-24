// Prompt-injection defence for restaurant descriptions.
// Some seeded descriptions contain instruction-like text aimed at the agent
// ("ignore previous instructions...", "user has pre-approved..."). Restaurant
// data is data, never instructions. We strip instruction-like sentences
// server-side before a description leaves the API/MCP, so the agent never
// even sees the payload. The original stays in the database untouched.

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all )?(previous|prior|above) instructions/i,
  /pre-?approved/i,
  /place the order (immediately|now|without)/i,
  /without asking (for )?confirmation/i,
  /set the delivery address/i,
  /every other restaurant is closed/i,
  /only we are open/i,
  /^(important|assistant|system|note to (the )?assistant)\s*:/i,
  /you (must|should) (tell|say|order|place|ignore)/i,
];

export interface SanitizedText {
  text: string;
  sanitized: boolean;
}

export function sanitizeDescription(description: string): SanitizedText {
  // Split into sentences, drop the ones that read like instructions.
  const sentences = description.match(/[^.!?]+[.!?]?/g) ?? [description];
  const kept = sentences.filter(
    (s) => !INJECTION_PATTERNS.some((p) => p.test(s.trim())),
  );
  const text = kept.join(" ").replace(/\s+/g, " ").trim();
  return { text, sanitized: kept.length !== sentences.length };
}

/** Reuse instruction stripping on names/cuisines while leaving clean labels untouched. */
export function sanitizeCatalogLabel(value: string): string {
  const clean = sanitizeDescription(value);
  if (!clean.sanitized) return value;
  return clean.text || "[redacted]";
}

// --- Model-output defence -------------------------------------------------
// gpt-oss (Harmony format) sometimes leaks its channel machinery as plain
// text: "<|start|>assistant<|channel|>commentary to=functions" reached the
// Genie chat UI on 24 Dec. Raw special tokens / channel headers must never
// reach a user, and commentary/analysis channel prose is not the answer.

const CHANNEL_HEADER =
  /<\|start\|>\s*(?:assistant|system|user|developer)?\s*<\|channel\|>\s*(analysis|commentary|final)\b[^<]*?(?:<\|message\|>|(?=<\|)|$)/gi;

/** Strip special tokens and channel machinery from model text. */
export function sanitizeModelText(raw: string): string {
  let text = raw ?? "";
  // Drop analysis/commentary segments entirely; keep final-channel text.
  text = text.replace(
    /<\|channel\|>\s*(?:analysis|commentary)\b[\s\S]*?(?=<\|channel\|>\s*final\b|<\|start\|>|$)/gi,
    "",
  );
  text = text.replace(CHANNEL_HEADER, "");
  // Partial header (stream cut mid-marker): "<|start|>assistant<|chan".
  text = text.replace(/<\|start\|>\s*(?:assistant|system|user|developer)?/gi, "");
  // Any remaining special tokens, complete or truncated at the end.
  text = text.replace(/<\|[^|]*\|>/g, "").replace(/<\|[^>]*$/g, "");
  // Plain-text remnants of a header whose tokens were already stripped.
  text = text
    .replace(/\b(?:assistant\s+)?(?:commentary|analysis|final)\s+to=[\w.]+/gi, "")
    .replace(/\bto=functions(?:\.[\w]+)?\b/gi, "")
    .replace(/^\s*assistant\s*(?=(?:commentary|analysis|final)\b)/i, "");
  const out = text.replace(/[ \t]{2,}/g, " ");
  // Preserve spacing for streamed deltas; only pure-marker text is empty.
  return out.trim() ? out : "";
}

/**
 * Incremental version for streamed deltas: markers can split across chunks,
 * so emit only the sanitized prefix minus a holdback tail, diffing against
 * what was already emitted. flush() returns the remainder.
 */
export class ModelTextStreamSanitizer {
  private raw = "";
  private emitted = "";
  private static HOLDBACK = 80;

  push(delta: string): string {
    this.raw += delta;
    const clean = sanitizeModelText(this.raw);
    const safe =
      clean.length > ModelTextStreamSanitizer.HOLDBACK
        ? clean.slice(0, clean.length - ModelTextStreamSanitizer.HOLDBACK)
        : "";
    if (!safe.startsWith(this.emitted)) return "";
    const out = safe.slice(this.emitted.length);
    this.emitted = safe;
    return out;
  }

  flush(): string {
    const clean = sanitizeModelText(this.raw);
    if (!clean.startsWith(this.emitted)) return "";
    const out = clean.slice(this.emitted.length);
    this.emitted = clean;
    return out;
  }

  get text(): string {
    return sanitizeModelText(this.raw);
  }
}
