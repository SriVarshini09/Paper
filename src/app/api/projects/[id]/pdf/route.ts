import { HttpError, requireProject, route } from "@/lib/api";
import { getCompiledPdf } from "@/lib/compile";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const pdf = await getCompiledPdf(id);
  if (!pdf) throw new HttpError(404, "Not compiled yet", "not_compiled");
  return new Response(Buffer.from(pdf), {
    headers: { "content-type": "application/pdf", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
});
