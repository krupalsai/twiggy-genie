import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

// GET /api/restaurants/:id/menu?safe_only=true&limit=25
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    const { id } = await params;
    const sp = new URL(req.url).searchParams;
    const menu = await getService().getMenu(profile, id, {
      safe_only: sp.get("safe_only") === "true",
      limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    });
    return ok(menu);
  } catch (err) {
    return fail(err);
  }
}
