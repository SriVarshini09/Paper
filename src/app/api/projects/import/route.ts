import { HttpError, json, requireUser, route } from "@/lib/api";
import { limit } from "@/lib/ratelimit";
import { importProjectZip, projectSummary } from "@/lib/services/projects";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_ZIP = 150 * 1024 * 1024;

/** 1-click import of an OpenAI Prism / Overleaf / arXiv source ZIP. */
export const POST = route(async (req) => {
  const user = await requireUser();
  limit("import", user.id);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Upload a .zip file in the 'file' field", "no_file");
  if (file.size > MAX_ZIP) throw new HttpError(413, "ZIP files are limited to 150 MB", "too_large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const title = typeof form?.get("title") === "string" ? String(form?.get("title")) : undefined;
  const venueId = typeof form?.get("venueId") === "string" ? String(form?.get("venueId")) : undefined;
  const { project, report } = await importProjectZip(user, bytes, { title, venueId });
  return json({ project: projectSummary(project, "OWNER"), report }, 201);
});
