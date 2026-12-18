import type { AiProposal, Prisma, Project } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { chargeCredits, getEntitlements, refundCredits } from "@/lib/billing/entitlements";
import { CREDIT_COSTS, type CreditAction } from "@/lib/billing/plans";
import { enforceCitationGuardrail, extractLatexCitations, extractTypstCitations, findUncitedAuthorYearClaims } from "@/lib/citations/guardrail";
import { toBibtex } from "@/lib/citations/bibtex";
import type { PaperRecord } from "@/lib/citations/types";
import { analyzeProject } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { applyHunks, computeHunks, replaceLineRange, sliceLines, StaleHunkError, type Hunk } from "@/lib/diff/hunks";
import { appendToBib, citationLibrary, loadFiles, rulebookFor, textFileMap, writeTextFile } from "@/lib/projects";
import { getProviderForUser } from "./index";
import { ACTION_INSTRUCTIONS, baseSystem, extractTag, manuscriptContext, stripFences, type LibraryEntry } from "./prompts";
import { AiRefusalError, AiUnavailableError, type AiProvider, type ContentPart } from "./types";

export type EditAction = "grammar" | "rewrite" | "shorten" | "draft" | "fix_error" | "equation" | "caption";

export interface EditRequest {
  project: Project;
  userId: string;
  action: EditAction;
  filePath: string;
  /** 1-based inclusive line range to replace (rewrite/grammar/shorten/fix_error). */
  range?: { startLine: number; endLine: number };
  /** Insert generated text after this 1-based line (draft/equation/caption). 0 = top of file. */
  insertAfterLine?: number;
  instruction?: string;
  section?: string;
  diagnostic?: { message: string; line: number; log?: string };
  image?: { mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string };
  targetWords?: number;
}

export interface ProposalView {
  id: string;
  filePath: string;
  actionType: string;
  status: string;
  model: string;
  provider: string;
  hunks: Hunk[];
  warnings: string[];
  citationsUsed: { key: string; title?: string; doi?: string | null; url?: string | null }[];
  creditsCharged: number;
  createdAt: string;
}

export function toProposalView(p: AiProposal): ProposalView {
  return {
    id: p.id,
    filePath: p.filePath,
    actionType: p.actionType,
    status: p.status,
    model: p.model,
    provider: p.provider,
    hunks: p.hunks as unknown as Hunk[],
    warnings: p.warnings as unknown as string[],
    citationsUsed: p.citationsUsed as unknown as ProposalView["citationsUsed"],
    creditsCharged: p.creditsCharged,
    createdAt: p.createdAt.toISOString(),
  };
}

const ACTION_TO_CREDIT: Record<EditAction, CreditAction> = {
  grammar: "grammar",
  rewrite: "rewrite",
  shorten: "shorten",
  draft: "draft",
  fix_error: "fix_error",
  equation: "equation",
  caption: "caption",
};

/** Runs `fn` with credits reserved up front and refunded if the provider call fails. */
export async function withCredits<T>(userId: string, action: CreditAction, provider: AiProvider, fn: () => Promise<T>): Promise<{ result: T; charged: number }> {
  const cost = provider.byok ? 0 : CREDIT_COSTS[action];
  const ent = await getEntitlements(userId);
  await chargeCredits(ent, cost);
  try {
    return { result: await fn(), charged: cost };
  } catch (err) {
    await refundCredits(ent.subscriptionId, cost);
    if (err instanceof AiUnavailableError) throw new HttpError(503, err.message, "ai_unavailable");
    if (err instanceof AiRefusalError) throw new HttpError(422, `The AI declined this request: ${err.message}`, "ai_refusal");
    throw err;
  }
}

function citationKeysIn(text: string, engine: "latex" | "typst"): Set<string> {
  const occ = engine === "latex" ? extractLatexCitations(text) : extractTypstCitations(text);
  return new Set(occ.map((o) => o.key));
}

