import { json, requireProject, route } from "@/lib/api";
import { compileProject } from "@/lib/compile";
import { prisma } from "@/lib/db";
import { limit } from "@/lib/ratelimit";
import { projectCompliance } from "@/lib/services/compliance";

export const runtime = "nodejs";
export const maxDuration = 180;
type P = { id: string };

export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { user } = await requireProject(id, "COMMENTER");
  limit("compile", user.id);
  const url = new URL(req.url);
  const project = await prisma.project.findUniqueOrThrow({ where: { id } });
  const outcome = await compileProject(project, { preferService: url.searchParams.get("full") === "1" });
  const updated = await prisma.project.findUniqueOrThrow({ where: { id } });
  const compliance = await projectCompliance(updated);
  return json({
    ok: outcome.ok,
    at: outcome.at,
    engine: outcome.engine,
    durationMs: outcome.durationMs,
    pages: outcome.pages ?? outcome.stats?.pages,
    stats: outcome.stats,
    diagnostics: outcome.diagnostics,
    log: outcome.log?.slice(-20000),
    timedOut: outcome.timedOut ?? false,
    hasPdf: !!outcome.pdf,
    compliance,
  });
});
