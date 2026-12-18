import { z } from "zod";
import { json, parseJson, requireProject, route } from "@/lib/api";
import { runPeerReview } from "@/lib/ai/review";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 300;
type P = { id: string };

const Schema = z.object({ focus: z.string().max(1000).optional() });

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "COMMENTER");
  limit("ai", user.id);
  const { focus } = await parseJson(req, Schema);
  const review = await runPeerReview(project, user.id, focus);
  return json({ review });
});