/** Applies the zero-hallucination guardrail and returns cleaned text + reviewer-facing warnings. */
export function guardOutput(
  text: string,
  engine: "latex" | "typst",
  allowed: Set<string>,
  knownLabels: Set<string>,
  library: LibraryEntry[],
): { text: string; warnings: string[]; citationsUsed: ProposalView["citationsUsed"] } {
  const guarded = enforceCitationGuardrail({ text, engine, allowedKeys: allowed, knownLabels });
  const warnings: string[] = [];
  if (guarded.removedKeys.length) {
    warnings.push(
      `Removed ${guarded.removedKeys.length} citation(s) not in your verified library (${guarded.removedKeys.join(", ")}). Marked as [CITATION NEEDED] — find a real source in the Literature panel.`,
    );
  }
  const loose = findUncitedAuthorYearClaims(guarded.text);
  if (loose.length) warnings.push(`Plain-text author/year mentions without a citation command: ${loose.slice(0, 3).join("; ")}. Verify these sources exist.`);
  const byKey = new Map(library.map((e) => [e.key, e]));
  const citationsUsed = guarded.keptKeys.map((key) => {
    const e = byKey.get(key);
    return { key, title: e?.title, doi: e?.doi ?? null, url: e?.doi ? `https://doi.org/${e.doi}` : (e?.url ?? null) };
  });
  return { text: guarded.text, warnings, citationsUsed };
}

function wrapEquation(engine: "latex" | "typst", eq: string): string {
  const body = eq.trim().replace(/^\$+|\$+$/g, "").replace(/^\\\[|\\\]$/g, "").trim();
  return engine === "latex" ? `\\begin{equation}\n  ${body}\n\\end{equation}` : `$ ${body} $`;
}

