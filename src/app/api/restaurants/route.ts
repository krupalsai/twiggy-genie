import { resolveProfile } from "@/lib/auth";
import { SearchRestaurantsInput } from "@/lib/contract";
import { fail, getRepo, getService, ok } from "@/lib/http";

// GET /api/restaurants?city=&cuisine=&query=&min_rating=&max_price_band=&max_eta_minutes=&open_only=&limit=
export async function GET(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const filters = SearchRestaurantsInput.parse({
      ...params,
      min_rating: params.min_rating ? Number(params.min_rating) : undefined,
      max_price_band: params.max_price_band ? Number(params.max_price_band) : undefined,
      max_eta_minutes: params.max_eta_minutes
        ? Number(params.max_eta_minutes)
        : undefined,
      open_only: params.open_only ? params.open_only !== "false" : undefined,
      limit: params.limit ? Number(params.limit) : undefined,
    });
    return ok({
      restaurants: await getService().searchRestaurants(profile, {
        ...filters,
        include_menus: params.include_menus === "1",
      }),
    });
  } catch (err) {
    return fail(err);
  }
}
