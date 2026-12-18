import { json, requireProject, route } from "@/lib/api";
import { disclosureFor, proposeDisclosure } from "@/lib/services/tools";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { project } = await requireProject(id);
  return json({ statement: await disclosureFor(project) });
});

/** Inserts the publisher-specific AI disclosure statement as a reviewable diff. */
export const POST = route<P>(async (_req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  return json(await proposeDisclosure(project, user.id), 201);
});
