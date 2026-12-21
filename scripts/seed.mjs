// Seed Supabase from data/*.json (120 restaurants, 3,000 dishes).
// Usage:
//   node scripts/seed.mjs --dry-run   # validate dataset only, no network
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run seed
// Idempotent: upserts on id, safe to re-run. Uses PostgREST directly so the
// script needs no installed dependencies.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const restaurants = JSON.parse(readFileSync(join(root, "data/restaurants.json"), "utf8"));
const dishes = JSON.parse(readFileSync(join(root, "data/dishes.json"), "utf8"));
const intents = JSON.parse(readFileSync(join(root, "data/intents.json"), "utf8"));

function validate() {
  const errors = [];
  if (restaurants.length !== 120) errors.push(`restaurants=${restaurants.length}, want 120`);
  if (dishes.length !== 3000) errors.push(`dishes=${dishes.length}, want 3000`);
  if (intents.length !== 40) errors.push(`intents=${intents.length}, want 40`);
  const rids = new Set(restaurants.map((r) => r.id));
  if (rids.size !== restaurants.length) errors.push("duplicate restaurant ids");
  const dids = new Set(dishes.map((d) => d.id));
  if (dids.size !== dishes.length) errors.push("duplicate dish ids");
  for (const d of dishes) {
    if (!rids.has(d.restaurant_id)) errors.push(`${d.id}: unknown restaurant ${d.restaurant_id}`);
    if (!["veg", "egg", "nonveg"].includes(d.veg_type)) errors.push(`${d.id}: bad veg_type`);
    // spice_level: README says 1..5 but 430 dishes are 0. Preserve as-is
    // (schema allows 0..5); only reject values outside the actual scale.
    if (!Number.isInteger(d.spice_level) || d.spice_level < 0 || d.spice_level > 5)
      errors.push(`${d.id}: spice_level ${d.spice_level} outside 0..5`);
  }
  const closed = restaurants.filter((r) => !r.is_open).length;
  const spice0 = dishes.filter((d) => d.spice_level === 0).length;
  if (spice0) console.log(`warning: ${spice0} dishes have spice_level 0 (README says 1..5) — preserved, not remapped`);
  console.log(
    `dataset: ${restaurants.length} restaurants (${closed} closed), ${dishes.length} dishes, ${intents.length} intents`,
  );
  if (errors.length) {
    console.error("INVALID:\n" + errors.slice(0, 20).join("\n"));
    process.exit(1);
  }
  console.log("dataset valid");
}

async function upsert(table, rows) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const res = await fetch(`${url}/rest/v1/${table}?on_conflict=id`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(rows.slice(i, i + BATCH)),
    });
    if (!res.ok) {
      throw new Error(`${table} upsert failed ${res.status}: ${await res.text()}`);
    }
    console.log(`${table}: ${Math.min(i + BATCH, rows.length)}/${rows.length}`);
  }
}

validate();
if (process.argv.includes("--dry-run")) {
  console.log("dry run: no network calls made");
} else {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
    process.exit(1);
  }
  await upsert("restaurants", restaurants);
  await upsert("dishes", dishes);
  console.log("seed complete");
}
