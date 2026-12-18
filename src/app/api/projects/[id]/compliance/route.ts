import { json, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { projectCompliance } from "@/lib/services/compliance";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { project } = await requireProject(id);
  const result = await projectCompliance(project);
  return json({ compliance: result });
});

/** Saves the current result as a compliance report (history). */
export const POST = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { project } = await requireProject(id, "EDITOR");
  const result = await projectCompliance(project);
  const report = await prisma.complianceReport.create({
    data: { projectId: id, venueId: result.venueId, score: result.score, verdict: result.verdict, checksJson: result as object },
  });
  return json({ reportId: report.id, compliance: result }, 201);
});
