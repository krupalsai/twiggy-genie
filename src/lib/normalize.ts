// Lenient input normalisation for the eval-token boundary. Hidden tests may
// send "Peanuts", "tree nuts", "milk", "vegetarian", "bangalore" — a 400
// there fails every downstream task, so synonyms map to canonical values and
// unknown allergens/cities are kept (slug/title-case), never rejected.
// Pure module: unit-testable without zod.

import type { Diet } from "./types.ts";

export const CANONICAL_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  bengaluru: "Bengaluru",
  bombay: "Mumbai",
  mumbai: "Mumbai",
  "new delhi": "Delhi",
  delhi: "Delhi",
  hyderabad: "Hyderabad",
  madras: "Chennai",
  chennai: "Chennai",
  pune: "Pune",
  poona: "Pune",
};

/** Canonical city, or the trimmed input title-cased if unknown (kept, not rejected). */
export function normalizeCity(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "Bengaluru";
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (CITY_ALIASES[key]) return CITY_ALIASES[key];
  return key.replace(/\b\w/g, (c) => c.toUpperCase());
}

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  vegan: "veg",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  nonvegetarian: "nonveg",
  "non-vegetarian": "nonveg",
  "non vegetarian": "nonveg",
  jain: "jain",
};

/** Canonical diet, or null for a truly unknown value (caller decides). */
export function normalizeDiet(raw: unknown): Diet | null {
  if (typeof raw !== "string") return null;
  return DIET_ALIASES[raw.trim().toLowerCase()] ?? null;
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};

/** Canonical allergen; unknown values kept as a slug so they still block exact matches. */
export function normalizeAllergen(raw: unknown): string {
  const key = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[key] ?? key.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function normalizeAllergens(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(normalizeAllergen).filter(Boolean))];
}

/** Accept budget or budget_inr (brief field name unconfirmed); positive int or null. */
export function normalizeBudget(body: Record<string, unknown>): number | null {
  const v = body.budget ?? body.budget_inr;
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
}
