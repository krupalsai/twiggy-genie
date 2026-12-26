// Free-licensed food photos per dish category (Wikimedia Commons, CC licences).
// No Zomato/Swiggy assets. Each entry keeps its Commons file page for credit;
// see docs/FOOD-PHOTOS.md. Dish rows have no category field in the dataset,
// so category is inferred from the dish/restaurant/cuisine name keywords.

export interface FoodPhoto {
  category: string;
  label: string;
  src: string;
  alt: string;
  creditPage: string;
  keywords: string[];
}

const W = "https://upload.wikimedia.org/wikipedia/commons";
const C = "https://commons.wikimedia.org/wiki/File:";

export const FOOD_PHOTOS: FoodPhoto[] = [
  { category: "biryani", label: "Biryani", src: `${W}/thumb/9/9c/Kacchi_Biryani.jpg/500px-Kacchi_Biryani.jpg`, alt: "Biryani rice dish", creditPage: `${C}Kacchi_Biryani.jpg`, keywords: ["biryani", "biriyani", "pulao", "pilaf"] },
  { category: "dosa", label: "Dosa", src: `${W}/thumb/4/49/Masala_Dosa_as_served_in_Tamil_Nadu%2CIndia.JPG/500px-Masala_Dosa_as_served_in_Tamil_Nadu%2CIndia.JPG`, alt: "Masala dosa with chutneys", creditPage: `${C}Masala_Dosa_as_served_in_Tamil_Nadu,India.JPG`, keywords: ["dosa", "uttapam", "uthappam"] },
  { category: "idli", label: "Idli & South Indian", src: `${W}/thumb/d/d9/Home_made_Idli_Sambhar.jpg/500px-Home_made_Idli_Sambhar.jpg`, alt: "Idli with sambar", creditPage: `${C}Home_made_Idli_Sambhar.jpg`, keywords: ["idli", "idly", "vada", "upma", "pongal", "sambar", "rasam"] },
  { category: "pizza", label: "Pizza", src: `${W}/thumb/c/c6/Pizza_Margherita_%28%29.JPG/500px-Pizza_Margherita_%28%29.JPG`, alt: "Pizza Margherita", creditPage: `${C}Pizza_Margherita_().JPG`, keywords: ["pizza", "margherita"] },
  { category: "burger", label: "Burgers", src: `${W}/thumb/8/8f/NYC-Diner-Bacon-Cheeseburger.jpg/500px-NYC-Diner-Bacon-Cheeseburger.jpg`, alt: "Cheeseburger", creditPage: `${C}NYC-Diner-Bacon-Cheeseburger.jpg`, keywords: ["burger", "cheeseburger"] },
  { category: "noodles", label: "Noodles", src: `${W}/thumb/a/a6/Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg/500px-Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg`, alt: "Chow mein noodles", creditPage: `${C}Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg`, keywords: ["noodle", "noodles", "chow mein", "hakka", "ramen", "schezwan", "manchurian", "spring roll", "chinese", "fried momos"] },
  { category: "curry", label: "Curries", src: `${W}/thumb/3/3c/Chicken_makhani.jpg/500px-Chicken_makhani.jpg`, alt: "Butter chicken curry", creditPage: `${C}Chicken_makhani.jpg`, keywords: ["curry", "makhani", "butter chicken", "paneer", "dal", "korma", "chettinad", "gravy", "sabzi", "chole", "rajma", "kebab", "tikka", "tandoori", "chicken", "mutton", "fish", "prawn", "seafood"] },
  { category: "chaat", label: "Chaat", src: `${W}/c/c3/Pani_puri_Gol_Gappa,_Foods_of_India.jpg`, alt: "Pani puri chaat", creditPage: `${C}Pani_puri_Gol_Gappa,_Foods_of_India.jpg`, keywords: ["chaat", "pani puri", "golgappa", "bhel", "samosa", "pakora", "bhaji", "vada pav", "pav bhaji", "bhature", "pav", "kachori", "aloo tikki"] },
  { category: "momos", label: "Momos", src: `${W}/thumb/a/a1/Momo_nepal.jpg/500px-Momo_nepal.jpg`, alt: "Steamed momos", creditPage: `${C}Momo_nepal.jpg`, keywords: ["momo", "momos", "dumpling", "dim sum"] },
  { category: "pasta", label: "Pasta", src: `${W}/thumb/3/3f/%28Pasta%29_by_David_Adam_Kess_%28pic.2%29.jpg/500px-%28Pasta%29_by_David_Adam_Kess_%28pic.2%29.jpg`, alt: "Pasta dish", creditPage: `${C}(Pasta)_by_David_Adam_Kess_(pic.2).jpg`, keywords: ["pasta", "spaghetti", "penne", "alfredo", "arrabbiata"] },
  { category: "sandwich", label: "Sandwiches", src: `${W}/thumb/e/e3/Salmon_Cream_Cheese_Sandwiches.jpg/500px-Salmon_Cream_Cheese_Sandwiches.jpg`, alt: "Sandwiches", creditPage: `${C}Salmon_Cream_Cheese_Sandwiches.jpg`, keywords: ["sandwich", "wrap", "kathi roll", "toast", "club", "frankie"] },
  { category: "salad", label: "Salads & Healthy", src: `${W}/thumb/8/8f/Chicken_salad_on_striped_tablecloth.jpg/500px-Chicken_salad_on_striped_tablecloth.jpg`, alt: "Fresh salad bowl", creditPage: `${C}Chicken_salad_on_striped_tablecloth.jpg`, keywords: ["salad", "bowl", "quinoa", "healthy"] },
  { category: "soup", label: "Soups", src: `${W}/thumb/3/38/Vegan_tomato_bisque.jpg/500px-Vegan_tomato_bisque.jpg`, alt: "Tomato soup", creditPage: `${C}Vegan_tomato_bisque.jpg`, keywords: ["soup", "shorba", "bisque"] },
  { category: "fried-rice", label: "Fried Rice", src: `${W}/thumb/b/b8/Fried_rice_by_Adonis_Chen_in_Keelung%2C_Taiwan.jpg/500px-Fried_rice_by_Adonis_Chen_in_Keelung%2C_Taiwan.jpg`, alt: "Fried rice", creditPage: `${C}Fried_rice_by_Adonis_Chen_in_Keelung,_Taiwan.jpg`, keywords: ["fried rice", "rice", "khichdi", "jeera rice"] },
  { category: "dessert", label: "Desserts", src: `${W}/thumb/c/c4/Gulab_jamun_%28Gibraltar%2C_November_2020%29.jpg/500px-Gulab_jamun_%28Gibraltar%2C_November_2020%29.jpg`, alt: "Gulab jamun dessert", creditPage: `${C}Gulab_jamun_(Gibraltar,_November_2020).jpg`, keywords: ["gulab jamun", "dessert", "cake", "ice cream", "kulfi", "brownie", "sweet", "halwa", "kheer", "payasam", "jalebi", "rasmalai", "custard", "falooda", "pudding", "lassi", "shake", "juice", "coffee", "cold drink"] },
  { category: "thali", label: "Thali & Meals", src: `${W}/thumb/2/2a/Gujarati-thali-shree-thaker-bhojanalay.jpg/500px-Gujarati-thali-shree-thaker-bhojanalay.jpg`, alt: "Indian thali meal", creditPage: `${C}Gujarati-thali-shree-thaker-bhojanalay.jpg`, keywords: ["thali", "roti", "naan", "paratha", "chapati", "phulka"] },
];

