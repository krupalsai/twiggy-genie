// SupabaseRepository: production storage. Server-only — uses the
// service-role key, which bypasses RLS, so CommerceService's ownership
// checks are the enforcement on this path (RLS guards direct client access).
// Never import this from client components.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { TwiggyError } from "./errors";
import type { Repository } from "./repository";
import type {
  Cart,
  Dish,
  Order,
  OrderPreview,
  Profile,
  Restaurant,
} from "./types";

let cached: SupabaseClient | null = null;

export function supabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new TwiggyError(
      "CONFIG",
      "Supabase env vars missing (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).",
    );
  }
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

function must<T>(data: T | null, error: { message: string } | null): T {
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data as T;
}

export class SupabaseRepository implements Repository {
  private db: SupabaseClient;
  constructor(db: SupabaseClient = supabaseAdmin()) {
    this.db = db;
  }

  async listRestaurants(city: string): Promise<Restaurant[]> {
    const { data, error } = await this.db
      .from("restaurants")
      .select("*")
      .eq("city", city);
    return must(data, error) as Restaurant[];
  }
  async getRestaurant(id: string): Promise<Restaurant | null> {
    const { data, error } = await this.db
      .from("restaurants")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return must(data, error) as Restaurant | null;
  }
  async listDishes(restaurantId: string): Promise<Dish[]> {
    const { data, error } = await this.db.from("dishes").select("*").eq("restaurant_id", restaurantId);
    return must(data, error) as Dish[];
  }
  async listDishesForRestaurants(restaurantIds: string[]): Promise<Dish[]> {
    if (!restaurantIds.length) return [];
    const { data, error } = await this.db.from("dishes").select("*").in("restaurant_id", restaurantIds);
    return must(data, error) as Dish[];
  }
  async getDish(id: string): Promise<Dish | null> {
    const { data, error } = await this.db
      .from("dishes")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return must(data, error) as Dish | null;
  }
  async getDishes(ids: string[]): Promise<Dish[]> {
    if (!ids.length) return [];
    const { data, error } = await this.db.from("dishes").select("*").in("id", ids);
    return must(data, error) as Dish[];
  }

