// Shared domain types. Erasable TypeScript only (no enums/namespaces) so the
// pure-logic modules run under plain `node --test` with type stripping.

export type Diet = "veg" | "nonveg" | "jain";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface Restaurant {
  id: string; // R001..R120, kept from dataset (tests use them)
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number; // 1..4
  /** Card photo path (migration 0009); null falls back to generated art. */
  image_url?: string | null;
}

export interface Dish {
  id: string; // D0001..D3000
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number; // 0..5
  allergens: string[];
  price: number; // integer rupees
  prep_minutes: number;
  rating: number;
  /** Card photo path (migration 0009); null falls back to generated art. */
  image_url?: string | null;
}

export interface Profile {
  id: string;
  email: string | null;
  name: string | null;
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: string[];
  budget_inr: number | null;
  is_eval: boolean;
}

export interface CartItem {
  dish_id: string;
  qty: number;
}

export interface Cart {
  version?: string;
  profile_id: string;
  restaurant_id: string | null;
  items: CartItem[];
}

export interface OrderPreview {
  id: string; // this is the confirmation_id handed to the caller
  profile_id: string;
  restaurant_id: string;
  items: PreviewItem[];
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number;
  cart_hash: string;
  status: "pending" | "used" | "expired";
  expires_at: string; // ISO
  created_at: string; // ISO
}

export interface PreviewItem {
  dish_id: string;
  name: string;
  unit_price_inr: number;
  qty: number;
}

export interface Order {
  id: string;
  profile_id: string;
  restaurant_id: string;
  preview_id: string;
  status: OrderStatus;
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number;
  placed_at: string; // ISO
  cancelled_at: string | null;
  items: PreviewItem[];
}
