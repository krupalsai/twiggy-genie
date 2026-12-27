// Display-only information from successful server tool results, never from
// model prose. Opening a menu does not mutate the cart or place an order.
export type ChatCard = {
  kind: "dish" | "restaurant";
  id: string;
  restaurantId: string;
  name: string;
  subtitle: string;
  price: number | null;
  eta: number | null;
  open: boolean;
};

function row(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function label(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 160) : "";
}
function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function catalogCards(name: string, result: unknown, error: boolean): ChatCard[] {
  if (error || (name !== "search_dishes" && name !== "search_restaurants")) return [];
  const dish = name === "search_dishes";
  const payload = row(result);
  const candidates = Array.isArray(result) ? result : payload?.[dish ? "dishes" : "restaurants"];
  if (!Array.isArray(candidates)) return [];
  const cards: ChatCard[] = [];
  const seen = new Set<string>();
  for (const value of candidates) {
    const item = row(value);
    if (!item) continue;
    const id = label(item.id);
    const restaurantId = dish ? label(item.restaurant_id) : id;
    const title = label(item.name);
    const subtitle = label(dish ? item.restaurant_name : item.cuisine);
    const distinctKey = dish ? restaurantId + ":" + title.toLowerCase().replace(/\s*\([^)]*\)\s*$/g, "").trim() : id;
    if (!id || !restaurantId || !title || seen.has(distinctKey)) continue;
    if (dish && item.safe_for_you !== true) continue;
    if (!dish && !(typeof item.safe_dish_count === "number" && item.safe_dish_count > 0)) continue;
    const price = amount(dish ? item.price : item.min_safe_price_inr);
    if (dish && price === null) continue;
    seen.add(distinctKey);
    cards.push({ kind: dish ? "dish" : "restaurant", id, restaurantId,
      name: title, subtitle, price, eta: amount(item.eta_minutes),
      open: (dish ? item.restaurant_is_open : item.is_open) === true });
    if (cards.length === 3) break;
  }
  return cards;
}

export function toolTitle(name: string): string {
  const titles: Record<string, string> = {
    search_restaurants: "Checking restaurants", search_dishes: "Finding dishes",
    get_menu: "Reading the menu", add_to_cart: "Updating your cart",
    update_cart_item: "Updating your cart", remove_from_cart: "Updating your cart",
    clear_cart: "Clearing your cart", view_cart: "Checking your cart",
    preview_order: "Preparing order preview", place_order: "Placing your order",
    track_order: "Checking order status", cancel_order: "Cancelling order",
  };
  return titles[name] ?? "Genie activity";
}
