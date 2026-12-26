import assert from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
// @ts-ignore plain .mjs seeder, no types
import { normDishName, dedupeDishes, filterExisting } from "../scripts/seed.mjs";

type Dish = { id: string; restaurant_id: string; name: string };

const dishes: Dish[] = JSON.parse(
  readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8"),
);

function keyOf(row: Dish): string {
  return `${row.restaurant_id}|${normDishName(row.name)}`;
}

function duplicateGroups(rows: Dish[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const ids = groups.get(key) ?? [];
    ids.push(row.id);
    groups.set(key, ids);
  }
  for (const [key, ids] of groups) if (ids.length === 1) groups.delete(key);
  return groups;
}

test("the dataset really does carry the duplicates migration 0010 removed", () => {
  assert.equal(dishes.length, 3084);
  const groups = duplicateGroups(dishes);
  assert.equal(groups.size, 739);
  let surplus = 0;
  for (const ids of groups.values()) surplus += ids.length - 1;
  assert.equal(surplus, 882);
});

test("a fresh seed inserts no two dishes with the same name in one restaurant", () => {
  const { kept, dropped } = dedupeDishes(dishes);
  assert.equal(kept.length, 2202);
  assert.equal(dropped.length, 882);
  assert.deepEqual(duplicateGroups(kept), new Map());
  assert.equal(new Set(kept.map((row) => row.id)).size, kept.length);
});

test("the keeper is the lowest id in its group and every other field is untouched", () => {
  const { kept } = dedupeDishes(dishes);
  const lowest = new Map<string, string>();
  for (const row of dishes) {
    const key = keyOf(row);
    const held = lowest.get(key);
    if (held === undefined || row.id < held) lowest.set(key, row.id);
  }
  const byId = new Map(dishes.map((row) => [row.id, row]));
  for (const row of kept) {
    assert.equal(row.id, lowest.get(keyOf(row)), `keeper for ${keyOf(row)}`);
    assert.deepEqual(row, byId.get(row.id), `${row.id} must be the dataset row unchanged`);
  }
});

test("seeding a database that kept another id for a name adds no duplicate", () => {
  // Post-migration state: 0010 keeps an order-referenced row over the lowest id.
  const { kept, dropped } = dedupeDishes(dishes);
  const keptInstead = dropped[0];
  const seedRow = kept.find((row) => keyOf(row) === keyOf(keptInstead));
  assert.ok(seedRow, "every dropped dish must have a keeper in the seed");
  const existing = kept.map((row) =>
    row.id === seedRow.id ? { id: keptInstead.id, restaurant_id: row.restaurant_id, name: row.name } : { id: row.id, restaurant_id: row.restaurant_id, name: row.name },
  );

  const { kept: toUpsert, skipped } = filterExisting(kept, existing);
  assert.deepEqual(skipped.map((row) => row.id), [seedRow.id]);
  assert.equal(toUpsert.length, kept.length - 1);
  // Upsert on id: the table keeps its rows and gains the seed rows it does not hold.
  const table = new Map(existing.map((row) => [row.id, row]));
  for (const row of toUpsert) table.set(row.id, row);
  assert.equal(table.size, kept.length);
  assert.deepEqual(duplicateGroups([...table.values()]), new Map());
});

test("names differing only by case or surrounding space are one dish", () => {
  assert.equal(normDishName("  Rava Upma "), normDishName("rava upma"));
  const rows: Dish[] = [
    { id: "D0002", restaurant_id: "R001", name: "Rava Upma" },
    { id: "D0001", restaurant_id: "R001", name: "  rava upma " },
    { id: "D0003", restaurant_id: "R002", name: "Rava Upma" },
  ];
  const { kept, dropped } = dedupeDishes(rows);
  assert.deepEqual(kept.map((row) => row.id), ["D0001", "D0003"]);
  assert.deepEqual(dropped.map((row) => row.id), ["D0002"]);
});

test("dedupe is idempotent, so a second seed pass changes nothing", () => {
  const once = dedupeDishes(dishes).kept;
  const twice = dedupeDishes(once);
  assert.equal(twice.kept.length, once.length);
  assert.equal(twice.dropped.length, 0);
});
