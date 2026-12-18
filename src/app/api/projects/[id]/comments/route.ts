import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const comments = await prisma.comment.findMany({
    where: { projectId: id },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { id: true, name: true, email: true, image: true } } },
  });
  return json({ comments });
});

const Schema = z
  .object({
    body: z.string().trim().min(1).max(10000),
    parentId: z.string().optional(),
    filePath: z.string().max(300).optional(),
    line: z.number().int().min(1).optional(),
    pdfPage: z.number().int().min(1).optional(),
    pdfX: z.number().min(0).max(1).optional(),
    pdfY: z.number().min(0).max(1).optional(),
  })
  .refine((c) => c.parentId || (c.filePath && c.line) || c.pdfPage, "A comment must reply to a thread or anchor to a source line or PDF location");

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { user } = await requireProject(id, "COMMENTER");
  const body = await parseJson(req, Schema);
  if (body.parentId) {
    const parent = await prisma.comment.findFirst({ where: { id: body.parentId, projectId: id } });
    if (!parent) throw new HttpError(404, "Thread not found", "not_found");
  }
  const comment = await prisma.comment.create({
    data: { projectId: id, userId: user.id, ...body },
    include: { user: { select: { id: true, name: true, email: true, image: true } } },
  });
  return json({ comment }, 201);
});