// Distinct photo per base dish where category photo repeats (chaat/salad).
export const DISH_PHOTO_OVERRIDES: Record<string, { src: string; alt: string; creditPage: string }> = {
  "bhel puri": { src: `${W}/thumb/6/67/Bhel_Puri_at_Juhu_Beach.jpg/500px-Bhel_Puri_at_Juhu_Beach.jpg`, alt: "Bhel puri chaat", creditPage: `${C}Bhel_Puri_at_Juhu_Beach.jpg` },
  "sprouts chaat": { src: `${W}/thumb/6/6c/Soybean_sprouts_and_smoked_turkey_salad.jpg/500px-Soybean_sprouts_and_smoked_turkey_salad.jpg`, alt: "Sprouts salad chaat", creditPage: `${C}Soybean_sprouts_and_smoked_turkey_salad.jpg` },
  "lemon rice": { src: `${W}/thumb/0/03/Lemon_Rice_02.jpg/500px-Lemon_Rice_02.jpg`, alt: "Lemon rice", creditPage: `${C}Lemon_Rice_02.jpg` },
  "chilli paneer": { src: `${W}/thumb/2/2c/Chilly_Paneer_01.jpg/500px-Chilly_Paneer_01.jpg`, alt: "Chilli paneer", creditPage: `${C}Chilly_Paneer_01.jpg` },
  "rogan josh": { src: `${W}/thumb/4/43/Mutton_rogan_josh.jpg/500px-Mutton_rogan_josh.jpg`, alt: "Rogan josh curry", creditPage: `${C}Mutton_rogan_josh.jpg` },
};

export const DEFAULT_FOOD_PHOTO: FoodPhoto = FOOD_PHOTOS[FOOD_PHOTOS.length - 1];

export function foodCategory(name: string): string | null {
  const base = name.toLowerCase().split(" (")[0];
  if (/peanut chikki/.test(base)) return "dessert";
  if (/dabeli|bhel puri/.test(base)) return "chaat";
  let category = null, longest = 0;
  for (const p of FOOD_PHOTOS) for (const keyword of p.keywords) {
    if (base.includes(keyword) && keyword.length > longest) {
      category = p.category;
      longest = keyword.length;
    }
  }
  return category;
}

/** Pick the category photo for a dish/restaurant/cuisine name. Never throws. */
export function foodPhotoFor(name: string, extra = ""): FoodPhoto {
  // Strip size suffixes: "Masala Dosa (Combo)" is dosa, not thali.
  const clean = name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const override = DISH_PHOTO_OVERRIDES[clean];
  if (override) return { category: "dish", label: name, keywords: [], ...override };
  // Longest keyword first so "fried rice" beats "rice", "pani puri" beats "puri".
  const ranked = FOOD_PHOTOS.flatMap((p) => p.keywords.map((k) => ({ p, k })))
    .sort((a, b) => b.k.length - a.k.length);
  for (const { p, k } of ranked) {
    if (clean.includes(k)) return p;
  }
  const extraHay = extra.toLowerCase();
  for (const { p, k } of ranked) {
    if (extraHay.includes(k)) return p;
  }
  // Unmatched: rotate by name hash so cards stay distinct, never all thali.
  let h = 0;
  for (const ch of clean) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const pool = FOOD_PHOTOS.filter((p) => p.category !== "thali");
  return pool[h % pool.length] ?? DEFAULT_FOOD_PHOTO;
}
