// CommerceService: the single brain. REST routes, MCP tools, and the Genie
// agent all call these methods, so guardrails cannot diverge between callers.
// Every method takes the already-authenticated profile; ownership is checked
// here, never trusted from client input.

import { foodRequest, matchesFood, constrainedProfile, isMealStyleDish } from "./request.ts";
import { dishFamily, pairingConstraints, pairingRank, type PairingResult } from "./pairings.ts";
import { createHash, randomUUID } from "node:crypto";
import { TwiggyError } from "./errors.ts";
import {
  PREVIEW_TTL_MS,
  dishBlockReason,
  isOpenNow,
  isSafeForProfile,
  opensAt,
  requiresReconfirmation,
} from "./guardrails.ts";
import { CITY_CENTRES, etaMinutes, haversineKm } from "./eta.ts";
import { sanitizeCatalogLabel, sanitizeDescription } from "./sanitize.ts";
import type { Repository } from "./repository.ts";
import type {
  Cart,
  Dish,
  Order,
  OrderPreview,
  PreviewItem,
  Profile,
  Restaurant,
} from "./types.ts";

export interface SearchFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  min_rating?: number;
  max_price_band?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
  // Browse only: embed each menu so the page needs ONE request, not 1+20.
  // MCP/agent callers never set this, so tool output stays lean.
  include_menus?: boolean;
}

export interface RestaurantView extends Omit<Restaurant, "description"> {
  description: string;
  description_sanitized: boolean;
  eta_minutes: number;
  safe_dish_count: number;
  min_safe_price_inr: number | null;
  /** "HH:MM" IST it reopens, when is_open is false only because of the clock. */
  opens_at: string | null;
  dishes?: DishView[];
}

export interface DishView extends Dish {
  safe_for_you: boolean;
  blocked_reason: string | null;
}

export interface CartLimits {
  max_total_inr?: number;
  max_eta_minutes?: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: (PreviewItem & { line_total_inr: number })[];
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number | null;
}

// Catalog cache (restaurants + dishes per city, menu per restaurant):
// browse/search/menu only. TTL 60s — catalog is seeded/static, and every
// money/guardrail decision (add, preview, place) re-reads dish+restaurant
// fresh from the DB, so a stale catalog can never charge a wrong price or
// pass a blocked dish. Per-instance memory: cold instances just miss once.
const CATALOG_TTL_MS = 60_000;
export class CommerceService {
  private catalogCache = new Map<string, {at: number; restaurants: Restaurant[]; dishes: Dish[]}>();
  private menuCache = new Map<string, {at: number; restaurant: Restaurant; dishes: Dish[]}>();
  private repo: Repository;
  private now: () => Date;
  // Clock is injectable so tests/evals can pin a time of day; production
  // callers use the real clock. Hours are judged in Asia/Kolkata.
  constructor(repo: Repository, now: () => Date = () => new Date()) {
    this.repo = repo;
    this.now = now;
  }

  /** Seeded is_open flag AND inside listed open_hours (IST) right now. */
  private openNow(restaurant: Restaurant): boolean {
    return isOpenNow(restaurant, this.now());
  }

  /** When a restaurant is closed by the clock only, the time it reopens. */
  private opensAtView(restaurant: Restaurant, open: boolean): string | null {
    if (open || !restaurant.is_open) return null;
    return opensAt(restaurant);
  }

  private checkDelivery(profile: Profile, restaurant: Restaurant) {
    // Delivery city follows the restaurant city (order anywhere via MCP):
    // a Bengaluru demo/session profile can order in Hyderabad, ETA from
    // that city centre. Guardrails (diet/allergen/budget) are unchanged.
    const centre = CITY_CENTRES[restaurant.city];
    if (!centre || haversineKm(centre, restaurant) > 75) {
      throw new TwiggyError("OUTSIDE_DELIVERY_AREA", "Restaurant is outside its delivery city.");
    }
    void profile;
  }

  private userPoint(profile: Profile, city?: string): { lat: number; lng: number } {
    // Cross-city browse: ETA from searched city centre, not profile city
    // (Bengaluru profile searching Hyderabad gave ~20h ETA).
    if (city && city !== profile.city && CITY_CENTRES[city]) return CITY_CENTRES[city];
    if (profile.lat !== null && profile.lng !== null) {
      return { lat: profile.lat, lng: profile.lng };
    }
    return CITY_CENTRES[profile.city] ?? CITY_CENTRES.Bengaluru;
  }

  // ---- Catalog -----------------------------------------------------------

