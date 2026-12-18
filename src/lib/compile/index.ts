import path from "node:path";
import type { Project, ProjectFile } from "@prisma/client";
import { HttpError } from "@/lib/api";
import type { CompileSummary } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { analyzePdf } from "@/lib/pdf/analyze";
import { buildKey, storage } from "@/lib/storage";

export interface CompileOutcome extends CompileSummary {
  pdf?: Uint8Array;
  log?: string;
  pages?: number;
  timedOut?: boolean;
}

type Diagnostic = CompileSummary["diagnostics"][number];

const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;

async function fileBytes(f: ProjectFile): Promise<Uint8Array | null> {
  if (f.content !== null) return new TextEncoder().encode(f.content);
  if (!f.storageKey) return null;
  return storage().get(f.storageKey);
}

// ───────────────────────────── Typst (in-process) ─────────────────────────────

type TypstModule = typeof import("@myriaddreamin/typst-ts-node-compiler");
let typstMod: TypstModule | null = null;
async function typst(): Promise<TypstModule> {
  typstMod ??= await import("@myriaddreamin/typst-ts-node-compiler");
  return typstMod;
}

/** Compiles a Typst project in-process (~10–100 ms). Each call uses a fresh, isolated virtual workspace. */
export async function compileTypstInProcess(main: string, files: ProjectFile[]): Promise<CompileOutcome> {
  const started = Date.now();
  const { NodeCompiler } = await typst();
  const workspace = path.resolve("/paperforge-typst-ws");
  const fontPaths = (process.env.TYPST_FONT_PATHS ?? "").split(path.delimiter).filter(Boolean);
  const compiler = NodeCompiler.create({ workspace, ...(fontPaths.length ? { fontArgs: [{ fontPaths }] } : {}) });
  for (const f of files) {
    const bytes = await fileBytes(f);
    if (bytes) compiler.mapShadow(path.join(workspace, f.path), Buffer.from(bytes));
  }
  const mainPath = path.join(workspace, main);
  const result = compiler.compile({ mainFilePath: mainPath });
  const diagnostics: Diagnostic[] = [];
  const raw = result.takeDiagnostics();
  if (raw) {
    for (const d of compiler.fetchDiagnostics(raw) as { message: string; path?: string; severity: number; range?: { start: { line: number } } }[]) {
      const rel = d.path ? path.relative(workspace, path.resolve(d.path)).split(path.sep).join("/") : null;
      diagnostics.push({
        severity: d.severity === 1 ? "error" : d.severity === 2 ? "warning" : "info",
        message: d.message,
        file: rel && !rel.startsWith("..") ? rel : d.path ?? null,
        line: d.range ? d.range.start.line + 1 : null,
      });
    }
  }
  const doc = result.result;
  if (result.hasError() || !doc) {
    return { ok: false, at: new Date().toISOString(), engine: "typst", durationMs: Date.now() - started, diagnostics };
  }
  const pdf = new Uint8Array(compiler.pdf(doc));
  return { ok: true, at: new Date().toISOString(), engine: "typst", durationMs: Date.now() - started, diagnostics, pdf, pages: doc.numOfPages };
}

// ───────────────────────────── Compiler service (LaTeX + Typst) ─────────────────────────────

interface ServiceResponse {
  ok: boolean;
  engine: string;
  pdf: string | null;
  log: string;
  diagnostics: { severity: string; message: string; file?: string | null; line?: number | null; source: string }[];
  pages: number | null;
  durationMs: number;
  timedOut: boolean;
}

export function compilerServiceConfigured(): boolean {
  return Boolean(env.compilerUrl && env.compilerToken);
}

