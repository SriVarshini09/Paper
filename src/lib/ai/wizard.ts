import type { Prisma, Project } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { generateCiteKey } from "@/lib/citations/bibtex";
import { searchLiterature } from "@/lib/citations";
import type { PaperRecord } from "@/lib/citations/types";
import { analyzeProject } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { computeHunks } from "@/lib/diff/hunks";
import { citationLibrary, loadFiles, rulebookFor, textFileMap } from "@/lib/projects";
import { guardOutput, toProposalView, withCredits, type ProposalView } from "./actions";
import { getProviderForUser } from "./index";
import { baseSystem, extractTag, libraryBlock, manuscriptContext, stripFences, type LibraryEntry } from "./prompts";

export interface WizardInput {
  project: Project;
  userId: string;
  topic: string;
  notes?: string;
  /** CSV/JSON experiment data (first rows are summarised for the model). */
  data?: string;
  sources?: ("openalex" | "arxiv" | "crossref" | "semanticscholar")[];
}

export interface WizardResult {
  gapSummary: string;
  outline: string;
  papers: { key: string; title: string; year?: number; doi?: string; url?: string; source: string }[];
  proposal: ProposalView;
}

function insertionLine(engine: "latex" | "typst", main: string): number {
  const lines = main.split("\n");
  const re = engine === "latex" ? /\\(bibliographystyle|bibliography|printbibliography|begin\{thebibliography\}|end\{document\})/ : /#bibliography\(/;
  const idx = lines.findIndex((l) => re.test(l) && !l.trim().startsWith(engine === "latex" ? "%" : "//"));
  return idx >= 0 ? idx : lines.length;
}

/** Guided A-to-Z drafting: real literature → gap summary → outline → section drafts (as a reviewable diff). */
export async function runWizard(input: WizardInput): Promise<WizardResult> {
  const { project, userId } = input;
  const topic = input.topic.trim();
  if (topic.length < 4) throw new HttpError(400, "Describe your topic in a few words", "topic_required");

  const files = await loadFiles(project.id);
  const textFiles = textFileMap(files);
  const mainFile = files.find((f) => f.path === project.mainFile);
  if (!mainFile || mainFile.content === null) throw new HttpError(400, "Main file not found", "no_main");
  const rulebook = rulebookFor(project);
  const { entries: existing, keys: existingKeys } = await citationLibrary(project.id, textFiles);

  // 1. Retrieve real literature live (never from the model).
  const { results } = await searchLiterature(topic, input.sources ?? ["openalex", "arxiv", "crossref"], { limit: 8 });
  const papers = results.filter((r) => r.title && r.authors.length).slice(0, 14);
  const taken = new Set(existingKeys);
  const keyed = papers.map((r) => {
    const citeKey = generateCiteKey(r, taken);
    taken.add(citeKey);
    return { ...r, citeKey };
  });
  const sessionLibrary: LibraryEntry[] = [
    ...existing,
    ...keyed.map((r) => ({
      key: r.citeKey,
      title: r.title,
      year: r.year,
      authors: r.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)),
      doi: r.doi,
      url: r.url,
    })),
  ];
  const abstracts = keyed
    .map((r) => `[${r.citeKey}] ${r.title} (${r.year ?? "n.d."}). ${r.abstract ? r.abstract.slice(0, 1200) : "(no abstract available)"}`)
    .join("\n\n");

  // 2. Ask the model for gap summary + outline + draft, constrained to those sources.
  const provider = await getProviderForUser(userId);
  const engine = project.engine;
  const dataBlock = input.data ? `\nEXPERIMENT DATA (verbatim, first rows):\n${input.data.split("\n").slice(0, 60).join("\n")}\n` : "";
  const system = baseSystem(engine, rulebook, "wizard");
  const user = `Topic: ${topic}
Author's notes:
${input.notes?.trim() || "(none)"}
${dataBlock}
Retrieved literature (abstracts are from the APIs; these are the only new sources you may cite):
${abstracts || "(no papers found)"}

Produce three parts:
<gap>A 150–250 word literature-gap summary grounded ONLY in the retrieved abstracts and library, with citations.</gap>
<outline>A numbered section outline for a ${rulebook.shortName} paper on this topic, with 1–2 sentence purpose per section.</outline>
<draft>${engine === "latex" ? "LaTeX" : "Typst"} body text for the Introduction and Related Work sections (complete prose with citations), followed by Methodology, Experiments, Results, Limitations and Conclusion sections containing only what the notes/data support plus clearly marked [TODO] placeholders. Never invent results.</draft>`;

  const { result: response, charged } = await withCredits(userId, "wizard", provider, () =>
    provider.complete({
      system,
      context: `${manuscriptContext([{ path: project.mainFile, content: mainFile.content! }], [])}\n\n${libraryBlock(sessionLibrary)}`,
      messages: [{ role: "user", content: user }],
      effort: "high",
      maxTokens: 32000,
    }),
  );

  const allowed = new Set(sessionLibrary.map((e) => e.key));
  const model = analyzeProject({ engine, main: project.mainFile, files: textFiles });
  const labels = new Set(model.labels.map((l) => l.key));
  const gap = guardOutput(stripFences(extractTag(response.text, "gap") ?? ""), engine, allowed, labels, sessionLibrary);
  const draftRaw = stripFences(extractTag(response.text, "draft") ?? "");
  if (!draftRaw.trim()) throw new HttpError(502, "The AI did not return a draft. Please try again.", "empty_draft");
  const draft = guardOutput(draftRaw, engine, allowed, labels, sessionLibrary);

  const at = insertionLine(engine, mainFile.content);
  const lines = mainFile.content.split("\n");
  lines.splice(at, 0, "", ...draft.text.split("\n"), "");
  const proposed = lines.join("\n");
  const hunks = computeHunks(mainFile.content, proposed);
  const usedNew = keyed.filter((r) => draft.citationsUsed.some((c) => c.key === r.citeKey));

  const row = await prisma.aiProposal.create({
    data: {
      projectId: project.id,
      userId,
      filePath: project.mainFile,
      baseVersion: mainFile.version,
      actionType: "draft",
      section: "Paper wizard",
      instruction: `Wizard: ${topic}`.slice(0, 4000),
      provider: provider.name,
      model: response.model,
      originalText: mainFile.content,
      proposedText: proposed,
      hunks: hunks as unknown as Prisma.InputJsonValue,
      warnings: [...draft.warnings, ...(usedNew.length ? [`Accepting adds ${usedNew.length} verified reference(s) to your library and .bib file.`] : [])],
      citationsUsed: draft.citationsUsed as unknown as Prisma.InputJsonValue,
      newCitations: usedNew as unknown as Prisma.InputJsonValue,
      creditsCharged: charged,
    },
  });

  return {
    gapSummary: gap.text,
    outline: stripFences(extractTag(response.text, "outline") ?? ""),
    papers: keyed.map((r: PaperRecord & { citeKey: string }) => ({ key: r.citeKey, title: r.title, year: r.year, doi: r.doi, url: r.url, source: r.source })),
    proposal: toProposalView(row),
  };
}
