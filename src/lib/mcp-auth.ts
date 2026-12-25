import type { Repository } from "./repository.ts";
import type { Profile } from "./types.ts";

// Stateless discovery has no cart. A successful initialize issues an opaque
// session credential backed by a fresh, expiring demo profile.
export const DEMO_MCP_PROFILE: Profile = {
  id: "discovery", name: "Demo", email: null, address: null,
  city: "Bengaluru", lat: null, lng: null, diet: "veg",
  allergens: ["peanut"], budget_inr: 400, is_eval: true,
};

export async function resolveMcpProfile(
  _repo: Repository,
  header: string | null,
  resolveTokenProfile: (header: string) => Promise<Profile>,
  sessionId?: string | null,
): Promise<Profile> {
  if (header?.trim()) return resolveTokenProfile(header);
  if (sessionId) return resolveTokenProfile("Bearer " + sessionId);
  return structuredClone(DEMO_MCP_PROFILE);
}
