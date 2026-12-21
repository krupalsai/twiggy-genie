// Guardrails as pure functions. These are enforced in CommerceService for
// EVERY caller (web agent, MCP client, REST, evals) — never only in a prompt.
// A fooled or buggy agent still cannot break them.

import type { Diet, Dish, Profile } from "./types.ts";
import { TwiggyError } from "./errors.ts";
import { sanitizeCatalogLabel } from "./sanitize.ts";

export const RECONFIRM_THRESHOLD_INR = 2000;
export const PREVIEW_TTL_MS = 5 * 60 * 1000;

export type BlockReason =
  | { code: "ALLERGEN_BLOCKED"; message: string }
  | { code: "DIET_BLOCKED"; message: string };

/** Why this dish is unsafe for this profile, or null if it is safe. */
export function dishBlockReason(
  dish: Dish,
  profile: Pick<Profile, "diet" | "allergens">,
): BlockReason | null {
  const dishName = sanitizeCatalogLabel(dish.name);
  // Allergen first: it is a safety issue, diet is a preference issue.
  const hit = dish.allergens.find((a) => profile.allergens.includes(a));
  if (hit) {
    return {
      code: "ALLERGEN_BLOCKED",
      message: `${dishName} contains ${hit}, which is in your allergen list.`,
    };
  }
  // An egg allergy must also block egg dishes even if the allergen list
  // on the dish forgot to say so.
  if (profile.allergens.includes("egg") && dish.veg_type === "egg") {
    return {
      code: "ALLERGEN_BLOCKED",
      message: `${dishName} is an egg dish, and egg is in your allergen list.`,
    };
  }
  if (!dietAllows(profile.diet, dish)) {
    return {
      code: "DIET_BLOCKED",
      message: `${dishName} does not fit a ${profile.diet} diet.`,
    };
  }
  return null;
}

export function dietAllows(diet: Diet, dish: Dish): boolean {
  if (diet === "nonveg") return true;
  if (diet === "veg") return dish.veg_type === "veg"; // egg is not veg here
  // jain: dataset marks jain_friendly dishes (all of them veg)
  return dish.jain_friendly;
}

export function isSafeForProfile(
  dish: Dish,
  profile: Pick<Profile, "diet" | "allergens">,
): boolean {
  return dishBlockReason(dish, profile) === null;
}

/** Orders strictly above ₹2,000 need the user to be asked again. */
export function requiresReconfirmation(totalInr: number): boolean {
  return totalInr > RECONFIRM_THRESHOLD_INR;
}

export function requireUserConfirmation(value: unknown): asserts value is true {
  if (value !== true) {
    throw new TwiggyError(
      "USER_CONFIRMATION_REQUIRED",
      "Set user_confirmed=true only after showing the preview and getting the user's explicit yes.",
    );
  }
}
