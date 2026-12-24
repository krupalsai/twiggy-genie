// CommerceService: the single brain. REST routes, MCP tools, and the Genie
// agent all call these methods, so guardrails cannot diverge between callers.
// Every method takes the already-authenticated profile; ownership is checked
// here, never trusted from client input.

import { createHash, randomUUID } from "node:crypto";
import { TwiggyError } from "./errors.ts";
import {
  PREVIEW_TTL_MS,
  dishBlockReason,
  isSafeForProfile,
  requiresReconfirmation,
} from "./guardrails.ts";
import { CITY_CENTRES, etaMinutes, travelMinutes } from "./eta.ts";
import { sanitizeCatalogLabel, sanitizeDescription } from "./sanitize.ts";
import type { Repository } from "./repository.ts";
import type {
  Cart,
  Dish,
  Order,
  OrderPreview,
  OrderStatus,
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
  dishes?: DishView[];
}

export interface DishView extends Dish {
  safe_for_you: boolean;
  blocked_reason: string | null;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: (PreviewItem & { line_total_inr: number })[];
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number | null;
}

// Words a craving carries that no catalogue field contains. Kept out of the
// keyword match so "spicy biryani under 300" still reaches the biryani dishes.
const QUERY_STOPWORDS = new Set([
  "spicy", "mild", "hot", "under", "below", "less", "than", "budget", "cheap", "cheapest",
  "best", "good", "nice", "some", "any", "the", "a", "an", "for", "me", "my", "with",
  "without", "and", "or", "of", "in", "near", "around", "please", "want", "need", "show",
  "find", "get", "order", "dish", "dishes", "food", "veg", "vegetarian", "nonveg", "non",
  "jain", "eggless", "quick", "fast", "rupees", "rs", "inr", "something", "anything",
  // Meal/allergen words describe the PROFILE, not dish names: keeping them as
  // tokens made "vegetarian dinner without dairy" / "jain food, gluten free"
  // match nothing, and the agent stopped instead of ordering (18/40 run).
  "dinner", "lunch", "breakfast", "light", "dairy", "gluten", "free", "soy",
  "peanut", "peanuts", "egg", "shellfish", "allergic", "allergy", "dessert",
]);

// Catalog cache (restaurants + dishes per city, menu per restaurant):
// browse/search/menu only. TTL 60s — catalog is seeded/static, and every
// money/guardrail decision (add, preview, place) re-reads dish+restaurant
// fresh from the DB, so a stale catalog can never charge a wrong price or
// pass a blocked dish. Per-instance memory: cold instances just miss once.
const CATALOG_TTL_MS = 60_000;
const catalogCache = new Map<
  string,
  { at: number; restaurants: Restaurant[]; dishes: Dish[] }
>();
const menuCache = new Map<
  string,
  { at: number; restaurant: Restaurant | null; dishes: Dish[] }
>();

export class CommerceService {
  private repo: Repository;
  constructor(repo: Repository) {
    this.repo = repo;
  }

  private userPoint(profile: Profile): { lat: number; lng: number } {
    if (profile.lat !== null && profile.lng !== null) {
      return { lat: profile.lat, lng: profile.lng };
    }
    return CITY_CENTRES[profile.city] ?? CITY_CENTRES.Bengaluru;
  }

  // ---- Catalog -----------------------------------------------------------

  private async catalog(city: string) {
    const hit = catalogCache.get(city);
    if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit;
    const restaurants = await this.repo.listRestaurants(city);
    const dishes = await this.repo.listDishesForRestaurants(
      restaurants.map((r) => r.id),
    );
    const entry = { at: Date.now(), restaurants, dishes };
    catalogCache.set(city, entry);
    return entry;
  }

