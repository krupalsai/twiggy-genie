// MCP-only auth resolution.
//
// Claude.ai's "Add custom connector" UI accepts only a server URL (plus
// optional OAuth client id/secret) — there is no field for a Bearer token,
// so a judge connecting with just the URL could never authenticate. So:
//   - NO Authorization header  -> fixed shared DEMO profile (below), so the
//     URL alone connects and every guardrail still applies.
//   - A supplied header        -> resolved exactly as before (eval token or
//     Supabase session, via auth.ts resolveProfile); an invalid supplied
//     token still fails 401, a valid one keeps its personal profile.
// REST and the Genie agent do NOT use this: they still require a token.
//
// SDK/DB-free (type-only imports) so unit tests exercise this exact code
// under plain `node --test`; the token resolver is injected by the route.

import type { Repository } from "./repository.ts";
import type { Profile } from "./types.ts";

/** Fixed demo identity for URL-only MCP connections. The id is a real UUID
 *  (profiles.id is uuid) and the row is created on first use so cart /
 *  preview / order foreign keys hold. Shared by all no-auth connectors:
 *  one demo cart — fine for a demo, never a real customer. */
export const DEMO_MCP_PROFILE: Profile = {
  id: "00000000-0000-4000-8000-000000000001",
  email: null,
  name: "Demo User (no-auth MCP connector)",
  address: null,
  city: "Bengaluru",
  lat: null,
  lng: null,
  diet: "veg",
  allergens: ["peanut"],
  budget_inr: 400,
  is_eval: true,
};

export function isDemoMcpProfile(profile: Profile): boolean {
  return profile.id === DEMO_MCP_PROFILE.id;
}

async function ensureDemoProfile(repo: Repository): Promise<Profile> {
  const demo: Profile = {
    ...DEMO_MCP_PROFILE,
    allergens: [...DEMO_MCP_PROFILE.allergens],
  };
  if (await repo.getProfile(demo.id)) return demo;
  try {
    await repo.createProfile(demo);
  } catch (err) {
    // Concurrent first connections race to insert the same row; the loser
    // sees a duplicate-key error and just uses the row the winner created.
    if (!(await repo.getProfile(demo.id))) throw err;
  }
  return demo;
}

/**
 * Resolve the profile for one /mcp request.
 * Missing/empty Authorization header -> demo profile.
 * Any supplied header -> `resolveTokenProfile` (auth.ts resolveProfile),
 * which throws TwiggyError UNAUTHORIZED (401) for an invalid token.
 */
export async function resolveMcpProfile(
  repo: Repository,
  authorizationHeader: string | null,
  resolveTokenProfile: (header: string) => Promise<Profile>,
): Promise<Profile> {
  if (!authorizationHeader || authorizationHeader.trim() === "") {
    return ensureDemoProfile(repo);
  }
  return resolveTokenProfile(authorizationHeader);
}
