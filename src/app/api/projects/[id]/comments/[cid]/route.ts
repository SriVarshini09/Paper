import { z } from "zod";
import { HttpError, json, parseJson, requireProject, roleAtLeast, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string; cid: string };

const Schema = z.object({ body: z.string().trim().min(1).max(10000).optional(), resolved: z.boolean().optional() });

export const PATCH = route<P>(async (req, { params }) => {
  const { id, cid } = await params;
  const { role, user } = await requireProject(id, "COMMENTER");
  const comment = await prisma.comment.findFirst({ where: { id: cid, projectId: id } });
  if (!comment) throw new HttpError(404, "Comment not found", "not_found");
  const body = await parseJson(req, Schema);
  if (body.body !== undefined && comment.userId !== user.id) throw new HttpError(403, "You can only edit your own comments", "forbidden");
  if (body.resolved !== undefined && comment.userId !== user.id && !roleAtLeast(role, "EDITOR")) throw new HttpError(403, "Editors resolve threads", "forbidden");
  const updated = await prisma.comment.update({ where: { id: cid }, data: body });
  return json({ comment: updated });
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { id, cid } = await params;
  const { role, user } = await requireProject(id, "COMMENTER");
  const comment = await prisma.comment.findFirst({ where: { id: cid, projectId: id } });
  if (!comment) throw new HttpError(404, "Comment not found", "not_found");
  if (comment.userId !== user.id && role !== "OWNER") throw new HttpError(403, "You can only delete your own comments", "forbidden");
  await prisma.comment.deleteMany({ where: { projectId: id, OR: [{ id: cid }, { parentId: cid }] } });
  return json({ ok: true });
});
