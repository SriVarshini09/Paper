import { json, requireProject, route } from "@/lib/api";
import { limit } from "@/lib/ratelimit";
import { verifyLibrary } from "@/lib/services/citations";

export const runtime = "nodejs";
export const maxDuration = 120;
type P = { id: string };

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  limit("literature", user.id);
  const allowTitleSearch = new URL(req.url).searchParams.get("titles") === "1";
  const results = await verifyLibrary(project, { allowTitleSearch });
  return json({ results });
});
