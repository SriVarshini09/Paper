import { json, requireProject, route } from "@/lib/api";
import { toProposalView } from "@/lib/ai/actions";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const status = new URL(req.url).searchParams.get("status") ?? "pending";
  const rows = await prisma.aiProposal.findMany({ where: { projectId: id, status }, orderBy: { createdAt: "desc" }, take: 50 });
  return json({ proposals: rows.map(toProposalView) });
});