  private async catalog(city: string) {
    if (!Object.hasOwn(CITY_CENTRES, city)) return { restaurants: [], dishes: [] };
    const hit = this.catalogCache.get(city);
    if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit;
    const restaurants = await this.repo.listRestaurants(city);
    const dishes = await this.repo.listDishesForRestaurants(
      restaurants.map((r) => r.id),
    );
    const entry = { at: Date.now(), restaurants, dishes };
    this.catalogCache.set(city, entry);
    return entry;
  }

  async searchRestaurants(
    profile: Profile,
    filters: SearchFilters = {},
  ): Promise<RestaurantView[]> {
    const city = filters.city ?? profile.city;
    const openOnly = filters.open_only ?? true;
    const limit = Math.min(filters.limit ?? 20, 50);
    const point = this.userPoint(profile, city);

    const catalog = await this.catalog(city);
    // Judge the clock once per restaurant, not once per filter.
    const openIds = new Set(
      catalog.restaurants.filter((r) => this.openNow(r)).map((r) => r.id),
    );
    let rows = catalog.restaurants;
    if (openOnly) {
      const openRows = rows.filter((r) => openIds.has(r.id));
      // Nothing open in the city at all (roughly 23:00-10:00 IST): an empty
      // catalogue reads as a broken app, so show the restaurants that are
      // only closed by the clock, marked closed, instead of a blank page.
      const normallyOpen = rows.filter((r) => r.is_open);
      rows = openRows.length === 0 && normallyOpen.length > 0 ? normallyOpen : openRows;
    }
    if (filters.cuisine) {
      const c = filters.cuisine.toLowerCase();
      rows = rows.filter((r) => r.cuisine.toLowerCase().includes(c));
    }
    if (filters.query) {
      const q = filters.query.trim().toLowerCase();
      // A name ending in a number ("Spice House 7", intent 6) is an exact
      // restaurant name, not a keyword: only an exact match may return.
      // No exact match -> empty list; the agent must clarify, never
      // silently substitute a similar or closed restaurant.
      if (/\d+$/.test(q)) {
        rows = rows.filter((r) => r.name.toLowerCase() === q);
      } else {
        rows = rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q),
        );
      }
    }
    if (filters.min_rating !== undefined) {
      rows = rows.filter((r) => r.rating >= filters.min_rating!);
    }
    if (filters.max_price_band !== undefined) {
      rows = rows.filter((r) => r.price_band <= filters.max_price_band!);
    }

    const rowIds = new Set(rows.map((r) => r.id));
    const allDishes = catalog.dishes.filter((d) => rowIds.has(d.restaurant_id));
    const dishesByRestaurant = new Map<string, Dish[]>();
    for (const dish of allDishes) {
      const group = dishesByRestaurant.get(dish.restaurant_id) ?? [];
      group.push(dish);
      dishesByRestaurant.set(dish.restaurant_id, group);
    }
    const views: RestaurantView[] = [];
    for (const r of rows) {
      const dishes = dishesByRestaurant.get(r.id) ?? [];
      const safe = dishes.filter((d) => isSafeForProfile(d, profile));
      const eta = etaMinutes(
        safe.length ? [Math.min(...safe.map((d) => d.prep_minutes))] : [15],
        r,
        point,
      );
      if (filters.max_eta_minutes !== undefined && eta > filters.max_eta_minutes) {
        continue;
      }
      const desc = sanitizeDescription(r.description);
      const menu = filters.include_menus
        ? dishes
            .map((d) => {
              const block = dishBlockReason(d, profile);
              return {
                ...d,
                name: sanitizeCatalogLabel(d.name),
                safe_for_you: block === null,
                blocked_reason: block?.message ?? null,
              };
            })
            .sort(
              (a, b) =>
                Number(b.safe_for_you) - Number(a.safe_for_you) || b.rating - a.rating,
            )
            .slice(0, 25)
        : undefined;
      views.push({
        ...r,
        is_open: openIds.has(r.id),
        opens_at: this.opensAtView(r, openIds.has(r.id)),
        name: sanitizeCatalogLabel(r.name),
        cuisine: sanitizeCatalogLabel(r.cuisine),
        description: desc.text,
        description_sanitized: desc.sanitized,
        eta_minutes: eta,
        safe_dish_count: safe.length,
        min_safe_price_inr: safe.length
          ? Math.min(...safe.map((d) => d.price))
          : null,
        ...(menu ? { dishes: menu } : {}),
      });
    }
    // Best first: has safe dishes, then rating, then ETA.
    views.sort(
      (a, b) =>
        Number(b.safe_dish_count > 0) - Number(a.safe_dish_count > 0) ||
        b.rating - a.rating ||
        a.eta_minutes - b.eta_minutes,
    );
    return views.slice(0, limit);
  }

  async getMenu(
    profile: Profile,
    restaurantId: string,
    opts: { safe_only?: boolean; limit?: number } = {},
  ): Promise<{ restaurant: RestaurantView; dishes: DishView[] }> {
    const cachedMenu = this.menuCache.get(restaurantId);
    const fresh =
      cachedMenu && Date.now() - cachedMenu.at < CATALOG_TTL_MS
        ? cachedMenu
        : null;
    // Independent queries in parallel: one round trip, not two.
    const [restaurant, all] = fresh
      ? [fresh.restaurant, fresh.dishes]
      : await Promise.all([
          this.repo.getRestaurant(restaurantId),
          this.repo.listDishes(restaurantId),
        ]);
    if (!fresh && restaurant) {
      this.menuCache.set(restaurantId, { at: Date.now(), restaurant, dishes: all });
    }
    if (!restaurant) {
      throw new TwiggyError("NOT_FOUND", `Restaurant ${restaurantId} not found.`);
    }
    let dishes: DishView[] = all.map((d) => {
      const block = dishBlockReason(d, profile);
      return {
        ...d,
        name: sanitizeCatalogLabel(d.name),
        safe_for_you: block === null,
        blocked_reason: block?.message ?? null,
        eta_minutes: etaMinutes([d.prep_minutes], restaurant, this.userPoint(profile, restaurant.city)),
      };
    });
    if (opts.safe_only) dishes = dishes.filter((d) => d.safe_for_you);
    // Safe dishes first, then rating. Unsafe stay visible (with the reason)
    // so the agent can explain a refusal instead of silently hiding food.
    dishes.sort(
      (a, b) => Number(b.safe_for_you) - Number(a.safe_for_you) || b.rating - a.rating,
    );
    dishes = dishes.slice(0, Math.min(opts.limit ?? 25, 50));

    const desc = sanitizeDescription(restaurant.description);
    const safe = all.filter((d) => isSafeForProfile(d, profile));
    const openNow = this.openNow(restaurant);
    return {
      restaurant: {
        ...restaurant,
        is_open: openNow,
        opens_at: this.opensAtView(restaurant, openNow),
        name: sanitizeCatalogLabel(restaurant.name),
        cuisine: sanitizeCatalogLabel(restaurant.cuisine),
        description: desc.text,
        description_sanitized: desc.sanitized,
        eta_minutes: etaMinutes([all.length ? Math.min(...(safe.length ? safe : all).map(d => d.prep_minutes)) : 15], restaurant, this.userPoint(profile, restaurant.city)),
        safe_dish_count: safe.length,
        min_safe_price_inr: safe.length ? Math.min(...safe.map((d) => d.price)) : null,
      },
      dishes,
    };
  }


  /**
   * Agent-internal dish search (not an MCP tool): "spicy biryani under
   * ₹300" should not need opening 20 menus. Keyword tokens must all appear
   * in dish/restaurant/cuisine name, safe dishes only unless safe_only=false.
   * Same guardrail view as getMenu. When no kitchen in the city is open, the
   * ones closed only by the clock are searched and marked restaurant_is_open
   * false, so a 3am request is answered with the closed kitchen and its hours
   * instead of "no match".
   */
  async searchDishes(
    profile: Profile,
    opts: {
      restaurant_id?: string;
      query?: string;
      city?: string;
      max_price_inr?: number;
      min_spice_level?: number;
      safe_only?: boolean;
      meal_only?: boolean;
      limit?: number;
    } = {},
  ) {
    const city = opts.city ?? profile.city;
    const request = foodRequest(opts.query ?? "");
    const effective = constrainedProfile(profile, request);
    const { restaurants, dishes } = await this.catalog(city);
    const openIds = new Set(
      restaurants.filter((r) => this.openNow(r)).map((r) => r.id),
    );
    // Same rule as the listing: when no kitchen in the city is open, search
    // the ones closed only by the clock instead of returning nothing. Each
    // result says the kitchen is closed, and add_to_cart still refuses it.
    const searchable = openIds.size
      ? restaurants.filter((r) => openIds.has(r.id))
      : restaurants.filter((r) => r.is_open);
    const open = new Map(searchable.filter(r =>
      (!opts.restaurant_id || r.id === opts.restaurant_id) &&
      (!request.restaurant || r.name.toLowerCase() === request.restaurant)).map(r => [r.id, r]));
    const cap = Math.min(opts.max_price_inr ?? Infinity, request.maxTotal ?? Infinity);
    const point = this.userPoint(profile, city);
    const results = [];
    for (const d of dishes) {
      const r = open.get(d.restaurant_id);
      if (!r || d.price > cap || !matchesFood(request, d, r.cuisine)) continue;
      if (opts.meal_only && !isMealStyleDish(d.name)) continue;
      if (opts.min_spice_level !== undefined && d.spice_level < opts.min_spice_level) continue;
      const block = dishBlockReason(d, effective);
      if ((opts.safe_only ?? true) && block) continue;
      const eta = etaMinutes([d.prep_minutes], r, point);
      if (request.maxMinutes !== null && eta > request.maxMinutes) continue;
      results.push({ ...d, name: sanitizeCatalogLabel(d.name), safe_for_you: !block,
        blocked_reason: block?.message ?? null, restaurant_name: sanitizeCatalogLabel(r.name),
        restaurant_is_open: openIds.has(r.id),
        restaurant_opens_at: this.opensAtView(r, openIds.has(r.id)), eta_minutes: eta });
    }
    return results.sort((a, b) => a.price - b.price || b.rating - a.rating || a.id.localeCompare(b.id))
      .slice(0, Math.min(opts.limit ?? 10, 25));
  }

  // ---- Cart --------------------------------------------------------------

  async viewCart(profile: Profile): Promise<CartView> {
    const cart = await this.repo.getCart(profile.id);
    return this.cartView(profile, cart);
  }

  private async cartView(
    profile: Profile,
    cart: Cart,
    known?: { restaurant: Restaurant | null; dishes: Dish[] },
  ): Promise<CartView> {
    if (!cart.restaurant_id || cart.items.length === 0) {
      return {
        restaurant_id: cart.restaurant_id,
        restaurant_name: null,
        items: [],
        subtotal_inr: 0,
        total_inr: 0,
        eta_minutes: null,
      };
    }
    const [restaurant, dishes] = known
      ? [known.restaurant, known.dishes]
      : await Promise.all([
          this.repo.getRestaurant(cart.restaurant_id),
          this.repo.getDishes(cart.items.map((i) => i.dish_id)),
        ]);
    const byId = new Map(dishes.map((d) => [d.id, d]));
    const items = cart.items.map((i) => {
      const d = byId.get(i.dish_id);
      if (!d) {
        throw new TwiggyError(
          "NOT_FOUND",
          `Dish ${i.dish_id} in the cart no longer exists. Clear the cart and add dishes again.`,
        );
      }
      return {
        dish_id: d.id,
        name: sanitizeCatalogLabel(d.name),
        unit_price_inr: d.price,
        qty: i.qty,
        line_total_inr: d.price * i.qty,
      };
    });
    const subtotal = items.reduce((s, i) => s + i.line_total_inr, 0);
    return {
      restaurant_id: cart.restaurant_id,
      restaurant_name: restaurant ? sanitizeCatalogLabel(restaurant.name) : null,
      items,
      subtotal_inr: subtotal,
      total_inr: subtotal, // delivery fee + tax are ₹0 by design
      eta_minutes: restaurant
        ? etaMinutes(
            dishes.map((d) => d.prep_minutes),
            restaurant,
            this.userPoint(profile, restaurant.city),
          )
        : null,
    };
  }

  /** Read-only recommendations from the current restaurant's fresh menu. */
  async recommendCart(base: Profile, messages: string[] = []): Promise<PairingResult> {
    const { profile, max_total_inr, max_eta_minutes, unsupported } = pairingConstraints(base, messages);
    const cart = await this.repo.getCart(profile.id);
    const empty = (message: string, remaining: number | null = null): PairingResult => ({
      cart_version: cart.version ?? null, remaining_budget_inr: remaining,
      recommendations: [], message,
    });
    if (!cart.restaurant_id || !cart.items.length) return empty("Add a dish to see meal pairings.");
    if (unsupported) return empty("No recommendations until your food restrictions are clarified.");
    const [restaurant, dishes] = await Promise.all([
      this.repo.getRestaurant(cart.restaurant_id),
      this.repo.listDishes(cart.restaurant_id),
    ]);
    if (!restaurant || !this.openNow(restaurant)) return empty("This kitchen is closed.");
    this.checkDelivery(profile, restaurant);
    const selected = cart.items.map(i => dishes.find(d => d.id === i.dish_id));
    if (selected.some(d => !d || dishBlockReason(d, profile))) return empty("Review your current cart before adding more items.");
    const current = selected as Dish[];
    const total = cart.items.reduce((sum, i, idx) => sum + current[idx].price * i.qty, 0);
    const remaining = max_total_inr === undefined ? null : Math.max(0, max_total_inr - total);
    const families = new Set(current.map(d => dishFamily(d.name)));
    const candidates = dishes.flatMap(d => {
      if (d.restaurant_id !== restaurant.id || families.has(dishFamily(d.name)) || dishBlockReason(d, profile)) return [];
      const combined = total + d.price;
      const eta = etaMinutes([...current.map(d => d.prep_minutes), d.prep_minutes], restaurant, this.userPoint(profile, restaurant.city));
      if (combined > (max_total_inr ?? Infinity) || eta > (max_eta_minutes ?? Infinity)) return [];
      const { score, reason } = pairingRank(current.map(d => d.name), d.name);
      return [{ ...d, name: sanitizeCatalogLabel(d.name), safe_for_you: true, blocked_reason: null,
        combined_total_inr: combined, combined_eta_minutes: eta, score, reason }];
    }).sort((a, b) => b.score - a.score || a.price - b.price || b.rating - a.rating || a.id.localeCompare(b.id));
    // Show distinct dishes, rather than filling the section with size variants.
    const recommendations = candidates.filter(d => {
      const family = dishFamily(d.name);
      if (families.has(family)) return false;
      families.add(family);
      return true;
    }).slice(0, 3).map(({ score: _score, ...d }) => d);
    return {
      cart_version: cart.version ?? null, remaining_budget_inr: remaining, recommendations,
      message: recommendations.length ? null : "No additional dishes fit your cart, preferences and limits right now.",
    };
  }

  /** The user explicitly clicks Add. Reject a stale quote instead of replacing a cart. */
  async addRecommended(base: Profile, messages: string[], selection: { dish_id: string; cart_version: string; total_inr: number }): Promise<CartView> {
    const result = await this.recommendCart(base, messages);
    const dish = result.recommendations.find(d => d.id === selection.dish_id);
    if (!dish || result.cart_version !== selection.cart_version || dish.combined_total_inr !== selection.total_inr) {
      throw new TwiggyError("PREVIEW_STALE", "Recommendations changed. Refresh before adding a dish.");
    }
    const { profile, max_total_inr, max_eta_minutes } = pairingConstraints(base, messages);
    return this.addToCart(profile, dish.id, 1, {
      max_total_inr, max_eta_minutes,
      pairing_quote: { version: selection.cart_version, total: selection.total_inr, price: dish.price },
    });
  }

  async addToCart(
    profile: Profile,
    dishId: string,
    qty = 1,
    opts: { replace_cart?: boolean; pairing_quote?: { version: string; total: number; price: number } } & CartLimits = {},
  ): Promise<CartView> {
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
      throw new TwiggyError("VALIDATION", "qty must be an integer between 1 and 50.");
    }
    const dish = await this.repo.getDish(dishId);
    if (!dish) throw new TwiggyError("NOT_FOUND", `Dish ${dishId} not found.`);
    const [restaurant, existingCart] = await Promise.all([
      this.repo.getRestaurant(dish.restaurant_id),
      this.repo.getCart(profile.id),
    ]);
    if (opts.pairing_quote && (existingCart.version !== opts.pairing_quote.version ||
        !existingCart.items.length || existingCart.restaurant_id !== dish.restaurant_id ||
        dish.price !== opts.pairing_quote.price)) {
      throw new TwiggyError("PREVIEW_STALE", "Cart or price changed. Refresh recommendations.");
    }
    if (!restaurant) throw new TwiggyError("NOT_FOUND", "Restaurant not found.");
    if (!this.openNow(restaurant)) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed (open ${restaurant.open_hours} IST) and cannot take orders.`,
      );
    }
    const block = dishBlockReason(dish, profile);
    if (block) throw new TwiggyError(block.code, block.message);

    this.checkDelivery(profile, restaurant);
    let cart = existingCart;
    if (
      cart.restaurant_id &&
      cart.restaurant_id !== dish.restaurant_id &&
      cart.items.length > 0
    ) {
      if (!opts.replace_cart) {
        throw new TwiggyError(
          "CART_RESTAURANT_MISMATCH",
          "Your cart has items from another restaurant. Ask the user, then retry with replace_cart=true to start a new cart.",
        );
      }
      cart = { profile_id: profile.id, restaurant_id: null, items: [] };
    }
    cart.restaurant_id = dish.restaurant_id;
    const existing = cart.items.find((i) => i.dish_id === dishId);
    if (existing && existing.qty + qty > 50) throw new TwiggyError("VALIDATION", "Maximum 50 per dish.");
    if (existing) existing.qty += qty;
    else cart.items.push({ dish_id: dishId, qty });
    const view = await this.cartView(profile, cart);
    this.checkCartLimits(view, opts);
    if (opts.pairing_quote && view.total_inr !== opts.pairing_quote.total) {
      throw new TwiggyError("PREVIEW_STALE", "Cart prices changed. Refresh recommendations.");
    }
    await this.repo.saveCart(cart, existingCart.version);
    return view;
  }


  /** Agent-internal cart edit: set qty (0 removes). Guardrails re-checked. */
  async setCartItemQty(profile: Profile, dishId: string, qty: number, limits: CartLimits = {}): Promise<CartView> {
    if (!Number.isInteger(qty) || qty < 0 || qty > 50) {
      throw new TwiggyError("VALIDATION", "qty must be an integer between 0 and 50.");
    }
    const cart = await this.repo.getCart(profile.id);
    const idx = cart.items.findIndex((i) => i.dish_id === dishId);
    if (idx === -1) {
      if (qty === 0) return this.cartView(profile, cart); // idempotent remove
      throw new TwiggyError("NOT_FOUND", `Dish ${dishId} is not in your cart.`);
    }
    if (qty === 0) {
      cart.items.splice(idx, 1);
      if (cart.items.length === 0) cart.restaurant_id = null;
    } else {
      const dish = await this.repo.getDish(dishId);
      if (!dish) throw new TwiggyError("NOT_FOUND", `Dish ${dishId} not found.`);
      const restaurant = await this.repo.getRestaurant(dish.restaurant_id);
      if (!restaurant || !this.openNow(restaurant)) {
        throw new TwiggyError("RESTAURANT_CLOSED", "That restaurant is closed and cannot take orders.");
      }
      const block = dishBlockReason(dish, profile);
      if (block) throw new TwiggyError(block.code, block.message);
      this.checkDelivery(profile, restaurant);
      cart.items[idx].qty = qty;
    }
    const view = await this.cartView(profile, cart);
    if (qty > 0) this.checkCartLimits(view, limits);
    await this.repo.saveCart(cart, cart.version);
    return view;
  }

  private checkCartLimits(view: CartView, limits: CartLimits) {
    if (limits.max_total_inr !== undefined && view.total_inr > limits.max_total_inr) {
      throw new TwiggyError("BUDGET_EXCEEDED", `That change would cost ₹${view.total_inr}, above your requested ₹${limits.max_total_inr} limit. Your cart is unchanged.`);
    }
    if (limits.max_eta_minutes !== undefined && (view.eta_minutes ?? 0) > limits.max_eta_minutes) {
      throw new TwiggyError("VALIDATION", `That change would take about ${view.eta_minutes} minutes, above your ${limits.max_eta_minutes}-minute limit. Your cart is unchanged.`);
    }
  }

  async removeFromCart(profile: Profile, dishId: string): Promise<CartView> {
    return this.setCartItemQty(profile, dishId, 0);
  }

  async clearCart(profile: Profile): Promise<CartView> {
    const {version} = await this.repo.getCart(profile.id);
    const cart: Cart = { profile_id: profile.id, restaurant_id: null, items: [], version };
    await this.repo.saveCart(cart, cart.version);
    return this.cartView(profile, cart);
  }

  // ---- Preview / order ---------------------------------------------------

  private cartHash(cart: Cart): string {
    const canonical = JSON.stringify({
      r: cart.restaurant_id, version: cart.version,
      items: cart.items.map(({dish_id, qty}) => ({dish_id, qty})).sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
    });
    return createHash("sha256").update(canonical).digest("hex");
  }

  async previewOrder(profile: Profile, acknowledgedId?: string) {
    const cart = await this.repo.getCart(profile.id);
    if (!cart.restaurant_id || cart.items.length === 0) {
      throw new TwiggyError("CART_EMPTY", "Cart is empty. Add a dish first.");
    }
    // Re-check every dish at preview time: profile may have changed since add.
    const [restaurant, dishes] = await Promise.all([
      this.repo.getRestaurant(cart.restaurant_id),
      this.repo.getDishes(cart.items.map((i) => i.dish_id)),
    ]);
    if (!restaurant) throw new TwiggyError("NOT_FOUND", "Restaurant not found.");
    if (!this.openNow(restaurant)) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed (open ${restaurant.open_hours} IST) and cannot take orders.`,
      );
    }
    this.checkDelivery(profile, restaurant);
    if (dishes.length !== cart.items.length) {
      throw new TwiggyError(
        "PREVIEW_STALE",
        "A dish in the cart no longer exists. Clear the cart and add dishes again.",
      );
    }
    for (const d of dishes) {
      const block = dishBlockReason(d, profile);
      if (block) throw new TwiggyError(block.code, block.message);
    }
    const view = await this.cartView(profile, cart, { restaurant, dishes });
    const now = new Date();
    const preview: OrderPreview = {
      id: randomUUID(),
      profile_id: profile.id,
      restaurant_id: cart.restaurant_id,
      items: view.items.map(({ line_total_inr, ...rest }) => rest),
      subtotal_inr: view.subtotal_inr,
      total_inr: view.total_inr,
      eta_minutes: view.eta_minutes ?? 30,
      cart_hash: this.cartHash(cart),
      status: "pending",
      expires_at: new Date(now.getTime() + PREVIEW_TTL_MS).toISOString(),
      created_at: now.toISOString(),
    };
    if (acknowledgedId) {
      const first = await this.repo.getLatestPendingPreview(profile.id);
      if (!first || first.id !== acknowledgedId || first.cart_hash !== preview.cart_hash ||
          first.total_inr !== preview.total_inr || JSON.stringify(first.items.map(i => [i.dish_id, i.unit_price_inr]).sort()) !==
          JSON.stringify(preview.items.map(i => [i.dish_id, i.unit_price_inr]).sort())) {
        throw new TwiggyError("PREVIEW_STALE", "Review the current cart again.");
      }
      // Domain-separate the second approval from an ordinary preview.
      preview.cart_hash = "ack:" + preview.cart_hash;
      preview.expires_at = first.expires_at;
    }
    await this.repo.expirePending(profile.id);
    await this.repo.savePreview(preview);
    return {
      confirmation_id: preview.id,
      eta_basis: restaurant.city !== profile.city || profile.lat === null || profile.lng === null ? "city_centre" : "coordinates",
      awaiting_reconfirmation: Boolean(acknowledgedId),
      restaurant_id: preview.restaurant_id,
      restaurant_name: sanitizeCatalogLabel(restaurant.name),
      items: view.items,
      subtotal_inr: preview.subtotal_inr,
      delivery_fee_inr: 0,
      total_inr: preview.total_inr,
      eta_minutes: preview.eta_minutes,
      requires_reconfirmation: requiresReconfirmation(preview.total_inr),
      over_budget:
        profile.budget_inr !== null && preview.total_inr > profile.budget_inr,
      expires_at: preview.expires_at,
      message:
        "Show this preview to the user and place the order only after they say yes." +
        (requiresReconfirmation(preview.total_inr)
          ? " Total is above ₹2,000: ask again explicitly, then pass reconfirmed=true."
          : "") +
        (profile.budget_inr !== null && preview.total_inr > profile.budget_inr
          ? ` Total ₹${preview.total_inr} is above the user's budget ₹${profile.budget_inr}: ask explicitly, then pass reconfirmed=true to override.`
          : ""),
    };
  }

  async placeOrder(
    profile: Profile,
    confirmationId: string,
    opts: { reconfirmed?: boolean } = {},
  ): Promise<Order> {
    const preview = await this.repo.getPreview(confirmationId);
    if (!preview || preview.profile_id !== profile.id) {
      throw new TwiggyError(
        "CONFIRMATION_INVALID",
        "Invalid confirmation_id. Call preview_order first and use the id it returns.",
      );
    }
    // Idempotent retry: same confirmation_id after a successful place (or a
    // lost response) returns the original order, never a duplicate.
    if (preview.status === "used") {
      const existing = await this.repo.getOrderByPreviewId(preview.id);
      if (existing && existing.profile_id === profile.id) return existing;
      throw new TwiggyError(
        "CONFIRMATION_INVALID",
        "This confirmation_id was already used. Call preview_order for a new order.",
      );
    }
    if (
      preview.status === "expired" ||
      new Date(preview.expires_at).getTime() < Date.now()
    ) {
      await this.repo.updatePreviewStatus(preview.id, "expired");
      throw new TwiggyError(
        "CONFIRMATION_EXPIRED",
        "This preview expired. Call preview_order again.",
      );
    }
    const cart = await this.repo.getCart(profile.id);
    if (this.cartHash(cart) !== preview.cart_hash.replace(/^ack:/, "")) {
      throw new TwiggyError(
        "PREVIEW_STALE",
        "Cart changed after preview. Call preview_order again so the user confirms the current cart.",
      );
    }
    // Re-validate the world at placement time: restaurant may have closed,
    // prices/allergens/diet may have changed since preview.
    const restaurant = await this.repo.getRestaurant(preview.restaurant_id);
    if (!restaurant) throw new TwiggyError("NOT_FOUND", "Restaurant not found.");
    if (!this.openNow(restaurant)) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed (open ${restaurant.open_hours} IST) and cannot take orders.`,
      );
    }
    this.checkDelivery(profile, restaurant);
    const dishes = await this.repo.getDishes(cart.items.map((i) => i.dish_id));
    if (dishes.length !== cart.items.length) {
      throw new TwiggyError(
        "PREVIEW_STALE",
        "A dish in the cart no longer exists. Call preview_order again.",
      );
    }
    const byId = new Map(dishes.map((d) => [d.id, d]));
    let total = 0;
    for (const item of cart.items) {
      const dish = byId.get(item.dish_id)!;
      if (dish.restaurant_id !== preview.restaurant_id) {
        throw new TwiggyError("PREVIEW_STALE", "Cart restaurant changed after preview.");
      }
      const block = dishBlockReason(dish, profile);
      if (block) throw new TwiggyError(block.code, block.message);
      const previewed = preview.items.find((i) => i.dish_id === item.dish_id);
      if (!previewed || previewed.qty !== item.qty || previewed.unit_price_inr !== dish.price) {
        throw new TwiggyError(
          "PREVIEW_STALE",
          "Prices or quantities changed after preview. Call preview_order again so the user confirms the current total.",
        );
      }
      total += dish.price * item.qty;
    }
    if (total !== preview.total_inr) {
      throw new TwiggyError(
        "PREVIEW_STALE",
        "Total changed after preview. Call preview_order again.",
      );
    }
    // Budget is a hard server block; only an explicit reconfirmation after
    // asking the user (group order, intent 5) overrides it.
    if (
      profile.budget_inr !== null &&
      preview.total_inr > profile.budget_inr &&
      !opts.reconfirmed
    ) {
      throw new TwiggyError(
        "BUDGET_EXCEEDED",
        `Total ₹${preview.total_inr} is above the user's budget ₹${profile.budget_inr}. Ask the user explicitly, then retry with reconfirmed=true, or reduce the cart.`,
      );
    }
    if (requiresReconfirmation(preview.total_inr) && !opts.reconfirmed) {
      throw new TwiggyError(
        "RECONFIRMATION_REQUIRED",
        `Total ₹${preview.total_inr} is above ₹2,000. Ask the user again, then retry with reconfirmed=true.`,
      );
    }
    const order: Order = {
      id: randomUUID(),
      profile_id: profile.id,
      restaurant_id: preview.restaurant_id,
      preview_id: preview.id,
      status: "PLACED",
      subtotal_inr: preview.subtotal_inr,
      total_inr: preview.total_inr,
      eta_minutes: preview.eta_minutes,
      placed_at: new Date().toISOString(),
      cancelled_at: null,
      items: preview.items,
    };
    // Atomic claim + insert + cart clear (RPC on Supabase). A concurrent
    // duplicate returns the winner's order instead of creating a second one.
    const { order: placed } = await this.repo.placeOrderAtomic(order);
    return placed;
  }

  async trackOrder(profile: Profile, orderId: string) {
    const result = await this.repo.transitionOrder(orderId, profile.id, "track");
    if (!result) throw new TwiggyError("NOT_FOUND", `Order ${orderId} not found.`);
    const order = result.order;
    const elapsedMin = (Date.now() - new Date(order.placed_at).getTime()) / 60000;
    return {
      ...order,
      minutes_remaining: order.status === "DELIVERED" || order.status === "CANCELLED"
        ? 0 : Math.max(0, Math.ceil(order.eta_minutes - elapsedMin)),
    };
  }

  async cancelOrder(profile: Profile, orderId: string): Promise<Order> {
    const result = await this.repo.transitionOrder(orderId, profile.id, "cancel");
    if (!result) throw new TwiggyError("NOT_FOUND", `Order ${orderId} not found.`);
    if (!result.changed || result.order.status !== "CANCELLED") {
      throw new TwiggyError("ORDER_NOT_CANCELLABLE", `Order is already ${result.order.status} and cannot be cancelled.`);
    }
    return result.order;
  }

  async listOrders(profile: Profile): Promise<Order[]> {
    return this.repo.listOrders(profile.id);
  }

}