export async function compileWithService(engine: "pdflatex" | "xelatex" | "lualatex" | "typst", main: string, files: ProjectFile[]): Promise<CompileOutcome> {
  if (!compilerServiceConfigured()) throw new HttpError(503, "The LaTeX compiler service is not configured (COMPILER_URL / COMPILER_TOKEN).", "compiler_unavailable");
  let total = 0;
  const payload: { path: string; content: string; encoding: "utf8" | "base64" }[] = [];
  for (const f of files) {
    if (f.content !== null) {
      total += f.content.length;
      payload.push({ path: f.path, content: f.content, encoding: "utf8" });
    } else {
      const bytes = await fileBytes(f);
      if (!bytes) continue;
      total += bytes.length;
      payload.push({ path: f.path, content: Buffer.from(bytes).toString("base64"), encoding: "base64" });
    }
    if (total > MAX_UPLOAD_BYTES) throw new HttpError(413, "The project is too large to compile (120 MB limit).", "too_large");
  }
  let res: Response;
  try {
    res = await fetch(`${env.compilerUrl!.replace(/\/$/, "")}/compile`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-compiler-token": env.compilerToken! },
      body: JSON.stringify({ engine, main, files: payload }),
      signal: AbortSignal.timeout(150_000),
    });
  } catch (err) {
    throw new HttpError(503, `The compiler service is unreachable: ${(err as Error).message}`, "compiler_unavailable");
  }
  if (res.status === 429) throw new HttpError(429, "The compiler is busy — try again in a few seconds.", "compiler_busy");
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new HttpError(res.status === 400 ? 400 : 502, `Compile request failed: ${detail.slice(0, 300)}`, "compile_failed");
  }
  const body = (await res.json()) as ServiceResponse;
  return {
    ok: body.ok,
    at: new Date().toISOString(),
    engine: body.engine,
    durationMs: body.durationMs,
    log: body.log,
    pages: body.pages ?? undefined,
    timedOut: body.timedOut,
    pdf: body.pdf ? new Uint8Array(Buffer.from(body.pdf, "base64")) : undefined,
    diagnostics: body.diagnostics.map((d) => ({
      severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
      message: d.message,
      file: d.file ?? null,
      line: d.line ?? null,
    })),
  };
}

// ───────────────────────────── Orchestration ─────────────────────────────

export function pdfKeyFor(projectId: string) {
  return buildKey(projectId, "build/output.pdf");
}

export async function getCompiledPdf(projectId: string): Promise<Uint8Array | null> {
  return storage().get(pdfKeyFor(projectId));
}

/**
 * Compiles the project, stores the PDF, extracts layout statistics and saves the summary on the project.
 * Typst: in-process for previews (falls back to the service if available and in-process fails to load).
 * LaTeX: always the sandboxed compiler service (no shell-escape, resource limits).
 */
export async function compileProject(project: Project, opts: { preferService?: boolean } = {}): Promise<CompileOutcome> {
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id } });
  if (!files.some((f) => f.path === project.mainFile)) throw new HttpError(400, `Main file ${project.mainFile} not found`, "no_main");
  let outcome: CompileOutcome;
  if (project.engine === "typst") {
    if (opts.preferService && compilerServiceConfigured()) outcome = await compileWithService("typst", project.mainFile, files);
    else {
      try {
        outcome = await compileTypstInProcess(project.mainFile, files);
      } catch (err) {
        if (!compilerServiceConfigured()) throw err;
        outcome = await compileWithService("typst", project.mainFile, files);
      }
    }
  } else {
    const latexEngine = (["pdflatex", "xelatex", "lualatex"] as const).find((e) => e === project.latexEngine) ?? "pdflatex";
    outcome = await compileWithService(latexEngine, project.mainFile, files);
  }

  if (outcome.pdf) {
    const key = pdfKeyFor(project.id);
    await storage().put(key, outcome.pdf, "application/pdf");
    outcome.pdfKey = key;
    try {
      outcome.stats = await analyzePdf(outcome.pdf);
    } catch (err) {
      outcome.diagnostics.push({ severity: "info", message: `PDF analysis skipped: ${(err as Error).message}` });
    }
  }
  const summary: CompileSummary = {
    ok: outcome.ok,
    at: outcome.at,
    engine: outcome.engine,
    durationMs: outcome.durationMs,
    pdfKey: outcome.pdfKey,
    stats: outcome.stats,
    diagnostics: outcome.diagnostics.slice(0, 200),
  };
  await prisma.project.update({ where: { id: project.id }, data: { lastCompile: summary as object } });
  return outcome;
}
