// Auth resolution: one function for REST, MCP, and the agent endpoint.
// Bearer token is either an eval/MCP token (twg_..., hash lookup) or a
// Supabase Auth access token (web login). Returns the profile; the profile
// id from here is the ONLY identity the service layer trusts.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TwiggyError } from "./errors";
import type { Repository } from "./repository";
import { supabaseAdmin } from "./supabase-repo";
import type { Profile } from "./types";
import type { EvalTokenRequest } from "./contract";
import { normalizeAllergens, normalizeCity, normalizeDiet } from "./normalize";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** POST /api/eval/token core: fresh profile + opaque bearer token. */
export async function createEvalToken(
  repo: Repository,
  input: EvalTokenRequest,
): Promise<{ token: string; profile: Profile }> {
  const profile: Profile = {
    id: randomUUID(),
    email: null,
    name: input.name ?? "Eval User",
    address: input.address ?? null,
    city: normalizeCity(input.city),
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    diet: normalizeDiet(input.diet) ?? input.diet,
    allergens: normalizeAllergens(input.allergens),
    budget_inr: input.budget ?? input.budget_inr ?? null,
    is_eval: true,
  };
  await repo.createProfile(profile);
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await repo.saveTokenHash(
    profile.id,
    hashToken(token),
    new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
  );
  return { token, profile };
}

export async function resolveProfile(
  repo: Repository,
  authorizationHeader: string | null,
): Promise<Profile> {
  const token = authorizationHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    throw new TwiggyError(
      "UNAUTHORIZED",
      "Missing bearer token. Get one from POST /api/eval/token or log in.",
    );
  }
  if (token.startsWith("twg_")) {
    const profileId = await repo.findProfileIdByTokenHash(hashToken(token));
    const profile = profileId ? await repo.getProfile(profileId) : null;
    if (!profile) throw new TwiggyError("UNAUTHORIZED", "Invalid or expired token.");
    return profile;
  }
  // Supabase Auth access token (web login).
  const { data, error } = await supabaseAdmin().auth.getUser(token);
  if (error || !data.user) {
    throw new TwiggyError("UNAUTHORIZED", "Invalid or expired session.");
  }
  let profile = await repo.getProfileByAuthUserId(data.user.id);
  if (!profile) {
    profile = {
      id: data.user.id, // web profile id = auth uid (RLS policies rely on it)
      email: data.user.email ?? null,
      name: null,
      address: null,
      city: "Bengaluru",
      lat: null,
      lng: null,
      diet: "nonveg",
      allergens: [],
      budget_inr: null,
      is_eval: false,
    };
    await repo.createProfile(profile);
  }
  return profile;
}
