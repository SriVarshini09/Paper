import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { createEditProposal } from "@/lib/ai/actions";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;
type P = { id: string };

const Schema = z.object({
  action: z.enum(["grammar", "rewrite", "shorten", "draft", "fix_error", "equation", "caption"]),
  filePath: z.string().min(1),
  range: z.object({ startLine: z.number().int().min(1), endLine: z.number().int().min(1) }).optional(),
  insertAfterLine: z.number().int().min(0).optional(),
  instruction: z.string().max(4000).optional(),
  section: z.string().max(200).optional(),
  diagnostic: z.object({ message: z.string().max(2000), line: z.number().int().min(1), log: z.string().max(20000).optional() }).optional(),
  image: z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]), base64: z.string().max(7_000_000) }).optional(),
  targetWords: z.number().int().min(10).max(5000).optional(),
});

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  limit("ai", user.id);
  const body = await parseJson(req, Schema);
  const proposal = await createEditProposal({ project, userId: user.id, ...body });
  return json({ proposal }, 201);
});
