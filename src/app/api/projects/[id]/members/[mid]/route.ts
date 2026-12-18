import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string; mid: string };

const Schema = z.object({ role: z.enum(["EDITOR", "COMMENTER"]) });

export const PATCH = route<P>(async (req, { params }) => {
  const { id, mid } = await params;
  await requireProject(id, "OWNER");
  const { role } = await parseJson(req, Schema);
  const res = await prisma.projectMember.updateMany({ where: { id: mid, projectId: id }, data: { role } });
  if (!res.count) {
    const inv = await prisma.projectInvite.updateMany({ where: { id: mid, projectId: id }, data: { role } });
    if (!inv.count) throw new HttpError(404, "Member not found", "not_found");
  }
  return json({ ok: true });
});

/** Owner removes anyone; members may remove themselves (leave). */
export const DELETE = route<P>(async (_req, { params }) => {
  const { id, mid } = await params;
  const { role, user } = await requireProject(id, "COMMENTER");
  const member = await prisma.projectMember.findFirst({ where: { id: mid, projectId: id } });
  if (member) {
    if (role !== "OWNER" && member.userId !== user.id) throw new HttpError(403, "Only the owner can remove collaborators", "forbidden");
    await prisma.projectMember.delete({ where: { id: member.id } });
    return json({ ok: true });
  }
  if (role !== "OWNER") throw new HttpError(403, "Only the owner can cancel invites", "forbidden");
  const inv = await prisma.projectInvite.deleteMany({ where: { id: mid, projectId: id } });
  if (!inv.count) throw new HttpError(404, "Member not found", "not_found");
  return json({ ok: true });
});
