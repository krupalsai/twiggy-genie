// Single source of truth for catalogue imagery.
//
// The database is authoritative: `dishes.image_url` and `restaurants.image_url`
// hold the path (migration 0009 fills them from the same family table below).
// The UI renders that column and only falls back to the generated SVG motif
// when the column is null or the file fails to load.
//
// Every photo lives in public/food/ and is credited in public/food/CREDITS.md.

export interface ImageFamily {
  family: string;
  file: string;
  /** Matched against the lowercased dish name, in this order. */
  pattern: RegExp;
  /** SQL LIKE patterns that mirror `pattern` for the migration. */
  like: string[];
}

export const DISH_FAMILIES: ImageFamily[] = [
  { family: "biryani", file: "/food/biryani.jpg", pattern: /biryani|dum |hyderabadi/, like: ["%biryani%", "%dum %", "%hyderabadi%"] },
  { family: "dosa", file: "/food/dosa.jpg", pattern: /dosa|rava |mysore|medu|uttapam/, like: ["%dosa%", "%rava %", "%mysore%", "%medu%", "%uttapam%"] },
  { family: "idli", file: "/food/idli.jpg", pattern: /idli|sambar/, like: ["%idli%", "%sambar%"] },
  { family: "vada", file: "/food/vada.jpg", pattern: /vada/, like: ["%vada%"] },
  { family: "upma", file: "/food/upma.jpg", pattern: /upma|pongal|poha/, like: ["%upma%", "%pongal%", "%poha%"] },
  { family: "thali", file: "/food/thali.jpg", pattern: /thali|meals/, like: ["%thali%", "%meals%"] },
  { family: "paneer", file: "/food/paneer.jpg", pattern: /paneer/, like: ["%paneer%"] },
  { family: "chicken", file: "/food/chicken.jpg", pattern: /chicken|makhani|rogan|chettinad|kadai|korma|tikka masala/, like: ["%chicken%", "%makhani%", "%rogan%", "%chettinad%", "%kadai%", "%korma%", "%tikka masala%"] },
  { family: "mutton", file: "/food/mutton.jpg", pattern: /mutton|lamb|keema/, like: ["%mutton%", "%lamb%", "%keema%"] },
  { family: "seafood", file: "/food/seafood.jpg", pattern: /fish|prawn|crab|coastal|malabar/, like: ["%fish%", "%prawn%", "%crab%", "%coastal%", "%malabar%"] },
  { family: "egg", file: "/food/egg.jpg", pattern: /egg/, like: ["%egg%"] },
  { family: "vegcurry", file: "/food/vegcurry.jpg", pattern: /aloo|chole|bhaji|dal|sabzi|kofta|curry/, like: ["%aloo%", "%chole%", "%bhaji%", "%dal%", "%sabzi%", "%kofta%", "%curry%"] },
  { family: "bread", file: "/food/bread.jpg", pattern: /paratha|naan|roti|bhature|pav|pao|kathi|roll/, like: ["%paratha%", "%naan%", "%roti%", "%bhature%", "%pav%", "%pao%", "%kathi%", "%roll%"] },
  { family: "chaat", file: "/food/chaat.jpg", pattern: /chaat|bhel|dabeli/, like: ["%chaat%", "%bhel%", "%dabeli%"] },
  { family: "panipuri", file: "/food/panipuri.jpg", pattern: /pani puri|puri|golgappa/, like: ["%pani puri%", "%puri%", "%golgappa%"] },
  { family: "friedrice", file: "/food/friedrice.jpg", pattern: /fried rice|jeera rice|pulao|rice bowl/, like: ["%fried rice%", "%jeera rice%", "%pulao%", "%rice bowl%"] },
  { family: "rice", file: "/food/rice.jpg", pattern: /rice/, like: ["%rice%"] },
  { family: "noodles", file: "/food/noodles.jpg", pattern: /noodle|hakka|manchurian|schezwan|kung|chilli/, like: ["%noodle%", "%hakka%", "%manchurian%", "%schezwan%", "%kung%", "%chilli%"] },
  { family: "sweets", file: "/food/sweets.jpg", pattern: /gulab|jamun|rasmalai|custard|chikki|halwa|kheer|sweet|dessert/, like: ["%gulab%", "%jamun%", "%rasmalai%", "%custard%", "%chikki%", "%halwa%", "%kheer%", "%sweet%", "%dessert%"] },
  { family: "bakery", file: "/food/bakery.jpg", pattern: /chocolate|brownie|cake|pastry|cookie/, like: ["%chocolate%", "%brownie%", "%cake%", "%pastry%", "%cookie%"] },
  { family: "salad", file: "/food/salad.jpg", pattern: /salad|sprouts|millet|quinoa|khichdi|healthy|fruit/, like: ["%salad%", "%sprouts%", "%millet%", "%quinoa%", "%khichdi%", "%healthy%", "%fruit%"] },
  { family: "grilled", file: "/food/grilled.jpg", pattern: /tikka|grilled|kebab|fry/, like: ["%tikka%", "%grilled%", "%kebab%", "%fry%"] },
];


// Name-level photos: checked before the family table, so a dessert counter
// shows distinct pictures instead of one repeated motif.
export const DISH_NAMES: { file: string; pattern: RegExp; like: string[] }[] = [
  { file: "/food/gulab-jamun.jpg", pattern: /gulab jamun/, like: ["%gulab jamun%"] },
  { file: "/food/rasmalai.jpg", pattern: /rasmalai|ras malai/, like: ["%rasmalai%", "%ras malai%"] },
  { file: "/food/fruit-custard.jpg", pattern: /fruit custard|custard/, like: ["%custard%"] },
  { file: "/food/brownie.jpg", pattern: /brownie|chocolate cake/, like: ["%brownie%", "%chocolate cake%"] },
  { file: "/food/chikki.jpg", pattern: /chikki/, like: ["%chikki%"] },
];

export function dishPhoto(name: string): string | null {
  const n = name.toLowerCase();
  for (const d of DISH_NAMES) {
    if (d.pattern.test(n)) return d.file;
  }
  return null;
}

export function dishImage(name: string): string {
  const byName = dishPhoto(name);
  if (byName) return byName;
  const n = name.toLowerCase();
  for (const f of DISH_FAMILIES) {
    if (f.pattern.test(n)) return f.file;
  }
  return "/food/thali.jpg";
}

const CUISINE_IMAGES: { match: RegExp; file: string }[] = [
  { match: /biryani|hyderabadi/i, file: "/food/biryani.jpg" },
  { match: /south indian|udupi|andhra|kerala|tamil/i, file: "/food/dosa.jpg" },
  { match: /dessert|sweet|bakery|mithai/i, file: "/food/sweets.jpg" },
  { match: /street|chaat|snack/i, file: "/food/chaat.jpg" },
  { match: /chinese|noodle|indo-chinese/i, file: "/food/noodles.jpg" },
  { match: /mughlai|north indian|punjabi/i, file: "/food/chicken.jpg" },
  { match: /coastal|seafood|goan/i, file: "/food/seafood.jpg" },
  { match: /healthy|salad|bowl/i, file: "/food/salad.jpg" },
];

export function restaurantImage(name: string, cuisine: string): string {
  const hay = `${name} ${cuisine}`;
  for (const c of CUISINE_IMAGES) {
    if (c.match.test(hay)) return c.file;
  }
  return "/food/thali.jpg";
}
