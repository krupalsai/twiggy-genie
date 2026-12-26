// Discovery never owns a writable cart.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CommerceService } from "../src/lib/commerce.ts";
import { TwiggyError } from "../src/lib/errors.ts";
import {
  DEMO_MCP_PROFILE,
  resolveMcpProfile,
} from "../src/lib/mcp-auth.ts";
import { executeMcpTool } from "../src/lib/mcp-core.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import type { Dish, Profile, Restaurant } from "../src/lib/types.ts";

const restaurants: Restaurant[] = JSON.parse(
  readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8"),
);
const dishes: Dish[] = JSON.parse(
  readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8"),
);

const personal: Profile = {
  id: "personal-1", email: null, name: "Personal", address: null,
  city: "Hyderabad", lat: null, lng: null, diet: "nonveg",
  allergens: [], budget_inr: 900, is_eval: true,
};

// Mirrors resolveProfile: only the one good header resolves, anything else
// supplied is UNAUTHORIZED (401).
async function fakeResolveProfile(header: string): Promise<Profile> {
  if (header === "Bearer good-token") return personal;
  throw new TwiggyError("UNAUTHORIZED", "Invalid or expired token.");
}

test("no Authorization header → discovery profile without persistence", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  const profile = await resolveMcpProfile(repo, null, fakeResolveProfile);
  assert.equal(profile.id, DEMO_MCP_PROFILE.id);
  assert.equal(profile.diet, "veg");
  assert.deepEqual(profile.allergens, ["peanut"]);
  assert.equal(profile.city, "Bengaluru");
  assert.equal(profile.budget_inr, 400);
  assert.equal(await repo.getProfile(profile.id), null);
  const session = await resolveMcpProfile(repo, null, fakeResolveProfile, "good-token");
  assert.equal(session.id, personal.id);
});

test("no-auth demo profile can search restaurants via MCP dispatch", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  const profile = await resolveMcpProfile(repo, null, fakeResolveProfile);
  const svc = new CommerceService(repo, () => new Date("2026-12-26T12:00:00+05:30"));
  const search = await executeMcpTool(svc, profile, "search_restaurants", {});
  const list = search.restaurants as { city: string }[];
  assert.ok(list.length > 0);
  assert.ok(list.every((r) => r.city === "Bengaluru"));
});

test("invalid supplied token still 401, never falls back to demo", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  await assert.rejects(
    resolveMcpProfile(repo, "Bearer twg_not-a-real-token", fakeResolveProfile),
    (err: unknown) =>
      err instanceof TwiggyError &&
      err.code === "UNAUTHORIZED" &&
      err.httpStatus === 401,
  );
  // A bare "Bearer" with no token is supplied-but-invalid, not missing.
  await assert.rejects(
    resolveMcpProfile(repo, "Bearer", fakeResolveProfile),
    (err: unknown) => err instanceof TwiggyError && err.code === "UNAUTHORIZED",
  );
});

test("valid supplied token keeps the personal profile unchanged", async () => {
  const repo = new MemoryRepository({ restaurants, dishes });
  const profile = await resolveMcpProfile(
    repo,
    "Bearer good-token",
    fakeResolveProfile,
  );
  assert.deepEqual(profile, personal);
  assert.notEqual(profile.id, DEMO_MCP_PROFILE.id);
});
