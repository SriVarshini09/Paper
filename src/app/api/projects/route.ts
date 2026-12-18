import { z } from "zod";
import { json, parseJson, requireUser, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { createProject, projectSummary } from "@/lib/services/projects";
import { VENUE_IDS } from "@/lib/venues";

export const runtime = "nodejs";

export const GET = route(async () => {
  const user = await requireUser();
  const [owned, shared] = await Promise.all([
    prisma.project.findMany({ where: { ownerId: user.id }, orderBy: { updatedAt: "desc" } }),
    prisma.projectMember.findMany({ where: { userId: user.id }, include: { project: true }, orderBy: { createdAt: "desc" } }),
  ]);
  return json({
    projects: [...owned.map((p) => projectSummary(p, "OWNER")), ...shared.map((m) => projectSummary(m.project, m.role))],
  });
});

const CreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  venueId: z.string().refine((v) => VENUE_IDS.includes(v), "Unknown venue"),
  engine: z.enum(["latex", "typst"]).default("latex"),
  blind: z.boolean().optional(),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await parseJson(req, CreateSchema);
  const project = await createProject(user, body);
  return json({ project: projectSummary(project, "OWNER") }, 201);
});
