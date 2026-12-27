// Catalog-based meal pairings, not inferred co-purchase statistics.
// Keep the original menu IDs and use the shared commerce guardrails.
import { hinglishHint } from "./bonus.ts";
import { constrainedProfile, foodRequest } from "./request.ts";
import type { Profile } from "./types.ts";
import type { DishView } from "./commerce.ts";

export interface MealPairing extends DishView {
  reason: string;
  combined_total_inr: number;
  combined_eta_minutes: number;
}

export interface PairingResult {
  cart_version: string | null;
  remaining_budget_inr: number | null;
  recommendations: MealPairing[];
  message: string | null;
}

export function pairingConstraints(base: Profile, messages: string[]) {
  const clear = messages.findLastIndex(m => /^(?:empty|clear) (?:my |the )?cart[.! ]*$/i.test(m.trim()));
  const requests = messages.slice(clear + 1).map(m => foodRequest(hinglishHint(m)));
  const amounts = [base.budget_inr, ...requests.map(r => r.maxTotal)].filter((n): n is number => n !== null);
  const minutes = requests.map(r => r.maxMinutes).filter((n): n is number => n !== null);
  return {
    profile: requests.reduce(constrainedProfile, base),
    max_total_inr: amounts.length ? Math.min(...amounts) : undefined,
    max_eta_minutes: minutes.length ? Math.min(...minutes) : undefined,
    unsupported: requests.some(r => r.unsupported),
  };
}

// Treat size and combo variants as the same dish for recommendations.
export function dishFamily(name: string) {
  return name.toLowerCase().replace(/\s*\((regular|special|large|combo)\)\s*$/i, "").trim();
}

function kind(name: string) {
  const n = dishFamily(name);
  if (/\b(lassi|chaas|juice|tea|coffee|lemonade|milkshake|soda)\b/.test(n)) return "drink";
  if (/\b(jamun|rasmalai|custard|brownie|chikki|ice cream|kulfi|halwa|kheer|cake)\b/.test(n)) return "dessert";
  if (/\b(vada|manchurian|tikka|chilli paneer|fish fry|papad|raita|sambar|chutney)\b/.test(n) && !/\b(idli|salad|pav)\b/.test(n)) return "side";
  if (/\b(rice|biryani|noodles|naan|roti|paratha|dosa|idli|upma|khichdi)\b/.test(n)) return "base";
  if (/\b(curry|masala|dal|kadai|chole|rogan josh|butter chicken)\b/.test(n)) return "curry";
  return "other";
}

export function pairingRank(cartNames: string[], dishName: string): { score: number; reason: string } {
  const kinds = new Set(cartNames.map(kind));
  const candidate = kind(dishName);
  if (candidate === "drink" && !kinds.has("drink")) return { score: 4, reason: "Drink to go with your meal" };
  if (candidate === "side" && (kinds.has("base") || kinds.has("curry"))) return { score: 5, reason: "Side to go with your meal" };
  if ((candidate === "base" && kinds.has("curry")) || (candidate === "curry" && kinds.has("base"))) return { score: 6, reason: "Pairs with your main dish" };
  if (candidate === "dessert" && !kinds.has("dessert")) return { score: 4, reason: "Something sweet to finish" };
  return { score: 1, reason: "Another dish from this kitchen" };
}
