import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { proposeDataInsert } from "@/lib/services/tools";

export const runtime = "nodejs";
type P = { id: string };

const Schema = z.object({
  filePath: z.string().min(1),
  insertAfterLine: z.number().int().min(0),
  data: z.string().min(1).max(500_000),
  kind: z.enum(["table", "chart"]),
  table: z.object({ caption: z.string().max(500).optional(), label: z.string().max(80).regex(/^[\w:.-]+$/).optional(), highlight: z.enum(["max", "min", "none"]).optional(), wide: z.boolean().optional() }).optional(),
  chart: z
    .object({
      kind: z.enum(["bar", "line", "scatter"]),
      x: z.string().optional(),
      y: z.array(z.string()).optional(),
      caption: z.string().max(500).optional(),
      label: z.string().max(80).regex(/^[\w:.-]+$/).optional(),
      xLabel: z.string().max(120).optional(),
      yLabel: z.string().max(120).optional(),
    })
    .optional(),
});

/** CSV/JSON → publication table or chart (deterministic, no AI credits). */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  const body = await parseJson(req, Schema);
  const proposal = await proposeDataInsert({ project, userId: user.id, ...body });
  return json({ proposal }, 201);
});
