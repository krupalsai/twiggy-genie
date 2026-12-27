import type { Profile } from "./types.ts";
import { normalizeAllergen } from "./normalize.ts";

// Parse constraints independently of the model. They can only tighten a profile.
export function foodRequest(raw: string) {
  const text = raw
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/-/g, " ")
    .trim();
  const money = text.match(
    /\b(?:under|less than|below|within|up to|max(?:imum)?|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)(?!\d|\s*min)/,
  );
  const minutes = text.match(/\b(\d+)\s*min(?:ute)?s?\b/);
  const count = text.match(/^(?:please )?(?:(?:order|add|get|bring|give)(?: me)?\s+)?(\d+|one|two|three)\s+(?!min)/)?.[1] ??
    text.match(/\b(\d+|one|two|three) portions?\b/)?.[1] ??
    text.match(/\bfor (\d+|one|two|three)\s*(?:people|persons|$)/)?.[1] ??
    text.match(/\b(one|two|three)\b/)?.[1] ?? "1";
  const qty = /^\d+$/.test(count) ? Number(count) : ["zero", "one", "two", "three"].indexOf(count);
  const allergens = new Set<string>();
  let unknownExclusion = false;
  const ingredient =
    /\b(tree nuts?|peanuts?|groundnuts?|dairy|milk|soy|soya|eggs?|gluten|wheat|shellfish|nuts?|prawns?|shrimp|cashews?|almonds?)\b/g;
  const query = text
    .replace(new RegExp(",\\s*(?=" + ingredient.source + ")", "g"), " and ")
    .replace(
      /\b(?:without|no|avoid|exclude|allergic to|allergy to|free of)\s+([^,.!?]+)/g,
      (_, list: string) => {
        const parts = list.split(/\s+(?:under|below|within|for|in|with|but)\b/);
        for (const match of parts[0].matchAll(ingredient)) allergens.add(normalizeAllergen(match[0]));
        // Never drop an unrecognized restriction alongside a known one.
        const remainder = parts[0].replace(ingredient, " ").replace(/\b(?:and|or|any|please)\b/g, " ");
        if (remainder.trim()) unknownExclusion = true;
        return " ";
      },
    )
    .replace(
      /\b(tree nuts?|peanuts?|dairy|milk|soy|egg|gluten|wheat|shellfish|nuts?)\s*(?:free|allergy)\b/g,
      (_, a) => {
        allergens.add(normalizeAllergen(a));
        return " ";
      },
    );
  if (/\beggless\b/.test(text)) allergens.add("egg");
  const restaurant = text.match(/\bfrom\s+([^,?!]+?)(?=,|[?!]|$)/)?.[1]?.trim();
  const words = query
    .replace(/\bfrom\s+[^,?!]+/g, " ")
    .replace(/\bnon\s*veg(?:etarian)?\b/g, "")
    .replace(/\bbiryanis\b/g, "biryani")
    .replace(/\bdosas\b/g, "dosa")
    .replace(
      /\b(?:rs|inr|minutes?|mins?|two|one|three|office|spicy|hot|mild|cheap|cheapest|food|meal|light|dish|dishes|dinner|lunch|breakfast|vegetarian|veg|jain|eggless|under|below|less|than|within|up|to|max|budget|of|the|i|am|are|a|an|that|arrives?|delivered|delivery|in|for|me|my|please|show|get|find|order|want|need|would|like|some|something|anything|good|best|nice|and|with|add|cart|whatever|they|recommend|people|portions?)\b/g,
      " ",
    )
    .split(/[^a-z]+/)
    .filter(Boolean);
  return {
    qty,
    restaurant,
    words,
    maxTotal: money ? Number(money[1]) : null,
    maxMinutes: minutes ? Number(minutes[1]) : null,
    spicy: /\b(?:spicy|hot)\b/.test(text),
    mild: /\bmild\b/.test(text),
    allergens: [...allergens],
    jain: /\bjain\b/.test(text),
    veg: /\bveg(?:etarian)?\b/.test(text.replace(/\bnon\s*veg(?:etarian)?\b/g, "")),
    unsupported:
      unknownExclusion ||
      /\bvegan\b/.test(text) ||
      (/\b(?:allerg\w*|without|avoid|exclude|free)\b/.test(text) && !allergens.size),
  };
}

export type FoodRequest = ReturnType<typeof foodRequest>;

export function constrainedProfile(profile: Profile, request: FoodRequest): Profile {
  return {
    ...profile,
    diet:
      profile.diet === "jain" || request.jain
        ? "jain"
        : profile.diet === "veg" || request.veg
          ? "veg"
          : "nonveg",
    allergens: [...new Set([...profile.allergens, ...request.allergens])],
  };
}

export function matchesFood(
  request: FoodRequest,
  dish: { name: string; spice_level: number },
  cuisine: string,
) {
  if (
    request.unsupported ||
    (request.spicy && dish.spice_level < 3) ||
    (request.mild && dish.spice_level > 2)
  )
    return false;
  const name = dish.name.toLowerCase();
  return request.words.every((word) => {
    if (word === "dessert" || word === "desserts" || word === "sweet")
      return cuisine.toLowerCase() === "desserts";
    return name.split(/[^a-z]+/).includes(word) || cuisine.toLowerCase().split(" ").includes(word);
  });
}


// A conservative menu-name filter for the read-only family meal planner.
// It does not assert calories, portion sufficiency, or dietary safety.
export function isMealStyleDish(name: string) {
  return /\b(?:thali|meal|biryani|rice|pulao|dosa|idli|upma|khichdi|noodles|pav bhaji|paratha|chole bhature|roll|pizza|burger)\b/i.test(name);
}