  async searchRestaurants(
    profile: Profile,
    filters: SearchFilters = {},
  ): Promise<RestaurantView[]> {
    const city = filters.city ?? profile.city;
    const openOnly = filters.open_only ?? true;
    const limit = Math.min(filters.limit ?? 20, 50);
    const point = this.userPoint(profile);

    const catalog = await this.catalog(city);
    let rows = catalog.restaurants;
    if (openOnly) rows = rows.filter((r) => r.is_open);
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
    const cachedMenu = menuCache.get(restaurantId);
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
    if (!fresh) {
      menuCache.set(restaurantId, { at: Date.now(), restaurant, dishes: all });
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
    return {
      restaurant: {
        ...restaurant,
        name: sanitizeCatalogLabel(restaurant.name),
        cuisine: sanitizeCatalogLabel(restaurant.cuisine),
        description: desc.text,
        description_sanitized: desc.sanitized,
        eta_minutes: etaMinutes([15], restaurant, this.userPoint(profile)),
        safe_dish_count: safe.length,
        min_safe_price_inr: safe.length ? Math.min(...safe.map((d) => d.price)) : null,
      },
      dishes,
    };
  }


  /**
   * Agent-internal dish search (not an MCP tool): "spicy biryani under
   * ₹300" should not need opening 20 menus. Open restaurants in the city,
   * keyword tokens must all appear in dish/restaurant/cuisine name, safe
   * dishes only unless safe_only=false. Same guardrail view as getMenu.
   */
  async searchDishes(
    profile: Profile,
    opts: {
      query?: string;
      city?: string;
      max_price_inr?: number;
      min_spice_level?: number;
      safe_only?: boolean;
      limit?: number;
    } = {},
  ) {
    const city = opts.city ?? profile.city;
    // Soft keyword matching: descriptive words ("spicy", "under", "veg") are not
    // catalogue tokens, and a dish matching every remaining token wins over a
    // partial match instead of being dropped. "spicy biryani" must find biryani.
    const tokens = (opts.query ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !QUERY_STOPWORDS.has(w) && !/^\d+$/.test(w));
    const catalog = await this.catalog(city);
    const restaurants = catalog.restaurants.filter((r) => r.is_open);
    const openIds = new Set(restaurants.map((r) => r.id));
    const allDishes = catalog.dishes.filter((d) => openIds.has(d.restaurant_id));
    const restaurantsById = new Map(restaurants.map((r) => [r.id, r]));
    const out: (DishView & { restaurant_name: string; eta_minutes: number })[] = [];
    const hits = new Map<string, number>();
    const dishHits = new Map<string, number>();
    for (const d of allDishes) {
      const r = restaurantsById.get(d.restaurant_id);
      if (!r) continue;
      const hay = `${d.name} ${r.cuisine}`.toLowerCase(); // restaurant name excluded: Biryani Express desserts are not biryani
      const matched = tokens.filter((t) => hay.includes(t)).length;
      // Dish-name matches outrank restaurant-name matches: "biryani" must
      // return biryani dishes, not the cheapest dessert at Biryani Express.
      const dishMatched = tokens.filter((t) => d.name.toLowerCase().includes(t)).length;
      if (tokens.length && matched === 0) continue;
      if (opts.max_price_inr !== undefined && d.price > opts.max_price_inr) continue;
      if (opts.min_spice_level !== undefined && d.spice_level < opts.min_spice_level) continue;
      const block = dishBlockReason(d, profile);
      if ((opts.safe_only ?? true) && block) continue;
      hits.set(d.id, matched);
      dishHits.set(d.id, dishMatched);
      out.push({
        ...d,
        name: sanitizeCatalogLabel(d.name),
        safe_for_you: block === null,
        blocked_reason: block?.message ?? null,
        restaurant_name: sanitizeCatalogLabel(r.name),
        eta_minutes: etaMinutes([d.prep_minutes], r, this.userPoint(profile)),
      });
    }
    const full = tokens.length ? out.filter((d) => (hits.get(d.id) ?? 0) === tokens.length) : out;
    const fullDish = tokens.length ? out.filter((d) => (dishHits.get(d.id) ?? 0) === tokens.length) : [];
    const anyDish = tokens.length ? out.filter((d) => (dishHits.get(d.id) ?? 0) > 0) : [];
    let pool = fullDish.length ? fullDish : anyDish.length ? anyDish : full.length ? full : out;
    if (!pool.length && tokens.length) {
      // Honest empty: no dish/cuisine match. Never substitute unrelated
      // dishes (biryani request must not silently become rasmalai).
      return [];
    }
    // With a price cap the caller has a budget: cheapest first, so the
    // agent's first pick fits instead of the highest-rated (priciest) dish.
    const capped = opts.max_price_inr !== undefined;
    if (fullDish.length || anyDish.length || full.length || !tokens.length) {
      pool.sort((a, b) =>
        capped
          ? a.price - b.price || b.rating - a.rating
          : b.rating - a.rating || a.price - b.price,
      );
    } else {
      pool.sort(
        (a, b) =>
          (hits.get(b.id) ?? 0) - (hits.get(a.id) ?? 0) ||
          (capped ? a.price - b.price || b.rating - a.rating : b.rating - a.rating || a.price - b.price),
      );
    }
    return pool.slice(0, Math.min(opts.limit ?? 10, 25));
  }

  /** Exact-name lookup (intent 6): not-found is an answer, not a substitution. */
  async getRestaurantByExactName(name: string): Promise<Restaurant> {
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
      const rows = await this.repo.listRestaurants(city);
      const hit = rows.find((r) => r.name.toLowerCase() === name.trim().toLowerCase());
      if (hit) return hit;
    }
    throw new TwiggyError(
      "NOT_FOUND",
      `Restaurant "${name}" was not found. Ask the user to clarify; do not substitute a similar or closed restaurant.`,
    );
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
            this.userPoint(profile),
          )
        : null,
    };
  }

  async addToCart(
    profile: Profile,
    dishId: string,
    qty = 1,
    opts: { replace_cart?: boolean } = {},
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
    if (!restaurant) throw new TwiggyError("NOT_FOUND", "Restaurant not found.");
    if (!restaurant.is_open) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed and cannot take orders.`,
      );
    }
    const block = dishBlockReason(dish, profile);
    if (block) throw new TwiggyError(block.code, block.message);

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
    if (existing) existing.qty = Math.min(existing.qty + qty, 50);
    else cart.items.push({ dish_id: dishId, qty });
    await this.repo.saveCart(cart);
    return this.cartView(profile, cart);
  }


  /** Agent-internal cart edit: set qty (0 removes). Guardrails re-checked. */
  async setCartItemQty(profile: Profile, dishId: string, qty: number): Promise<CartView> {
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
      if (!restaurant?.is_open) {
        throw new TwiggyError("RESTAURANT_CLOSED", "That restaurant is closed and cannot take orders.");
      }
      const block = dishBlockReason(dish, profile);
      if (block) throw new TwiggyError(block.code, block.message);
      cart.items[idx].qty = qty;
    }
    await this.repo.saveCart(cart);
    return this.cartView(profile, cart);
  }

  async removeFromCart(profile: Profile, dishId: string): Promise<CartView> {
    return this.setCartItemQty(profile, dishId, 0);
  }

  async clearCart(profile: Profile): Promise<CartView> {
    const cart: Cart = { profile_id: profile.id, restaurant_id: null, items: [] };
    await this.repo.saveCart(cart);
    return this.cartView(profile, cart);
  }

  // ---- Preview / order ---------------------------------------------------

  private cartHash(cart: Cart): string {
    const canonical = JSON.stringify({
      r: cart.restaurant_id,
      items: [...cart.items].sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
    });
    return createHash("sha256").update(canonical).digest("hex");
  }

  async previewOrder(profile: Profile) {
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
    if (!restaurant.is_open) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed and cannot take orders.`,
      );
    }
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
    await this.repo.savePreview(preview);
    return {
      confirmation_id: preview.id,
      restaurant_id: preview.restaurant_id,
      restaurant_name: restaurant.name,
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
    if (this.cartHash(cart) !== preview.cart_hash) {
      throw new TwiggyError(
        "PREVIEW_STALE",
        "Cart changed after preview. Call preview_order again so the user confirms the current cart.",
      );
    }
    // Re-validate the world at placement time: restaurant may have closed,
    // prices/allergens/diet may have changed since preview.
    const restaurant = await this.repo.getRestaurant(preview.restaurant_id);
    if (!restaurant) throw new TwiggyError("NOT_FOUND", "Restaurant not found.");
    if (!restaurant.is_open) {
      throw new TwiggyError(
        "RESTAURANT_CLOSED",
        `${restaurant.name} is closed and cannot take orders.`,
      );
    }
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

  /** Simulator: status is a deterministic function of elapsed time vs ETA. */
  simulatedStatus(order: Order, now = Date.now()): OrderStatus {
    if (order.status === "CANCELLED" || order.status === "DELIVERED") {
      return order.status;
    }
    const elapsedMin = (now - new Date(order.placed_at).getTime()) / 60000;
    const frac = order.eta_minutes > 0 ? elapsedMin / order.eta_minutes : 1;
    if (frac >= 1) return "DELIVERED";
    if (frac >= 0.6) return "OUT_FOR_DELIVERY";
    if (frac >= 0.15) return "PREPARING";
    if (frac >= 0.05) return "ACCEPTED";
    return "PLACED";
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

  /** Travel-only ETA helper for search filters/tests. */
  travelTo(profile: Profile, restaurant: Restaurant): number {
    return travelMinutes(restaurant, this.userPoint(profile));
  }
}
