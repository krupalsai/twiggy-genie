import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

// GET /api/cart — view cart. DELETE /api/cart — clear cart.
export async function GET(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    return ok({ cart: await getService().viewCart(profile) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    return ok({ cart: await getService().clearCart(profile) });
  } catch (err) {
    return fail(err);
  }
}
