import type { Prisma, Project } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { createToolProposal, toProposalView, type ProposalView } from "@/lib/ai/actions";
import { prisma } from "@/lib/db";
import { computeHunks } from "@/lib/diff/hunks";
import { rulebookFor } from "@/lib/projects";
import { disclosureInsertLine, disclosureMarkup, generateDisclosure, type DisclosureStatement } from "@/lib/tools/disclosure";
import {
  chartToPgfplots,
  chartToSvg,
  chartToTypst,
  DataParseError,
  ensureLatexPackages,
  parseData,
  slugLabel,
  tableToLatex,
  tableToTypst,
  type ChartOptions,
  type TableOptions,
} from "@/lib/tools/tables";

export interface DataToolInput {
  project: Project;
  userId: string;
  filePath: string;
  insertAfterLine: number;
  data: string;
  kind: "table" | "chart";
  table?: TableOptions;
  chart?: ChartOptions;
}

/** CSV/JSON → table or chart, inserted as a reviewable diff (values copied verbatim from the data). */
export async function proposeDataInsert(input: DataToolInput): Promise<ProposalView> {
  const { project } = input;
  let parsed;
  try {
    parsed = parseData(input.data);
  } catch (err) {
    if (err instanceof DataParseError) throw new HttpError(400, err.message, "bad_data");
    throw err;
  }
  const notes: string[] = [];
  let text: string;
  const extraFiles: { path: string; content: string; mimeType: string }[] = [];
  try {
    if (input.kind === "table") {
      text = project.engine === "latex" ? tableToLatex(parsed, input.table) : tableToTypst(parsed, input.table);
    } else {
      const opts: ChartOptions = input.chart ?? { kind: "bar" };
      if (project.engine === "latex") {
        text = chartToPgfplots(parsed, opts);
      } else {
        const label = opts.label ?? `fig:${slugLabel(opts.caption ?? "chart", "chart")}`;
        const svgPath = `figures/${label.replace(/^fig:/, "")}-${Date.now().toString(36)}.svg`;
        extraFiles.push({ path: svgPath, content: chartToSvg(parsed, opts), mimeType: "image/svg+xml" });
        text = chartToTypst(svgPath, opts, label);
        notes.push(`Accepting also creates ${svgPath}.`);
      }
    }
  } catch (err) {
    if (err instanceof DataParseError) throw new HttpError(400, err.message, "bad_data");
    throw err;
  }

  // LaTeX packages: add to the preamble when inserting into the main file, otherwise tell the author.
  if (project.engine === "latex") {
    const needed = [
      ...(input.kind === "table" ? [{ name: "booktabs" }] : [{ name: "pgfplots", extra: "\\pgfplotsset{compat=1.18}" }]),
      ...(text.includes("\\resizebox") ? [{ name: "graphicx" }] : []),
    ];
    if (input.filePath === project.mainFile) {
      const main = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: project.id, path: project.mainFile } } });
      if (main?.content) {
        const ensured = ensureLatexPackages(main.content, needed);
        if (ensured && ensured.added.length) {
          const begin = main.content.split("\n").findIndex((l) => l.includes("\\begin{document}"));
          const addedLines = ensured.text.split("\n").length - main.content.split("\n").length;
          const insertAfter = input.insertAfterLine > begin ? input.insertAfterLine + addedLines : input.insertAfterLine;
          const lines = ensured.text.split("\n");
          lines.splice(Math.min(insertAfter, lines.length), 0, ...text.split("\n"));
          const proposed = lines.join("\n");
          const row = await prisma.aiProposal.create({
            data: {
              projectId: project.id,
              userId: input.userId,
              filePath: project.mainFile,
              baseVersion: main.version,
              actionType: input.kind,
              provider: "paperforge",
              model: "deterministic",
              originalText: main.content,
              proposedText: proposed,
              hunks: computeHunks(main.content, proposed) as unknown as Prisma.InputJsonValue,
              warnings: [`Adds \\usepackage{${ensured.added.join(",")}} to the preamble.`, ...notes],
              citationsUsed: [],
            },
          });
          return toProposalView(row);
        }
      }
    } else {
      notes.push(`Make sure your preamble loads: ${needed.map((n) => n.name).join(", ")}.`);
    }
  }
  return createToolProposal({
    project,
    userId: input.userId,
    filePath: input.filePath,
    insertAfterLine: input.insertAfterLine,
    text,
    actionType: input.kind,
    extraFiles: extraFiles.length ? extraFiles : undefined,
    note: notes.join(" ") || undefined,
  });
}

export async function disclosureFor(project: Project): Promise<DisclosureStatement> {
  const entries = await prisma.aiAuditLog.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } });
  return generateDisclosure(rulebookFor(project), entries);
}

export async function proposeDisclosure(project: Project, userId: string): Promise<{ statement: DisclosureStatement; proposal: ProposalView }> {
  const statement = await disclosureFor(project);
  const main = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: project.id, path: project.mainFile } } });
  if (!main?.content) throw new HttpError(400, "Main file not found", "no_main");
  const at = disclosureInsertLine(project.engine, main.content, statement.publisher);
  const proposal = await createToolProposal({
    project,
    userId,
    filePath: project.mainFile,
    insertAfterLine: at,
    text: `\n${disclosureMarkup(statement, project.engine)}\n`,
    actionType: "disclosure",
    note: `Placement required by the venue: ${statement.placement}`,
  });
  return { statement, proposal };
}