  async createProfile(profile: Profile): Promise<void> {
    const { error } = await this.db.from("profiles").insert({
      id: profile.id,
      auth_user_id: profile.is_eval ? null : profile.id,
      email: profile.email,
      name: profile.name,
      address: profile.address,
      city: profile.city,
      lat: profile.lat,
      lng: profile.lng,
      diet: profile.diet,
      allergens: profile.allergens,
      budget_inr: profile.budget_inr,
      is_eval: profile.is_eval,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
  }
  async getProfile(id: string): Promise<Profile | null> {
    const { data, error } = await this.db
      .from("profiles")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return must(data, error) as Profile | null;
  }
  async getProfileByAuthUserId(authUserId: string): Promise<Profile | null> {
    const { data, error } = await this.db
      .from("profiles")
      .select("*")
      .eq("auth_user_id", authUserId)
      .maybeSingle();
    return must(data, error) as Profile | null;
  }
  async saveTokenHash(
    profileId: string,
    tokenHash: string,
    expiresAt: string,
  ): Promise<void> {
    const { error } = await this.db.from("api_tokens").insert({
      profile_id: profileId,
      token_hash: tokenHash,
      expires_at: expiresAt,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
  }
  async findProfileIdByTokenHash(tokenHash: string): Promise<string | null> {
    const { data, error } = await this.db
      .from("api_tokens")
      .select("profile_id, expires_at, revoked_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();
    const row = must(data, error) as {
      profile_id: string;
      expires_at: string;
      revoked_at: string | null;
    } | null;
    if (!row || row.revoked_at) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    return row.profile_id;
  }

  async getCart(profileId: string): Promise<Cart> {
    const { data, error } = await this.db
      .from("carts")
      .select("id, restaurant_id")
      .eq("profile_id", profileId)
      .maybeSingle();
    const cart = must(data, error) as { id: string; restaurant_id: string | null } | null;
    if (!cart) return { profile_id: profileId, restaurant_id: null, items: [] };
    const { data: items, error: itemsError } = await this.db
      .from("cart_items")
      .select("dish_id, qty")
      .eq("cart_id", cart.id);
    return {
      profile_id: profileId,
      restaurant_id: cart.restaurant_id,
      items: must(items, itemsError) as { dish_id: string; qty: number }[],
    };
  }

  async saveCart(cart: Cart): Promise<void> {
    const { error } = await this.db.rpc("save_cart_atomic", {
      p_profile_id: cart.profile_id,
      p_restaurant_id: cart.restaurant_id,
      p_items: cart.items,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
  }

  async savePreview(preview: OrderPreview): Promise<void> {
    const { error } = await this.db.from("order_previews").insert({
      id: preview.id,
      profile_id: preview.profile_id,
      restaurant_id: preview.restaurant_id,
      items: preview.items,
      subtotal_inr: preview.subtotal_inr,
      total_inr: preview.total_inr,
      eta_minutes: preview.eta_minutes,
      cart_hash: preview.cart_hash,
      status: preview.status,
      expires_at: preview.expires_at,
      created_at: preview.created_at,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
  }
  async getPreview(id: string): Promise<OrderPreview | null> {
    const { data, error } = await this.db
      .from("order_previews")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    return must(data, error) as OrderPreview | null;
  }
  async getLatestPendingPreview(
    profileId: string,
  ): Promise<OrderPreview | null> {
    const { data, error } = await this.db
      .from("order_previews")
      .select("*")
      .eq("profile_id", profileId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return must(data, error) as OrderPreview | null;
  }
  async updatePreviewStatus(
    id: string,
    status: OrderPreview["status"],
  ): Promise<void> {
    const { error } = await this.db
      .from("order_previews")
      .update({ status })
      .eq("id", id);
    if (error) throw new Error(`Supabase: ${error.message}`);
  }

  async saveOrder(order: Order): Promise<void> {
    const { error } = await this.db.from("orders").insert({
      id: order.id,
      profile_id: order.profile_id,
      restaurant_id: order.restaurant_id,
      preview_id: order.preview_id,
      status: order.status,
      subtotal_inr: order.subtotal_inr,
      total_inr: order.total_inr,
      eta_minutes: order.eta_minutes,
      placed_at: order.placed_at,
      cancelled_at: order.cancelled_at,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
    const { error: itemsError } = await this.db.from("order_items").insert(
      order.items.map((i) => ({
        order_id: order.id,
        dish_id: i.dish_id,
        name: i.name,
        unit_price_inr: i.unit_price_inr,
        qty: i.qty,
      })),
    );
    if (itemsError) throw new Error(`Supabase: ${itemsError.message}`);
  }

  async getOrderByPreviewId(previewId: string): Promise<Order | null> {
    const { data, error } = await this.db
      .from("orders")
      .select("*")
      .eq("preview_id", previewId)
      .maybeSingle();
    const row = must(data, error) as Record<string, unknown> | null;
    return row ? this.withItems(row) : null;
  }

  /** One RPC = one Postgres transaction (migration 0002). */
  async placeOrderAtomic(
    order: Order,
  ): Promise<{ order: Order; created: boolean }> {
    const { data, error } = await this.db.rpc("place_order_atomic", {
      p_order: {
        id: order.id,
        profile_id: order.profile_id,
        restaurant_id: order.restaurant_id,
        preview_id: order.preview_id,
        status: order.status,
        subtotal_inr: order.subtotal_inr,
        total_inr: order.total_inr,
        eta_minutes: order.eta_minutes,
        placed_at: order.placed_at,
      },
      p_items: order.items,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
    const result = data as { order: Order; created: boolean };
    return { order: result.order, created: result.created };
  }

  private async withItems(row: Record<string, unknown>): Promise<Order> {
    const { data, error } = await this.db
      .from("order_items")
      .select("dish_id, name, unit_price_inr, qty")
      .eq("order_id", row.id as string);
    return {
      ...(row as unknown as Order),
      items: must(data, error) as Order["items"],
    };
  }

  async getOrder(id: string): Promise<Order | null> {
    const { data, error } = await this.db
      .from("orders")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    const row = must(data, error) as Record<string, unknown> | null;
    return row ? this.withItems(row) : null;
  }
  async updateOrder(order: Order): Promise<void> {
    const { error } = await this.db.from("orders")
      .update({ status: order.status, cancelled_at: order.cancelled_at }).eq("id", order.id);
    if (error) throw new Error(`Supabase: ${error.message}`);
  }
  async transitionOrder(orderId: string, profileId: string, action: "track" | "cancel"): Promise<{ order: Order; changed: boolean } | null> {
    const { data, error } = await this.db.rpc("transition_order_atomic", {
      p_order_id: orderId, p_profile_id: profileId, p_action: action,
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
    if (!data) return null;
    const result = data as { order: Order; changed: boolean };
    return { order: result.order, changed: result.changed };
  }
  async listOrders(profileId: string): Promise<Order[]> {
    const { data, error } = await this.db.from("orders").select("*")
      .eq("profile_id", profileId).order("placed_at", { ascending: false });
    const rows = must(data, error) as Record<string, unknown>[];
    if (!rows.length) return [];
    const { data: itemRows, error: itemError } = await this.db.from("order_items")
      .select("order_id, dish_id, name, unit_price_inr, qty")
      .in("order_id", rows.map((row) => row.id as string));
    const items = must(itemRows, itemError) as (Order["items"][number] & { order_id: string })[];
    const byOrder = new Map<string, Order["items"]>();
    for (const item of items) {
      const group = byOrder.get(item.order_id) ?? [];
      const { order_id, ...value } = item;
      group.push(value); byOrder.set(order_id, group);
    }
    return rows.map((row) => ({
      ...(row as unknown as Order), items: byOrder.get(row.id as string) ?? [],
    }));
  }
}
