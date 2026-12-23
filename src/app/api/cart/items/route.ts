import { resolveProfile } from "@/lib/auth";
import { z } from "zod";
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

// PATCH /api/cart/items { dish_id, qty } — set quantity (0 removes).
const SetQtyInput = z.object({ dish_id: z.string().min(1), qty: z.number().int().min(0).max(50) });
export async function PATCH(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const input = SetQtyInput.parse(await req.json());
    const cart = await getService().setCartItemQty(profile, input.dish_id, input.qty);
    return ok({ cart });
  } catch (err) {
    return fail(err);
  }
}
