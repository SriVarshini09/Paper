import { json, requireProject, route } from "@/lib/api";
import { restoreSnapshot } from "@/lib/services/projects";

export const runtime = "nodejs";
type P = { id: string; sid: string };

/** Restore (a "Before restoring" snapshot is taken first, so restores are undoable). */
export const POST = route<P>(async (_req, { params }) => {
  const { id, sid } = await params;
  const { user } = await requireProject(id, "EDITOR");
  const snap = await restoreSnapshot(id, user.id, sid);
  return json({ restored: snap.id });
});
