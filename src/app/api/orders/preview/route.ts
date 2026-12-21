import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

// POST /api/orders/preview — snapshot the cart, return confirmation_id.
// place_order is impossible without this id (see CommerceService).
export async function POST(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    return ok({ preview: await getService().previewOrder(profile) });
  } catch (err) {
    return fail(err);
  }
}
