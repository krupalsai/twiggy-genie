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
