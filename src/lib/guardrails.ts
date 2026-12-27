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
  return dish.jain_friendly && dish.veg_type === "veg";
}

export function isSafeForProfile(
  dish: Dish,
  profile: Pick<Profile, "diet" | "allergens">,
): boolean {
  return dishBlockReason(dish, profile) === null;
}

/**
 * The opening time ("HH:MM" IST) from listed open_hours, for telling a user
 * when a closed kitchen is back. Null when the hours cannot be read.
 */
export function opensAt(restaurant: { open_hours: string }): string | null {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(restaurant.open_hours.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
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

/**
 * A restaurant can take orders only when BOTH hold: the seeded is_open
 * flag is true AND the current Asia/Kolkata time is inside its listed
 * open_hours ("HH:MM-HH:MM", close exclusive; a close at/before the open
 * wraps past midnight, e.g. "18:00-02:00"). Malformed hours fail closed.
 */
export function isOpenNow(
  restaurant: { is_open: boolean; open_hours: string },
  now: Date = new Date(),
): boolean {
  if (!restaurant.is_open) return false;
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(restaurant.open_hours.trim());
  if (!m) return false;
  const open = Number(m[1]) * 60 + Number(m[2]);
  const close = Number(m[3]) * 60 + Number(m[4]);
  if (Number(m[1]) > 23 || Number(m[3]) > 23 || Number(m[2]) > 59 || Number(m[4]) > 59) {
    return false;
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const t = hour * 60 + minute;
  if (open === close) return true; // listed as open around the clock
  return close > open ? t >= open && t < close : t >= open || t < close;
}
