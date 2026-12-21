import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

// GET /api/orders/:id — track (simulator advances status by elapsed time).
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const { id } = await params;
    return ok({ order: await getService().trackOrder(profile, id) });
  } catch (err) {
    return fail(err);
  }
}
