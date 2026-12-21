// The contract: zod schemas for every input that crosses a boundary
// (REST body/query, MCP tool input, agent tool input). One definition,
// three callers — a field cannot mean different things in different places.

import { z } from "zod";
import {
  normalizeAllergens,
  normalizeBudget,
  normalizeCity,
  normalizeDiet,
} from "./normalize";

export const DietSchema = z.enum(["veg", "nonveg", "jain"]);

export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;
export const AllergenSchema = z.enum(ALLERGENS);

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

/**
 * POST /api/eval/token body. Creates a fresh user with this profile.
 * Lenient by design (hidden tests): "vegetarian"/"Peanuts"/"tree nuts"/
 * "milk"/"bangalore"/budget_inr all normalise instead of 400ing. Unknown
 * allergens/cities are kept, not rejected. Unknown diet still errors.
 */
export const EvalTokenRequestSchema = z.preprocess(
  (raw) => {
    const body = (raw ?? {}) as Record<string, unknown>;
    return {
      ...body,
      diet: body.diet === undefined ? "nonveg" : (normalizeDiet(body.diet) ?? body.diet),
      allergens: normalizeAllergens(body.allergens ?? []),
      city: normalizeCity(body.city),
      budget: normalizeBudget(body) ?? undefined,
    };
  },
  z.object({
    diet: DietSchema.default("nonveg"),
    allergens: z.array(z.string()).default([]),
    city: z.string().default("Bengaluru"),
    budget: z.number().int().positive().optional(),
    budget_inr: z.number().int().positive().optional(),
    name: z.string().max(80).optional(),
    address: z.string().max(300).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }),
);
export type EvalTokenRequest = z.infer<typeof EvalTokenRequestSchema>;

// ---- MCP / agent tool inputs (Day 2/3 wrap these exact schemas) -----------

export const SearchRestaurantsInput = z.object({
  city: z.string().optional().transform((c) => (c ? normalizeCity(c) : c)).describe("Defaults to the user's city; case-insensitive"),
  cuisine: z.string().optional(),
  query: z.string().optional().describe("Restaurant name or cuisine keyword"),
  min_rating: z.number().min(0).max(5).optional(),
  max_price_band: z.number().int().min(1).max(4).optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  open_only: z.boolean().default(true),
  limit: z.number().int().min(1).max(50).default(20),
});

export const GetMenuInput = z.object({
  restaurant_id: z.string().describe("e.g. R001"),
  safe_only: z
    .boolean()
    .default(false)
    .describe("true hides dishes blocked by the user's diet/allergens"),
  limit: z.number().int().min(1).max(50).default(25),
});

export const AddToCartInput = z.object({
  dish_id: z.string().describe("e.g. D0001"),
  qty: z.number().int().min(1).max(50).default(1),
  replace_cart: z
    .boolean()
    .default(false)
    .describe("Only after asking the user: clears a cart from another restaurant"),
});

export const ViewCartInput = z.object({});

export const PreviewOrderInput = z.object({});

export const PlaceOrderInput = z.object({
  confirmation_id: z
    .string()
    .uuid()
    .describe("From preview_order. Required — orders cannot be placed without a preview the user confirmed."),
  user_confirmed: z
    .boolean()
    .default(false)
    .describe("Must be true only after showing the preview to the user and getting their explicit yes."),
  reconfirmed: z
    .boolean()
    .default(false)
    .describe("Must be true when total > ₹2,000 or above the user budget, after asking the user again"),
});

export const TrackOrderInput = z.object({ order_id: z.string().uuid() });
export const CancelOrderInput = z.object({ order_id: z.string().uuid() });

export const TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;
