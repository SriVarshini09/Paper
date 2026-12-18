import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { decideProposal, toProposalView } from "@/lib/ai/actions";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
type P = { id: string; pid: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id, pid } = await params;
  await requireProject(id);
  const row = await prisma.aiProposal.findFirst({ where: { id: pid, projectId: id } });
  if (!row) throw new HttpError(404, "Proposal not found", "not_found");
  return json({ proposal: toProposalView(row) });
});

const DecideSchema = z.object({ acceptedHunkIds: z.array(z.string()).max(2000) });

/** Accept / reject per hunk. Accepting none = reject. */
export const POST = route<P>(async (req, { params }) => {
  const { id, pid } = await params;
  const { user } = await requireProject(id, "EDITOR");
  const { acceptedHunkIds } = await parseJson(req, DecideSchema);
  const result = await decideProposal({ proposalId: pid, projectId: id, userId: user.id, acceptedHunkIds });
  return json(result);
});
