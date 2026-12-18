import { z } from "zod";
import { HttpError, json, parseJson, requireProject, roleAtLeast, route } from "@/lib/api";
import { requireFeature } from "@/lib/billing/entitlements";
import { prisma } from "@/lib/db";
import { fileView, projectSummary } from "@/lib/services/projects";
import { getVenue, RulebookSchema } from "@/lib/venues";

export const runtime = "nodejs";

type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { project, role, user } = await requireProject(id);
  const [files, members, owner] = await Promise.all([
    prisma.projectFile.findMany({ where: { projectId: id }, orderBy: { path: "asc" } }),
    prisma.projectMember.findMany({ where: { projectId: id }, include: { user: { select: { id: true, name: true, email: true, image: true } } } }),
    prisma.user.findUnique({ where: { id: project.ownerId }, select: { id: true, name: true, email: true, image: true } }),
  ]);
  return json({
    project: {
      ...projectSummary(project, role),
      mainFile: project.mainFile,
      latexEngine: project.latexEngine,
      customRulebook: project.customRulebook,
      lastCompile: project.lastCompile,
      metadata: project.metadata,
    },
    files: files.map((f) => fileView(f)),
    people: [
      ...(owner ? [{ ...owner, role: "OWNER" as const }] : []),
      ...members.map((m) => ({ ...m.user, role: m.role, memberId: m.id })),
    ],
    me: { id: user.id, role },
  });
});

const PatchSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  venueId: z.string().optional(),
  customRulebook: z.unknown().optional(),
  blindMode: z.boolean().optional(),
  mainFile: z.string().optional(),
  latexEngine: z.enum(["pdflatex", "xelatex", "lualatex"]).optional(),
});

export const PATCH = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, role, user } = await requireProject(id, "EDITOR");
  const body = await parseJson(req, PatchSchema);
  const data: Record<string, unknown> = {};
  if (body.title !== undefined) data.title = body.title;
  if (body.blindMode !== undefined) data.blindMode = body.blindMode;
  if (body.latexEngine !== undefined) data.latexEngine = body.latexEngine;
  if (body.mainFile !== undefined) {
    const f = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: id, path: body.mainFile } } });
    if (!f || !/\.(tex|typ)$/.test(f.path)) throw new HttpError(400, "Main file must be an existing .tex or .typ file", "bad_main");
    data.mainFile = body.mainFile;
  }
  if (body.venueId !== undefined) {
    if (body.venueId === "custom") {
      await requireFeature(user.id, "customRulebooks");
      const rb = RulebookSchema.parse(body.customRulebook ?? project.customRulebook);
      data.customRulebook = { ...rb, id: "custom", family: "custom" };
    } else if (!getVenue(body.venueId)) {
      throw new HttpError(400, "Unknown venue", "unknown_venue");
    }
    data.venueId = body.venueId;
    const venue = body.venueId === "custom" ? null : getVenue(body.venueId);
    if (venue && body.blindMode === undefined) data.blindMode = venue.blindReview === "double";
  }
  const updated = await prisma.project.update({ where: { id }, data });
  return json({ project: projectSummary(updated, role) });
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { role } = await requireProject(id, "OWNER");
  if (!roleAtLeast(role, "OWNER")) throw new HttpError(403, "Only the owner can delete a project", "forbidden");
  await prisma.project.delete({ where: { id } });
  return json({ ok: true });
});
