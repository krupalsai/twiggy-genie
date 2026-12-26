// In-memory Repository. Used by unit tests and the eval script, and as a
// local demo mode (TWIGGY_DATA_MODE=memory). Production uses Supabase because
// serverless instances do not share memory.

import { TwiggyError } from "./errors.ts";
import { dishImage, restaurantImage } from "./food-images.ts";
import type { Repository } from "./repository.ts";
import type {
  Cart,
  Dish,
  Order,
  OrderPreview,
  Profile,
  Restaurant,
} from "./types.ts";

export class MemoryRepository implements Repository {
  private restaurants = new Map<string, Restaurant>();
  private dishes = new Map<string, Dish>();
  private profiles = new Map<string, Profile>();
  private tokens = new Map<string, { profileId: string; expiresAt: string }>();
  private carts = new Map<string, Cart>();
  private previews = new Map<string, OrderPreview>();
  private orders = new Map<string, Order>();

  constructor(seed?: { restaurants: Restaurant[]; dishes: Dish[] }) {
    for (const r of seed?.restaurants ?? []) {
      this.restaurants.set(r.id, { ...r, image_url: r.image_url ?? restaurantImage(r.name, r.cuisine) });
    }
    for (const d of seed?.dishes ?? []) {
      // Same family table the 0008 migration uses, so memory mode and the
      // database agree on which photo a dish carries.
      this.dishes.set(d.id, { ...d, image_url: d.image_url ?? dishImage(d.name) });
    }
  }

  async listRestaurants(city: string) {
    return [...this.restaurants.values()].filter((r) => r.city === city);
  }
  async getRestaurant(id: string) {
    return this.restaurants.get(id) ?? null;
  }
  async listDishes(restaurantId: string) {
    return [...this.dishes.values()].filter((d) => d.restaurant_id === restaurantId);
  }
  async listDishesForRestaurants(restaurantIds: string[]) {
    const ids = new Set(restaurantIds);
    return [...this.dishes.values()].filter((d) => ids.has(d.restaurant_id));
  }
  async getDish(id: string) {
    return this.dishes.get(id) ?? null;
  }
  async getDishes(ids: string[]) {
    return ids
      .map((id) => this.dishes.get(id))
      .filter((d): d is Dish => d !== undefined);
  }

  async createProfile(profile: Profile) {
    this.profiles.set(profile.id, profile);
  }
  async getProfile(id: string) {
    return this.profiles.get(id) ?? null;
  }
  async getProfileByAuthUserId(authUserId: string) {
    return this.profiles.get(authUserId) ?? null; // web profile id = auth uid
  }
  async saveTokenHash(profileId: string, tokenHash: string, expiresAt: string) {
    this.tokens.set(tokenHash, { profileId, expiresAt });
  }
  async findProfileIdByTokenHash(tokenHash: string) {
    const t = this.tokens.get(tokenHash);
    if (!t || new Date(t.expiresAt).getTime() < Date.now()) return null;
    return t.profileId;
  }

  async getCart(profileId: string): Promise<Cart> {
    return structuredClone(this.carts.get(profileId) ?? { profile_id: profileId, restaurant_id: null, items: [] });
  }
  async saveCart(cart: Cart, expectedVersion?: string) {
    if (this.carts.get(cart.profile_id)?.version !== expectedVersion) {
      throw new TwiggyError("PREVIEW_STALE", "Cart changed. Refresh and try again.");
    }
    this.carts.set(cart.profile_id, structuredClone({ ...cart, version: crypto.randomUUID() }));
  }

  async expirePending(profileId: string) {
    for (const p of this.previews.values()) {
      if (p.profile_id === profileId && p.status === "pending") p.status = "expired";
    }
  }

  async savePreview(preview: OrderPreview) {
    this.previews.set(preview.id, structuredClone(preview));
  }
  async getPreview(id: string) {
    const p = this.previews.get(id);
    return p ? structuredClone(p) : null;
  }
  async getLatestPendingPreview(profileId: string) {
    const now = Date.now();
    const rows = [...this.previews.values()]
      .filter((p) => p.profile_id === profileId && p.status === "pending" &&
        new Date(p.expires_at).getTime() > now)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return rows[0] ? structuredClone(rows[0]) : null;
  }
  async updatePreviewStatus(id: string, status: OrderPreview["status"]) {
    const p = this.previews.get(id);
    if (p?.status === "pending") p.status = status;
  }
  async getOrderByPreviewId(previewId: string) {
    const o = [...this.orders.values()].find((x) => x.preview_id === previewId);
    return o ? structuredClone(o) : null;
  }
  // No await between check and writes: JS runs this body to completion, so
  // concurrent place_order calls cannot both claim the same preview.
  async placeOrderAtomic(order: Order) {
    const existing = [...this.orders.values()].find(
      (x) => x.preview_id === order.preview_id,
    );
    if (existing) return { order: structuredClone(existing), created: false };
    const preview = this.previews.get(order.preview_id);
    if (!preview || preview.status !== "pending") {
      throw new Error(`preview ${order.preview_id} is not pending`);
    }
    const cart = this.carts.get(order.profile_id);
    if (!cart || cart.restaurant_id !== order.restaurant_id || cart.items.length !== preview.items.length ||
        !preview.items.every(i => cart.items.some(c => c.dish_id === i.dish_id && c.qty === i.qty))) {
      throw new TwiggyError("PREVIEW_STALE", "Cart changed. Preview again.");
    }
    preview.status = "used";
    this.orders.set(order.id, structuredClone(order));
    this.carts.set(order.profile_id, {
      profile_id: order.profile_id, version: crypto.randomUUID(),
      restaurant_id: null,
      items: [],
    });
    return { order: structuredClone(order), created: true };
  }
  async getOrder(id: string) {
    const o = this.orders.get(id);
    return o ? structuredClone(o) : null;
  }
  statusAt(order:Order, now:number):Order["status"] {
    if (order.status === "CANCELLED" || order.status === "DELIVERED") return order.status;
    const elapsedMin = (now - new Date(order.placed_at).getTime()) / 60000;
    const frac = order.eta_minutes > 0 ? elapsedMin / order.eta_minutes : 1;
    return frac >= 1 ? "DELIVERED" : frac >= 0.6 ? "OUT_FOR_DELIVERY" :
      frac >= 0.15 ? "PREPARING" : frac >= 0.05 ? "ACCEPTED" : "PLACED";
  }
  async transitionOrder(orderId: string, profileId: string, action: "track" | "cancel") {
    const order = this.orders.get(orderId);
    if (!order || order.profile_id !== profileId) return null;
    const next = structuredClone(order);
    let changed = false;
    if (next.status !== "CANCELLED" && next.status !== "DELIVERED") {
      const simulated = this.statusAt(next, Date.now());
      if (action === "track" && simulated !== next.status) {
        next.status = simulated; changed = true;
      } else if (action === "cancel" && (simulated === "PLACED" || simulated === "ACCEPTED")) {
        next.status = "CANCELLED"; next.cancelled_at = new Date().toISOString(); changed = true;
      } else if (action === "cancel" && simulated !== next.status) {
        next.status = simulated; changed = true;
      }
    }
    this.orders.set(orderId, structuredClone(next));
    return { order: next, changed };
  }
  async listOrders(profileId: string) {
    return [...this.orders.values()].filter((o) => o.profile_id === profileId);
  }
}
