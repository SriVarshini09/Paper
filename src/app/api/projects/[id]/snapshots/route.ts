import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { createSnapshot } from "@/lib/services/projects";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const snapshots = await prisma.snapshot.findMany({
    where: { projectId: id },
    orderBy: { createdAt: "desc" },
    select: { id: true, label: true, createdAt: true, user: { select: { name: true, email: true } } },
  });
  return json({ snapshots });
});

const Schema = z.object({ label: z.string().trim().min(1).max(200) });

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { user } = await requireProject(id, "EDITOR");
  const { label } = await parseJson(req, Schema);
  const snap = await createSnapshot(id, user.id, label);
  return json({ snapshot: { id: snap.id, label: snap.label, createdAt: snap.createdAt } }, 201);
});
