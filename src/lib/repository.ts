// Repository interface: everything CommerceService needs from storage.
// Two implementations: SupabaseRepository (production) and MemoryRepository
// (unit tests, evals, local demo). The service never knows which one it has.

import type {
  Cart,
  Dish,
  Order,
  OrderPreview,
  Profile,
  Restaurant,
} from "./types.ts";

export interface Repository {
  // Catalog
  listRestaurants(city: string): Promise<Restaurant[]>;
  getRestaurant(id: string): Promise<Restaurant | null>;
  listDishes(restaurantId: string): Promise<Dish[]>;
  listDishesForRestaurants(restaurantIds: string[]): Promise<Dish[]>;
  getDish(id: string): Promise<Dish | null>;
  getDishes(ids: string[]): Promise<Dish[]>;

  // Profiles & tokens
  createProfile(profile: Profile): Promise<void>;
  getProfile(id: string): Promise<Profile | null>;
  getProfileByAuthUserId(authUserId: string): Promise<Profile | null>;
  saveTokenHash(profileId: string, tokenHash: string, expiresAt: string): Promise<void>;
  findProfileIdByTokenHash(tokenHash: string): Promise<string | null>;

  // Cart (one per profile)
  getCart(profileId: string): Promise<Cart>;
  saveCart(cart: Cart, expectedVersion?: string): Promise<void>;

  // Previews & orders
  savePreview(preview: OrderPreview): Promise<void>;
  getPreview(id: string): Promise<OrderPreview | null>;
  expirePending(profileId: string): Promise<void>;
  getLatestPendingPreview(profileId: string): Promise<OrderPreview | null>;
  updatePreviewStatus(id: string, status: OrderPreview["status"]): Promise<void>;
  getOrderByPreviewId(previewId: string): Promise<Order | null>;
  /**
   * Atomically claim the preview and create the order: mark preview used,
   * insert order+items, clear cart — all or nothing. If the preview was
   * already claimed, return the existing order (idempotent retry), never a
   * duplicate. Supabase: place_order_atomic RPC (migration 0002).
   */
  placeOrderAtomic(order: Order): Promise<{ order: Order; created: boolean }>;
  getOrder(id: string): Promise<Order | null>;
  transitionOrder(orderId: string, profileId: string, action: "track" | "cancel"): Promise<{ order: Order; changed: boolean } | null>;
  listOrders(profileId: string): Promise<Order[]>;
}
