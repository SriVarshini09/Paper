import type { Prisma, Project } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { toProposalView, type ProposalView } from "@/lib/ai/actions";
import { prisma } from "@/lib/db";
import { computeHunks } from "@/lib/diff/hunks";
import { rulebookFor } from "@/lib/projects";
import { autoFormatLatex, autoFormatTypst } from "@/lib/venues/autoformat";
import { createSnapshot } from "./projects";

/**
 * Re-targets the manuscript to the project's current venue. Takes a snapshot first and returns a
 * reviewable diff (nothing is written until the author accepts it).
 */
export async function proposeAutoFormat(project: Project, userId: string): Promise<{ proposal: ProposalView; warnings: string[] }> {
  const main = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: project.id, path: project.mainFile } } });
  if (!main || main.content === null) throw new HttpError(400, "Main file not found", "no_main");
  const rb = rulebookFor(project);
  let result;
  try {
    result = project.engine === "typst" ? autoFormatTypst(main.content, rb, project.blindMode, project.title) : autoFormatLatex(main.content, rb, project.blindMode);
  } catch (err) {
    throw new HttpError(422, (err as Error).message, "autoformat_failed");
  }
  await createSnapshot(project.id, userId, `Before auto-format to ${rb.shortName}`);
  const extraFiles = Object.entries(result.extraFiles).map(([path, content]) => ({ path, content, mimeType: path.endsWith(".typ") ? "text/x-typst" : "text/plain" }));
  if (project.engine === "latex" && rb.latex.engine !== project.latexEngine) {
    await prisma.project.update({ where: { id: project.id }, data: { latexEngine: rb.latex.engine } });
    result.warnings.push(`Compiler switched to ${rb.latex.engine} as required by the ${rb.shortName} template.`);
  }
  const hunks = computeHunks(main.content, result.main);
  const row = await prisma.aiProposal.create({
    data: {
      projectId: project.id,
      userId,
      filePath: project.mainFile,
      baseVersion: main.version,
      actionType: "autoformat",
      section: `Auto-format → ${rb.shortName}`,
      instruction: `Auto-format to ${rb.name}`,
      provider: "paperforge",
      model: "deterministic",
      originalText: main.content,
      proposedText: result.main,
      hunks: hunks as unknown as Prisma.InputJsonValue,
      warnings: result.warnings,
      citationsUsed: [],
      extraFiles: extraFiles as unknown as Prisma.InputJsonValue,
    },
  });
  return { proposal: toProposalView(row), warnings: result.warnings };
}
