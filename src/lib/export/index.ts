import type { Project, ProjectFile } from "@prisma/client";
import JSZip from "jszip";
import { HttpError } from "@/lib/api";
import { compileProject, getCompiledPdf } from "@/lib/compile";
import { checkCompliance, type CompileSummary, type ComplianceResult } from "@/lib/compliance";
import { AI_DISCLOSURE_RE } from "@/lib/compliance/model";
import { sha256 } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { rulebookFor, textFileMap } from "@/lib/projects";
import { storage } from "@/lib/storage";
import { summarizeAudit } from "@/lib/tools/disclosure";
import { buildCertificate } from "./certificate";
import { latexManuscript, typstManuscript } from "./docmodel";
import { buildDocx } from "./docx";

async function bytesOf(f: ProjectFile): Promise<Uint8Array | null> {
  if (f.content !== null) return new TextEncoder().encode(f.content);
  return f.storageKey ? storage().get(f.storageKey) : null;
}

export function safeFileName(title: string, ext: string) {
  const base = title.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "paper";
  return `${base}.${ext}`;
}

/** Deterministic fingerprint of the manuscript sources (paths + contents/storage keys). */
export async function sourceFingerprint(files: ProjectFile[]): Promise<string> {
  const parts = [...files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((f) => `${f.path}\u0000${f.content !== null ? sha256(f.content) : `${f.storageKey}:${f.size}`}`);
  return sha256(parts.join("\n"));
}

/** Source ZIP for arXiv/journal upload (and the compiled PDF when available). */
export async function exportSourceZip(project: Project, opts: { includePdf?: boolean } = {}): Promise<Uint8Array> {
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id } });
  const zip = new JSZip();
  for (const f of files) {
    const bytes = await bytesOf(f);
    if (bytes) zip.file(f.path, bytes);
  }
  if (opts.includePdf) {
    const pdf = await getCompiledPdf(project.id);
    if (pdf) zip.file(safeFileName(project.title, "pdf"), pdf);
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/** Fresh compile → PDF bytes; throws a 422 with diagnostics when the document does not compile. */
export async function exportSubmissionPdf(project: Project): Promise<Uint8Array> {
  const outcome = await compileProject(project, { preferService: true });
  if (!outcome.ok || !outcome.pdf) {
    const first = outcome.diagnostics.find((d) => d.severity === "error");
    throw new HttpError(422, `The document does not compile${first ? `: ${first.message}${first.line ? ` (${first.file ?? ""}:${first.line})` : ""}` : "."}`, "compile_failed", {
      diagnostics: outcome.diagnostics.slice(0, 20),
    });
  }
  return outcome.pdf;
}

export async function exportDocx(project: Project): Promise<Uint8Array> {
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id } });
  const text = textFileMap(files);
  const rulebook = rulebookFor(project);
  const doc = project.engine === "typst" ? typstManuscript(text, project.mainFile, project.blindMode) : latexManuscript(text, project.mainFile, project.blindMode);
  const images = new Map<string, Uint8Array>();
  for (const f of files) {
    if (f.content === null && /\.(png|jpe?g|gif|bmp)$/i.test(f.path)) {
      const b = await bytesOf(f);
      if (b) images.set(f.path, b);
    }
  }
  return buildDocx(doc, { rulebook, images });
}

export interface CertificateResult {
  pdf: Uint8Array;
  reportId: string;
  result: ComplianceResult;
}

/** Runs compliance on the current sources + last compile, stores a report row and renders the certificate. */
export async function exportCertificate(project: Project): Promise<CertificateResult> {
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id } });
  const text = textFileMap(files);
  const rulebook = rulebookFor(project);
  const compile = (project.lastCompile as CompileSummary | null) ?? null;
  const audit = await prisma.aiAuditLog.findMany({ where: { projectId: project.id } });
  const ai = summarizeAudit(audit);
  const { result } = checkCompliance({ engine: project.engine, main: project.mainFile, files: text }, rulebook, {
    blindMode: project.blindMode,
    compile,
    acceptedAiEdits: ai.acceptedEdits,
  });
  const report = await prisma.complianceReport.create({
    data: {
      projectId: project.id,
      venueId: rulebook.id,
      score: result.score,
      verdict: result.verdict,
      checksJson: result as object,
    },
  });
  const pdfBytes = await getCompiledPdf(project.id);
  const allText = [...text.values()].join("\n");
  const pdf = await buildCertificate({
    appName: env.appName,
    appUrl: env.appUrl,
    reportId: report.id,
    projectTitle: project.title,
    result,
    sourceSha256: await sourceFingerprint(files),
    pdfSha256: pdfBytes ? sha256(Buffer.from(pdfBytes)) : undefined,
    pdfPages: compile?.stats?.pages,
    compiledAt: compile?.at,
    ai: { acceptedEdits: ai.acceptedEdits, tools: ai.tools, disclosurePresent: AI_DISCLOSURE_RE.test(allText) },
  });
  return { pdf, reportId: report.id, result };
}
