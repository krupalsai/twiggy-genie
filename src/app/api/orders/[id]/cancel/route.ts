import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

// POST /api/orders/:id/cancel — only while PLACED or ACCEPTED.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const { id } = await params;
    return ok({ order: await getService().cancelOrder(profile, id) });
  } catch (err) {
    return fail(err);
  }
}
