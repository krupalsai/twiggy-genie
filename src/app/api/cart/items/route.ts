import { resolveProfile } from "@/lib/auth";
import { AddToCartInput } from "@/lib/contract";
import { fail, getRepo, getService, ok } from "@/lib/http";

// POST /api/cart/items { dish_id, qty?, replace_cart? }
// Guardrails (allergen/diet/closed) enforced in CommerceService.
export async function POST(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const input = AddToCartInput.parse(await req.json());
    const cart = await getService().addToCart(profile, input.dish_id, input.qty, {
      replace_cart: input.replace_cart,
    });
    return ok({ cart });
  } catch (err) {
    return fail(err);
  }
}