export async function createEditProposal(req: EditRequest): Promise<ProposalView> {
  const { project, userId, action, filePath } = req;
  const engine = project.engine;
  const files = await loadFiles(project.id);
  const file = files.find((f) => f.path === filePath);
  if (!file || file.content === null) throw new HttpError(404, `Text file ${filePath} not found`, "not_found");
  const original = file.content;
  const textFiles = textFileMap(files);
  const rulebook = rulebookFor(project);
  const { entries: library, keys: libraryKeys } = await citationLibrary(project.id, textFiles);
  const model = analyzeProject({ engine, main: project.mainFile, files: textFiles });
  const knownLabels = new Set(model.labels.map((l) => l.key));
  const lineCount = original.split("\n").length;

  // Region being edited
  let range = req.range;
  if (action === "fix_error") {
    const line = req.diagnostic?.line ?? 1;
    range = { startLine: Math.max(1, line - 25), endLine: Math.min(lineCount, line + 25) };
  }
  if (range) {
    if (range.startLine < 1 || range.endLine < range.startLine || range.startLine > lineCount) throw new HttpError(400, "Invalid line range", "bad_range");
    range = { startLine: range.startLine, endLine: Math.min(range.endLine, lineCount) };
  }
  const selection = range ? sliceLines(original, range.startLine, range.endLine) : "";
  if (["grammar", "rewrite", "shorten", "fix_error"].includes(action) && !selection.trim()) throw new HttpError(400, "Select some text first", "empty_selection");

  const provider = await getProviderForUser(userId);
  const system = baseSystem(engine, rulebook, action);
  const context = manuscriptContext(
    files.filter((f) => f.content !== null && /\.(tex|typ|bib)$/.test(f.path)).map((f) => ({ path: f.path, content: f.content! })),
    library,
  );

  const content: ContentPart[] = [];
  let userText: string;
  switch (action) {
    case "grammar":
    case "rewrite":
    case "shorten":
      userText = `${ACTION_INSTRUCTIONS[action]}${req.targetWords ? ` Target length: about ${req.targetWords} words.` : ""}${req.instruction ? `\nAuthor's instruction: ${req.instruction}` : ""}\n\nFile ${filePath}, lines ${range!.startLine}-${range!.endLine}:\n<selection>\n${selection}\n</selection>\n\nReturn the full replacement for these lines inside <replacement></replacement>.`;
      break;
    case "draft":
      userText = `${ACTION_INSTRUCTIONS.draft}\nSection/purpose: ${req.section ?? "(unspecified)"}\nAuthor's notes and instructions:\n${req.instruction ?? "(none)"}\n\nThe text will be inserted into ${filePath} after line ${req.insertAfterLine ?? lineCount}. Use headings only if the notes ask for a new section. Return only the new text inside <replacement></replacement>.`;
      break;
    case "caption":
      userText = `${ACTION_INSTRUCTIONS.caption}\n${req.instruction ?? ""}\nReturn only the caption text inside <replacement></replacement>.`;
      break;
    case "fix_error":
      userText = `The document fails to compile.\nError: ${req.diagnostic?.message}\nReported at ${filePath} line ${req.diagnostic?.line}.\n${req.diagnostic?.log ? `Log excerpt:\n${req.diagnostic.log.slice(-3000)}\n` : ""}\nBelow are lines ${range!.startLine}-${range!.endLine} of ${filePath}; the error is on line <error_line_in_window>${(req.diagnostic?.line ?? 1) - range!.startLine + 1}</error_line_in_window> of this window.\n<selection>\n${selection}\n</selection>\n\nFix the error with the smallest possible change (e.g. close a brace, escape a character, replace an undefined command with a standard one). Do not rewrite unrelated prose. Return the corrected window (all of its lines) inside <replacement></replacement>.`;
      break;
    case "equation":
      if (!req.image) throw new HttpError(400, "Upload a photo of the equation", "missing_image");
      content.push({ type: "image", mediaType: req.image.mediaType, base64: req.image.base64 });
      userText = `Transcribe the handwritten or whiteboard mathematics in this image into ${engine === "latex" ? "LaTeX math (amsmath)" : "Typst math syntax"}. Output a single display equation body (no surrounding $ or environment) inside <equation></equation>. If the image is illegible, output <equation>ILLEGIBLE</equation>. ${req.instruction ?? ""}`;
      break;
  }
  content.push({ type: "text", text: userText });

  const { result: response, charged } = await withCredits(userId, ACTION_TO_CREDIT[action], provider, () =>
    provider.complete({ system, context, messages: [{ role: "user", content }], effort: action === "grammar" ? "low" : action === "draft" ? "high" : "medium" }),
  );

  let generated: string;
  if (action === "equation") {
    const eq = extractTag(response.text, "equation")?.trim();
    if (!eq || eq === "ILLEGIBLE") throw new HttpError(422, "The equation in the image could not be read. Try a sharper, well-lit photo.", "illegible");
    generated = wrapEquation(engine, eq);
  } else {
    const tagged = extractTag(response.text, "replacement");
    generated = stripFences(tagged ?? response.text).replace(/^\n+|\n+$/g, "");
  }
  if (action === "caption") generated = engine === "latex" ? `\\caption{${generated.trim()}}` : `caption: [${generated.trim()}],`;

  // Allowed citations = verified library + anything the author already cited in the selection.
  const allowed = new Set([...libraryKeys, ...citationKeysIn(selection, engine)]);
  const guarded = guardOutput(generated, engine, allowed, knownLabels, library);

  let proposed: string;
  if (range) proposed = replaceLineRange(original, range.startLine, range.endLine, guarded.text);
  else {
    const after = Math.min(Math.max(0, req.insertAfterLine ?? lineCount), lineCount);
    const lines = original.split("\n");
    lines.splice(after, 0, ...guarded.text.split("\n"));
    proposed = lines.join("\n");
  }
  const hunks = computeHunks(original, proposed);
  if (!hunks.length) guarded.warnings.push("The AI proposed no changes.");

  const row = await prisma.aiProposal.create({
    data: {
      projectId: project.id,
      userId,
      filePath,
      baseVersion: file.version,
      actionType: action,
      section: req.section ?? sectionAtLine(model.sections, filePath, range?.startLine ?? req.insertAfterLine ?? 1),
      instruction: req.instruction?.slice(0, 4000),
      provider: provider.name,
      model: response.model,
      originalText: original,
      proposedText: proposed,
      hunks: hunks as unknown as Prisma.InputJsonValue,
      warnings: guarded.warnings,
      citationsUsed: guarded.citationsUsed as unknown as Prisma.InputJsonValue,
      creditsCharged: charged,
      status: hunks.length ? "pending" : "rejected",
    },
  });
  return toProposalView(row);
}

function sectionAtLine(sections: { title: string; file: string; line: number }[], file: string, line: number): string | undefined {
  const candidates = sections.filter((s) => s.file === file && s.line <= line);
  return candidates.length ? candidates[candidates.length - 1].title : undefined;
}

/** Creates a proposal from already-generated text (deterministic tools such as table/chart generation). */
export async function createToolProposal(opts: {
  project: Project;
  userId: string;
  filePath: string;
  insertAfterLine: number;
  text: string;
  actionType: string;
  extraFiles?: { path: string; content: string; mimeType: string }[];
  note?: string;
}): Promise<ProposalView> {
  const file = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: opts.project.id, path: opts.filePath } } });
  if (!file || file.content === null) throw new HttpError(404, `Text file ${opts.filePath} not found`, "not_found");
  const lines = file.content.split("\n");
  const after = Math.min(Math.max(0, opts.insertAfterLine), lines.length);
  lines.splice(after, 0, ...opts.text.split("\n"));
  const proposed = lines.join("\n");
  const hunks = computeHunks(file.content, proposed);
  const row = await prisma.aiProposal.create({
    data: {
      projectId: opts.project.id,
      userId: opts.userId,
      filePath: opts.filePath,
      baseVersion: file.version,
      actionType: opts.actionType,
      provider: "paperforge",
      model: "deterministic",
      originalText: file.content,
      proposedText: proposed,
      hunks: hunks as unknown as Prisma.InputJsonValue,
      warnings: opts.note ? [opts.note] : [],
      citationsUsed: [],
      extraFiles: opts.extraFiles as unknown as Prisma.InputJsonValue,
      status: "pending",
    },
  });
  return toProposalView(row);
}

