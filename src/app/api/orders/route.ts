import { resolveProfile } from "@/lib/auth";
import { PlaceOrderInput } from "@/lib/contract";
import { requireUserConfirmation } from "@/lib/guardrails";
import { fail, getRepo, getService, ok } from "@/lib/http";

// POST /api/orders { confirmation_id, user_confirmed: true, reconfirmed? } — place order.
// GET /api/orders — my orders.
export async function POST(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const input = PlaceOrderInput.parse(await req.json());
    requireUserConfirmation(input.user_confirmed);
    const order = await getService().placeOrder(profile, input.confirmation_id, {
      reconfirmed: input.reconfirmed,
    });
    return ok({ order }, 201);
  } catch (err) {
    return fail(err);
  }
}

export async function GET(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    return ok({ orders: await getService().listOrders(profile) });
  } catch (err) {
    return fail(err);
  }
}
