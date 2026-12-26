// Seed Supabase from data/*.json (120 restaurants, 3,000 dishes).
// Usage:
//   node scripts/seed.mjs --dry-run   # validate dataset only, no network
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run seed
// Idempotent: upserts on id, safe to re-run. Uses PostgREST directly so the
// script needs no installed dependencies.
//
// One dish per restaurant and name: the dataset carries duplicate (restaurant,
// name) rows, which migration 0010 removes from the table. The seed never
// inserts a second row for a name that is already there - neither a duplicate
// inside data/dishes.json nor a row whose name the database already holds under
// another id - so reseeding cannot bring the surplus rows back.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const restaurants = JSON.parse(readFileSync(join(root, "data/restaurants.json"), "utf8"));
const dishes = JSON.parse(readFileSync(join(root, "data/dishes.json"), "utf8"));
const intents = JSON.parse(readFileSync(join(root, "data/intents.json"), "utf8"));

// The database compares names with lower(btrim(name)) (migration 0010); keep the
// seed's rule identical so the two cannot disagree about what counts as a dupe.
export function normDishName(name) {
  return String(name).replace(/^\s+|\s+$/g, "").toLowerCase();
}

function dishKey(row) {
  return `${row.restaurant_id}|${normDishName(row.name)}`;
}

// One row per restaurant and name, keeping the lowest id. That is the last
// resort in migration 0010's keeper rule (order-referenced row first, then
// cart-referenced, then lowest id), so a fresh seed and the migration agree.
export function dedupeDishes(rows) {
  const keeper = new Map();
  for (const row of rows) {
    const key = dishKey(row);
    const held = keeper.get(key);
    if (!held || row.id < held.id) keeper.set(key, row);
  }
  const kept = [];
  const dropped = [];
  for (const row of rows) {
    if (keeper.get(dishKey(row)) === row) kept.push(row);
    else dropped.push(row);
  }
  return { kept, dropped };
}

// Drop rows whose restaurant and name already exist in the table under another
// id. After migration 0010 the surviving row can be an order-referenced one
// rather than the lowest id, so inserting the seed's keeper would recreate the
// duplicate; skipping it leaves the database's row alone.
export function filterExisting(rows, existing) {
  const heldIds = new Map();
  for (const row of existing) {
    const key = dishKey(row);
    if (!heldIds.has(key)) heldIds.set(key, row.id);
  }
  const kept = [];
  const skipped = [];
  for (const row of rows) {
    const heldId = heldIds.get(dishKey(row));
    if (heldId !== undefined && heldId !== row.id) skipped.push(row);
    else kept.push(row);
  }
  return { kept, skipped };
}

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
  const { kept, dropped } = dedupeDishes(dishes);
  if (kept.length !== 2118) errors.push(`dedupe keeps ${kept.length} dishes, want 2118`);
  if (dropped.length !== 882) errors.push(`dedupe drops ${dropped.length} dishes, want 882`);
  console.log(
    `dataset: ${restaurants.length} restaurants (${closed} closed), ${dishes.length} dishes, ${intents.length} intents`,
  );
  console.log(
    `dishes: ${dishes.length} in data/dishes.json, ${dropped.length} duplicate (restaurant, name) rows, ${kept.length} to upsert`,
  );
  if (errors.length) {
    console.error("INVALID:\n" + errors.slice(0, 20).join("\n"));
    process.exit(1);
  }
  console.log("dataset valid");
}

async function fetchExistingDishes() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const res = await fetch(`${url}/rest/v1/dishes?select=id,restaurant_id,name`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Range-Unit": "items",
        Range: `${from}-${from + PAGE - 1}`,
      },
    });
    if (!res.ok) throw new Error(`dishes read failed ${res.status}: ${await res.text()}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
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

async function main() {
  validate();
  if (process.argv.includes("--dry-run")) {
    console.log("dry run: no network calls made");
    return;
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
    process.exit(1);
  }
  const { kept } = dedupeDishes(dishes);
  const { kept: toUpsert, skipped } = filterExisting(kept, await fetchExistingDishes());
  if (skipped.length) {
    console.log(
      `dishes: ${skipped.length} rows skipped — this database already holds that name under another id`,
    );
  }
  await upsert("restaurants", restaurants);
  await upsert("dishes", toUpsert);
  console.log("seed complete");
}

const invokedDirectly =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) await main();
