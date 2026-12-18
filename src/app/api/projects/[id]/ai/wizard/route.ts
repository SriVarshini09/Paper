import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { runWizard } from "@/lib/ai/wizard";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;
type P = { id: string };

const Schema = z.object({
  topic: z.string().trim().min(4).max(500),
  notes: z.string().max(20000).optional(),
  data: z.string().max(200000).optional(),
  sources: z.array(z.enum(["openalex", "arxiv", "crossref", "semanticscholar"])).optional(),
});

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  limit("ai", user.id);
  const body = await parseJson(req, Schema);
  const result = await runWizard({ project, userId: user.id, ...body });
  return json(result, 201);
});
