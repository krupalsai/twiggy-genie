// Bonus features, pure + dependency-free so they unit-test under node --test:
// Hinglish intent hints, time/day/weather suggestion chips, and group-order
// share links (dish ids only — never a token, profile, or cart ownership).

const HINGLISH: [RegExp, string][] = [
  [/\bbhook (lagi|lag rahi)( hai)?\b/g, ""],
  [/\bkuch (khana|khaane) (hai|ko hai)\b/g, ""],
  [/\bkuch (accha|acha|badhiya) (sa )?(khana|khaana)?\b/g, "something nice"],
  [/\bsasta\b/g, "cheap"], [/\bmehenga nahi\b/g, "not expensive"],
  [/\bshakahari\b/g, "veg"], [/\b(\d+)\s+(?:rupaye\s+)?(?:ke andar|ke neeche|tak)\b/g, "under ₹$1"],
  [/\bbina (?:moongfali|mungfali|mufali)\b/g, "without peanut"], [/\b(?:moongfali|mungfali|mufali) nahi\b/g, "without peanut"],
  [/\bkuch\b/g, "something"], [/\bbina pyaaz\b/g, "without onion"],
  [/\bbina lahsun\b/g, "without garlic"], [/\bkam teekha\b/g, "mild"],
  [/\bzyada teekha\b/g, "extra spicy"], [/\bteekha\b/g, "spicy"], [/\bnashta\b/g, "breakfast"],
  [/\braat ka khana\b/g, "dinner"], [/\bdopahar ka khana\b/g, "lunch"],
  [/\bmeetha\b/g, "dessert"], [/\bjaldi\b/g, "quick"],
  [/\bke neeche\b/g, "under"], [/\btak\b/g, "up to"],
];

/** Translate recognised Hinglish phrases to English for the agent.
 *  Consent phrases match nothing here and pass through untouched,
 *  so checkout gating still sees exactly what the user said. */
export function hinglishHint(text: string): string {
  let hint = text.toLowerCase();
  let changed = false;
  for (const [re, en] of HINGLISH) {
    if (re.test(hint)) { changed = true; hint = hint.replace(re, en); }
    re.lastIndex = 0;
  }
  return changed ? hint.replace(/\b(dikhao|batao|chahiye)\b/g, "").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "") : text;
}

export interface GroupItem { dish_id: string; qty: number }

/** Share link payload: "D2101x2,D2102x1". Ids+qty only, capped. */
export function encodeGroupItems(items: GroupItem[]): string {
  return items.slice(0, 20)
    .filter((i) => /^[A-Za-z0-9_-]{1,32}$/.test(i.dish_id))
    .map((i) => `${i.dish_id}x${Math.min(10, Math.max(1, Math.trunc(i.qty) || 1))}`)
    .join(",");
}

export function decodeGroupItems(raw: string | null): GroupItem[] {
  if (!raw) return [];
  const out: GroupItem[] = [];
  for (const part of raw.slice(0, 400).split(",")) {
    const m = /^([A-Za-z0-9_-]{1,32})x([1-9]|10)$/.exec(part.trim());
    if (m) out.push({ dish_id: m[1], qty: Number(m[2]) });
    if (out.length >= 20) break;
  }
  return out;
}

/** Suggestion chips by IST time + day; weatherCode = Open-Meteo WMO code. */
export function suggestionChips(now: Date, weatherCode?: number | null): string[] {
  const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const h = ist.getHours(), day = ist.getDay();
  const chips: string[] = [];
  if (weatherCode != null && weatherCode >= 51) chips.push("hot soup under ₹250", "pakora under ₹200");
  else if (weatherCode != null && weatherCode <= 1 && h >= 12 && h < 17) chips.push("cold dessert under ₹200");
  if (h >= 6 && h < 11) chips.push("dosa under ₹300", "idli breakfast under ₹200");
  else if (h >= 11 && h < 16) chips.push("veg lunch under ₹300", "biryani under ₹350");
  else if (h >= 16 && h < 19) chips.push("evening snacks under ₹200", "chaat under ₹200");
  else chips.push("dinner under ₹400", "something nice");
  if (day === 0 || day === 6) chips.push("help plan a family meal under ₹800");
  chips.push("view cart", "preview cart");
  return [...new Set(chips)].slice(0, 4);
}

export const CITY_COORDS: Record<string, [number, number]> = {
  Bengaluru: [12.97, 77.59], Mumbai: [19.08, 72.88], Delhi: [28.61, 77.21],
  Hyderabad: [17.39, 78.49], Chennai: [13.08, 80.27], Pune: [18.52, 73.86],
};
