// The contract: zod schemas for every input that crosses a boundary
// (REST body/query, MCP tool input, agent tool input). One definition,
// three callers — a field cannot mean different things in different places.

import { z } from "zod";
import {
  normalizeAllergen,
  normalizeCity,
  normalizeDiet,
} from "./normalize.ts";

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

// Reject malformed constraints before normalization. Dropping an invalid
// restriction would silently make a profile more permissive.
const money = z.number().int().positive().max(2147483647);
export const EvalTokenRequestSchema = z.object({
  diet: z.string().default("nonveg").transform(normalizeDiet).pipe(DietSchema),
  allergens: z.array(z.string().min(1).transform(normalizeAllergen).pipe(AllergenSchema))
    .default([]).transform(values => [...new Set(values)]),
  city: z.string().min(1).default("Bengaluru").transform(normalizeCity).pipe(z.enum(CITIES)),
  budget: money.optional(),
  budget_inr: money.optional(),
  name: z.string().max(80).optional(),
  address: z.string().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}).refine(p => (p.lat === undefined) === (p.lng === undefined), "Supply latitude and longitude together.")
  .refine(p => p.budget === undefined || p.budget_inr === undefined || p.budget === p.budget_inr,
    "Supply a single consistent budget.");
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

export const SearchDishesInput = z.object({
  query: z
    .string()
    .optional()
    .describe("Dish keyword, e.g. biryani, dosa, paneer. Dish names match first; restaurant and cuisine names are a secondary match."),
  city: z.string().optional().transform((c) => (c ? normalizeCity(c) : c)).describe("Defaults to the user's city; case-insensitive"),
  max_price_inr: z.number().int().positive().optional().describe("Price cap per dish, in rupees"),
  min_spice_level: z.number().int().min(0).max(4).optional(),
  safe_only: z
    .boolean()
    .default(true)
    .describe("true returns only dishes safe for this user's diet and allergens"),
  limit: z.number().int().min(1).max(50).default(10),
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
// The tool list lives in MCP_TOOL_DEFS (src/lib/mcp-core.ts), which is what the
// server registers; contract.ts owns only the input schemas.
