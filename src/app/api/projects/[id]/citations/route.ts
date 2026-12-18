import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { limit } from "@/lib/ratelimit";
import { addCitation } from "@/lib/services/citations";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const citations = await prisma.citation.findMany({ where: { projectId: id }, orderBy: { createdAt: "asc" } });
  return json({ citations });
});

const AddSchema = z.object({ identifier: z.string().trim().min(3).max(300) });

/** Insert Citation: the server resolves the identifier live; client-supplied metadata is never trusted. */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  limit("literature", user.id);
  const { identifier } = await parseJson(req, AddSchema);
  const added = await addCitation(project, identifier);
  const cite = project.engine === "typst" ? `@${added.key}` : `\\cite{${added.key}}`;
  return json({ ...added, insertText: cite }, added.alreadyPresent ? 200 : 201);
});
