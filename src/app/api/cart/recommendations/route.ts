import { z } from "zod";
import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

const input = z.object({
  messages: z.array(z.string().max(2000)).max(40).default([]),
  selection: z.object({
    dish_id: z.string().min(1),
    cart_version: z.string().min(1),
    total_inr: z.number().int().nonnegative(),
  }).optional(),
});

// POST without selection is read-only (chat context stays out of URLs).
// A selection is an explicit add, never an order placement or confirmation.
export async function POST(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const body = input.parse(await req.json());
    const service = getService();
    if (body.selection) return ok({ cart: await service.addRecommended(profile, body.messages, body.selection) });
    return ok(await service.recommendCart(profile, body.messages));
  } catch (error) {
    return fail(error);
  }
}
