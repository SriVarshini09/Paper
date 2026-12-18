import { HttpError, json, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string; key: string };

/** Removes a citation from the library table (the .bib entry is left for the author to delete). */
export const DELETE = route<P>(async (_req, { params }) => {
  const { id, key } = await params;
  await requireProject(id, "EDITOR");
  const res = await prisma.citation.deleteMany({ where: { projectId: id, citeKey: decodeURIComponent(key) } });
  if (!res.count) throw new HttpError(404, "Citation not found", "not_found");
  return json({ ok: true });
});
