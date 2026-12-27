// Pure checkout/session UI state helpers shared by src/app/page.tsx and node --test.
import type { ChatCard } from "./chat-cards.ts";

export const SESSION_EXPIRED_MSG = "Session expired — create your profile again.";
export const GREETING_TEXT =
  "Hi, I'm Genie. Ask for a dish and budget — e.g. “dosa under ₹300”. I check diet and allergens in server code, show a preview, and order only after your yes.";

const CART_MUTATION_TOOLS = new Set([
  "add_to_cart",
  "update_cart_item",
  "remove_from_cart",
  "clear_cart",
]);

export interface CheckoutState<TPreview = unknown> {
  preview: TPreview | null;
  /** Human-readable confirmation. Never carries the raw order id. */
  placed: string | null;
  /** The order id, kept out of the prose so it can be shown as a reference. */
  placedRef?: string | null;
}

export type UiEntry =
  | { kind: "msg"; role: "user" | "assistant"; text: string }
  | { kind: "trace"; name: string; summary: string; error: boolean; cards?: ChatCard[] };

export function appendAssistantDelta(
  entries: UiEntry[],
  delta: string,
  append: boolean,
): UiEntry[] {
  if (append && entries.length > 0) {
    const last = entries[entries.length - 1];
    if (last.kind === "msg" && last.role === "assistant") {
      return [...entries.slice(0, -1), { ...last, text: last.text + delta }];
    }
  }
  return [...entries, { kind: "msg", role: "assistant", text: delta }];
}

export function isUnauthorizedStatus(status: number): boolean {
  return status === 401;
}

export function applyToolResultState<TPreview>(
  state: CheckoutState<TPreview>,
  event: { name: string; error?: unknown; result?: unknown },
): CheckoutState<TPreview> {
  if (event.error) return state;
  if (event.name === "preview_order") {
    return { preview: event.result as TPreview, placed: null, placedRef: null };
  }
  if (event.name === "place_order") {
    const order = event.result as {
      id: string;
      status: string;
      total_inr: number;
      eta_minutes?: number;
    };
    const line = ["Order placed", order.status, `₹${order.total_inr}`];
    if (order.eta_minutes) line.push(`ETA ~${order.eta_minutes} min`);
    return { preview: null, placed: line.join(" · "), placedRef: order.id };
  }
  if (CART_MUTATION_TOOLS.has(event.name)) {
    return { preview: null, placed: null, placedRef: null };
  }
  return state;
}

export function nextStateAfterClearCart<TPreview>(
  state: CheckoutState<TPreview>,
  ok: boolean,
): CheckoutState<TPreview> {
  return ok ? { preview: null, placed: null, placedRef: null } : state;
}


// Report actual provider metadata from the completed server response.
export function modelStatus(event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const e = event as {provider?: string; understanding?: {action?: string; provider?: string} | null};
  const labels: Record<string, string> = {groq:"Groq", cloudflare:"Cloudflare", google:"Google"};
  const u = e.understanding;
  if (u?.provider && u.action !== "fallback" && labels[u.provider]) return "Understood by " + labels[u.provider];
  if (e.provider && labels[e.provider]) return "Model: " + labels[e.provider];
  if (u?.action === "fallback" || e.provider === "server-fallback") return "Server fallback";
  return null;
}
