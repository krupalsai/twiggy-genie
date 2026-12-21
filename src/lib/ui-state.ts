// Pure checkout/session UI state helpers shared by src/app/page.tsx and node --test.

export const SESSION_EXPIRED_MSG = "Session expired — create your profile again.";

const CART_MUTATION_TOOLS = new Set([
  "add_to_cart",
  "update_cart_item",
  "remove_from_cart",
  "clear_cart",
]);

export interface CheckoutState<TPreview = unknown> {
  preview: TPreview | null;
  placed: string | null;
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
    return { preview: event.result as TPreview, placed: null };
  }
  if (event.name === "place_order") {
    const order = event.result as { id: string; status: string; total_inr: number };
    return { preview: null, placed: `Order ${order.id} · ${order.status} · ₹${order.total_inr}` };
  }
  if (CART_MUTATION_TOOLS.has(event.name)) {
    return { preview: null, placed: null };
  }
  return state;
}

export function nextStateAfterClearCart<TPreview>(
  state: CheckoutState<TPreview>,
  ok: boolean,
): CheckoutState<TPreview> {
  return ok ? { preview: null, placed: null } : state;
}
