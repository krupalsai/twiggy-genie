// Pure helpers for the mobile-first storefront. No React and no network here
// so the same rules run under plain `node --test` with type stripping.

export interface RestaurantCardData {
  id: string;
  name: string;
  cuisine: string;
  description: string;
  rating: number;
  price_band: number;
  eta_minutes: number;
  is_open: boolean;
  safe_dish_count: number;
  min_safe_price_inr: number | null;
  /** "HH:MM" IST it reopens, when it is closed only because of the clock. */
  opens_at?: string | null;
  open_hours?: string;
  image_url?: string | null;
}

export interface DishCardData {
  id: string;
  restaurant_id: string;
  name: string;
  price: number;
  veg_type: string;
  spice_level: number;
  rating: number;
  jain_friendly: boolean;
  allergens: string[];
  image_url?: string | null;
  safe_for_you: boolean;
  blocked_reason: string | null;
}

export function priceBandLabel(band: number): string {
  const raw = Number.isFinite(band) ? Math.round(band) : 1;
  const n = Math.min(Math.max(raw, 1), 4);
  return "\u20b9".repeat(n);
}

export function spiceLabel(level: number): string {
  const raw = Number.isFinite(level) ? Math.round(level) : 0;
  const n = Math.min(Math.max(raw, 0), 5);
  return ["No heat", "Mild", "Medium", "Spicy", "Hot", "Fiery"][n];
}

export function vegLabel(vegType: string): string {
  if (vegType === "veg") return "Veg";
  if (vegType === "egg") return "Egg";
  return "Non-veg";
}

export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

export function matchesRestaurant(r: RestaurantCardData, query: string): boolean {
  const q = normalizeQuery(query);
  if (!q) return true;
  const hay = `${r.name} ${r.cuisine} ${r.description}`.toLowerCase();
  return q.split(" ").every((token) => hay.includes(token));
}

export function filterRestaurants(
  list: RestaurantCardData[],
  query: string,
): RestaurantCardData[] {
  return list.filter((r) => matchesRestaurant(r, query));
}

/**
 * The count beside "Near you". Counts only kitchens open now, and says so
 * when every one of them is closed instead of showing "0 open".
 */
export function listingSummary(
  list: Pick<RestaurantCardData, "is_open" | "opens_at">[],
  city: string,
): string {
  const open = list.filter((r) => r.is_open).length;
  if (open > 0) return `${open} open in ${city}`;
  if (list.length === 0) return city;
  const opens = list
    .map((r) => r.opens_at)
    .filter((v): v is string => Boolean(v))
    .sort()[0];
  return opens ? `All closed in ${city} \u00b7 opens ${opens}` : `All closed in ${city}`;
}

export function matchesDish(d: DishCardData, query: string): boolean {
  const q = normalizeQuery(query);
  if (!q) return true;
  const hay = `${d.name} ${d.veg_type}`.toLowerCase();
  return q.split(" ").every((token) => hay.includes(token));
}

export function filterDishes(list: DishCardData[], query: string): DishCardData[] {
  return list.filter((d) => matchesDish(d, query));
}

export function cartCount(items: { qty: number }[]): number {
  return items.reduce((sum, i) => sum + i.qty, 0);
}

// ---- Generated artwork -------------------------------------------------
// The seed catalogue carries no image URLs and no third-party imagery may be
// lifted, so every card draws its own SVG: the same id always yields the same
// palette and motif, which keeps the grid stable between renders.
export function artSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export interface ArtPalette {
  from: string;
  to: string;
  ink: string;
  accent: string;
}

const PALETTES: ArtPalette[] = [
  { from: "#fff1e6", to: "#ffd7b8", ink: "#9a3412", accent: "#f97316" },
  { from: "#fef6e4", to: "#f6dda4", ink: "#854d0e", accent: "#eab308" },
  { from: "#eef7f0", to: "#c7e7d1", ink: "#166534", accent: "#4ade80" },
  { from: "#fdeef0", to: "#f6c7d2", ink: "#9f1239", accent: "#fb7185" },
  { from: "#eef2fb", to: "#ccd7f3", ink: "#1e3a8a", accent: "#818cf8" },
  { from: "#f7f0e8", to: "#e0cab2", ink: "#78350f", accent: "#d97706" },
];

export function artPalette(seed: number): ArtPalette {
  return PALETTES[seed % PALETTES.length];
}

export function artMotif(seed: number): number {
  return Math.floor(seed / PALETTES.length) % 4;
}
