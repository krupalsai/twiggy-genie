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
  { category: "idli", label: "Idli & South Indian", src: `${W}/thumb/d/d9/Home_made_Idli_Sambhar.jpg/1280px-Home_made_Idli_Sambhar.jpg`, alt: "Idli with sambar", creditPage: `${C}Home_made_Idli_Sambhar.jpg`, keywords: ["idli", "idly", "vada", "upma", "pongal", "sambar", "rasam"] },
  { category: "pizza", label: "Pizza", src: `${W}/thumb/c/c6/Pizza_Margherita_%28%29.JPG/1280px-Pizza_Margherita_%28%29.JPG`, alt: "Pizza Margherita", creditPage: `${C}Pizza_Margherita_().JPG`, keywords: ["pizza", "margherita"] },
  { category: "burger", label: "Burgers", src: `${W}/thumb/8/8f/NYC-Diner-Bacon-Cheeseburger.jpg/1280px-NYC-Diner-Bacon-Cheeseburger.jpg`, alt: "Cheeseburger", creditPage: `${C}NYC-Diner-Bacon-Cheeseburger.jpg`, keywords: ["burger", "cheeseburger"] },
  { category: "noodles", label: "Noodles", src: `${W}/thumb/a/a6/Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg/1280px-Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg`, alt: "Chow mein noodles", creditPage: `${C}Homemade_Chow_mein_with_shrimps_and_meat_with_a_choy_and_Choung.jpg`, keywords: ["noodle", "noodles", "chow mein", "hakka", "ramen", "schezwan"] },
  { category: "curry", label: "Curries", src: `${W}/thumb/3/3c/Chicken_makhani.jpg/1280px-Chicken_makhani.jpg`, alt: "Butter chicken curry", creditPage: `${C}Chicken_makhani.jpg`, keywords: ["curry", "makhani", "butter chicken", "paneer", "dal", "korma", "chettinad", "gravy", "sabzi", "chole", "rajma"] },
  { category: "chaat", label: "Chaat", src: `${W}/c/c3/Pani_puri_Gol_Gappa,_Foods_of_India.jpg`, alt: "Pani puri chaat", creditPage: `${C}Pani_puri_Gol_Gappa,_Foods_of_India.jpg`, keywords: ["chaat", "pani puri", "golgappa", "bhel", "samosa", "pakora", "bhaji", "vada pav", "pav bhaji"] },
  { category: "momos", label: "Momos", src: `${W}/thumb/a/a1/Momo_nepal.jpg/960px-Momo_nepal.jpg`, alt: "Steamed momos", creditPage: `${C}Momo_nepal.jpg`, keywords: ["momo", "momos", "dumpling", "dim sum"] },
  { category: "pasta", label: "Pasta", src: `${W}/thumb/3/3f/%28Pasta%29_by_David_Adam_Kess_%28pic.2%29.jpg/1280px-%28Pasta%29_by_David_Adam_Kess_%28pic.2%29.jpg`, alt: "Pasta dish", creditPage: `${C}(Pasta)_by_David_Adam_Kess_(pic.2).jpg`, keywords: ["pasta", "spaghetti", "penne", "alfredo", "arrabbiata"] },
  { category: "sandwich", label: "Sandwiches", src: `${W}/thumb/e/e3/Salmon_Cream_Cheese_Sandwiches.jpg/1280px-Salmon_Cream_Cheese_Sandwiches.jpg`, alt: "Sandwiches", creditPage: `${C}Salmon_Cream_Cheese_Sandwiches.jpg`, keywords: ["sandwich", "wrap", "roll", "toast", "club"] },
  { category: "salad", label: "Salads & Healthy", src: `${W}/thumb/8/8f/Chicken_salad_on_striped_tablecloth.jpg/960px-Chicken_salad_on_striped_tablecloth.jpg`, alt: "Fresh salad bowl", creditPage: `${C}Chicken_salad_on_striped_tablecloth.jpg`, keywords: ["salad", "bowl", "quinoa", "healthy"] },
  { category: "soup", label: "Soups", src: `${W}/thumb/3/38/Vegan_tomato_bisque.jpg/1280px-Vegan_tomato_bisque.jpg`, alt: "Tomato soup", creditPage: `${C}Vegan_tomato_bisque.jpg`, keywords: ["soup", "shorba", "bisque"] },
  { category: "fried-rice", label: "Fried Rice", src: `${W}/thumb/b/b8/Fried_rice_by_Adonis_Chen_in_Keelung%2C_Taiwan.jpg/1280px-Fried_rice_by_Adonis_Chen_in_Keelung%2C_Taiwan.jpg`, alt: "Fried rice", creditPage: `${C}Fried_rice_by_Adonis_Chen_in_Keelung,_Taiwan.jpg`, keywords: ["fried rice", "rice", "khichdi", "jeera rice"] },
  { category: "dessert", label: "Desserts", src: `${W}/thumb/c/c4/Gulab_jamun_%28Gibraltar%2C_November_2020%29.jpg/1280px-Gulab_jamun_%28Gibraltar%2C_November_2020%29.jpg`, alt: "Gulab jamun dessert", creditPage: `${C}Gulab_jamun_(Gibraltar,_November_2020).jpg`, keywords: ["gulab jamun", "dessert", "cake", "ice cream", "kulfi", "brownie", "sweet", "halwa", "kheer", "payasam", "jalebi", "rasmalai"] },
  { category: "thali", label: "Thali & Meals", src: `${W}/thumb/2/2a/Gujarati-thali-shree-thaker-bhojanalay.jpg/960px-Gujarati-thali-shree-thaker-bhojanalay.jpg`, alt: "Indian thali meal", creditPage: `${C}Gujarati-thali-shree-thaker-bhojanalay.jpg`, keywords: ["thali", "meal", "combo", "platter", "roti", "naan", "paratha", "chapati", "bread"] },
];

export const DEFAULT_FOOD_PHOTO: FoodPhoto = FOOD_PHOTOS[FOOD_PHOTOS.length - 1];

/** Pick the category photo for a dish/restaurant/cuisine name. Never throws. */
export function foodPhotoFor(name: string, extra = ""): FoodPhoto {
  const hay = `${name} ${extra}`.toLowerCase();
  // Longest keyword first so "fried rice" beats "rice", "pani puri" beats "puri".
  const ranked = FOOD_PHOTOS.flatMap((p) => p.keywords.map((k) => ({ p, k })))
    .sort((a, b) => b.k.length - a.k.length);
  for (const { p, k } of ranked) {
    if (hay.includes(k)) return p;
  }
  return DEFAULT_FOOD_PHOTO;
}
