import type { Project } from "@prisma/client";
import { checkCompliance, type CompileSummary, type ComplianceResult } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { loadFiles, rulebookFor, textFileMap } from "@/lib/projects";

export async function projectCompliance(project: Project): Promise<ComplianceResult> {
  const files = textFileMap(await loadFiles(project.id));
  const accepted = await prisma.aiAuditLog.count({ where: { projectId: project.id, accepted: true, provider: { not: "paperforge" }, actionType: { not: "review" } } });
  const { result } = checkCompliance({ engine: project.engine, main: project.mainFile, files }, rulebookFor(project), {
    blindMode: project.blindMode,
    compile: (project.lastCompile as CompileSummary | null) ?? null,
    acceptedAiEdits: accepted,
  });
  return result;
}