/** Accept a subset of hunks (possibly none = reject). Writes the file and records the AI audit log. */
export async function decideProposal(opts: { proposalId: string; projectId: string; userId: string; acceptedHunkIds: string[] }) {
  const proposal = await prisma.aiProposal.findFirst({ where: { id: opts.proposalId, projectId: opts.projectId } });
  if (!proposal) throw new HttpError(404, "Proposal not found", "not_found");
  if (proposal.status !== "pending") throw new HttpError(409, `This proposal was already ${proposal.status}.`, "already_decided");
  const hunks = proposal.hunks as unknown as Hunk[];
  const accepted = hunks.filter((h) => opts.acceptedHunkIds.includes(h.id));
  const project = await prisma.project.findUniqueOrThrow({ where: { id: opts.projectId } });

  let newVersion: number | undefined;
  let content: string | undefined;
  if (accepted.length) {
    const file = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: opts.projectId, path: proposal.filePath } } });
    if (!file || file.content === null) throw new HttpError(404, "The file no longer exists", "not_found");
    try {
      content = applyHunks(file.content, hunks, accepted.map((h) => h.id));
    } catch (err) {
      if (err instanceof StaleHunkError) {
        await prisma.aiProposal.update({ where: { id: proposal.id }, data: { status: "stale", decidedAt: new Date() } });
        throw new HttpError(409, "The file changed since this suggestion was made. Ask the AI again on the latest text.", "stale_proposal");
      }
      throw err;
    }
    const saved = await writeTextFile(opts.projectId, proposal.filePath, content, file.version);
    newVersion = saved.version;
    const extra = (proposal.extraFiles as { path: string; content: string }[] | null) ?? [];
    for (const f of extra) await writeTextFile(opts.projectId, f.path, f.content);
    const newCitations = (proposal.newCitations as unknown as PaperRecord[] | null) ?? [];
    const keyed = newCitations as (PaperRecord & { citeKey: string })[];
    if (keyed.length) {
      const used = new Set((proposal.citationsUsed as { key: string }[]).map((c) => c.key));
      const toAdd = keyed.filter((r) => used.has(r.citeKey));
      for (const r of toAdd) {
        await prisma.citation.upsert({
          where: { projectId_citeKey: { projectId: opts.projectId, citeKey: r.citeKey } },
          create: {
            projectId: opts.projectId,
            citeKey: r.citeKey,
            title: r.title,
            authors: r.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)),
            year: r.year ?? null,
            venue: r.venue ?? null,
            doi: r.doi ?? null,
            arxivId: r.arxivId ?? null,
            openalexId: r.openalexId ?? null,
            s2Id: r.s2Id ?? null,
            url: r.url ?? null,
            abstract: r.abstract ?? null,
            bibtex: toBibtex(r, r.citeKey),
            source: r.source,
            verified: true,
            verifiedAt: new Date(),
          },
          update: {},
        });
      }
      if (toAdd.length) await appendToBib(project, toAdd.map((r) => toBibtex(r, r.citeKey)));
    }
  }

  const status = accepted.length === 0 ? "rejected" : accepted.length === hunks.length ? "applied" : "partial";
  await prisma.aiProposal.update({ where: { id: proposal.id }, data: { status, decidedAt: new Date() } });
  if (proposal.provider !== "paperforge" || accepted.length) {
    await prisma.aiAuditLog.create({
      data: {
        projectId: opts.projectId,
        userId: opts.userId,
        proposalId: proposal.id,
        actionType: proposal.actionType,
        section: proposal.section,
        provider: proposal.provider,
        model: proposal.model,
        accepted: accepted.length > 0,
        hunksAccepted: accepted.length,
        hunksTotal: hunks.length,
        details: { filePath: proposal.filePath, citationsUsed: proposal.citationsUsed, warnings: proposal.warnings } as Prisma.InputJsonValue,
      },
    });
  }
  return { status, version: newVersion, content };
}
