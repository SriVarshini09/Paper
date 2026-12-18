import JSZip from "jszip";
import { escapeRegExp, findCommands, latexInlineToText, stripComments } from "@/lib/tex/latex";
import { decodeText, isJunkPath, isTextPath, mimeFor, normalizeProjectPath } from "./files";

export const IMPORT_LIMITS = {
  maxEntries: 3000,
  maxFileBytes: 40 * 1024 * 1024,
  maxTotalBytes: 150 * 1024 * 1024,
};

export interface ImportedFile {
  path: string;
  mimeType: string;
  size: number;
  /** Present for text files. */
  content?: string;
  /** Present for binary files. */
  data?: Uint8Array;
}

export interface ImportResult {
  engine: "latex" | "typst";
  mainFile: string;
  latexEngine: "pdflatex" | "xelatex" | "lualatex";
  detectedSource: "openai-prism" | "overleaf" | "arxiv" | "unknown";
  title?: string;
  files: ImportedFile[];
  bibFiles: string[];
  mainCandidates: string[];
  skipped: { path: string; reason: string }[];
  warnings: string[];
}

export class ImportError extends Error {}

const PREFERRED_MAIN = ["main", "paper", "manuscript", "ms", "article", "root", "thesis", "report", "document", "submission"];

function scoreLatexMain(path: string, content: string, allTex: Map<string, string>): number {
  const clean = stripComments(content);
  if (!/\\documentclass/.test(clean)) return -1;
  let score = 10;
  if (/\\begin\{document\}/.test(clean)) score += 10;
  const base = path.split("/").pop()!.replace(/\.tex$/i, "").toLowerCase();
  const pref = PREFERRED_MAIN.indexOf(base);
  if (pref >= 0) score += 8 - pref * 0.5;
  score -= path.split("/").length - 1; // prefer root-level
  // Being \input by another file means it's not the root
  for (const [other, text] of allTex) {
    if (other !== path && new RegExp(`\\\\(?:input|include|subfile)\\{\\s*(?:\\./)?${escapeRegExp(base)}(?:\\.tex)?\\s*\\}`).test(text)) score -= 15;
  }
  // Standalone figure files (\documentclass{standalone}) are never the paper
  if (/\\documentclass(\[[^\]]*\])?\{standalone\}/.test(clean)) score -= 30;
  score += Math.min(5, (clean.match(/\\(?:input|include)\{/g) ?? []).length);
  score += Math.min(5, clean.length / 20000);
  return score;
}

function scoreTypstMain(path: string, content: string, allTyp: Map<string, string>): number {
  let score = 5;
  const base = path.split("/").pop()!.replace(/\.typ$/i, "").toLowerCase();
  const pref = PREFERRED_MAIN.indexOf(base);
  if (pref >= 0) score += 8 - pref * 0.5;
  if (/^template|^lib|^utils?$/.test(base)) score -= 8;
  for (const [other, text] of allTyp) {
    if (other !== path && (text.includes(`"${base}.typ"`) || text.includes(`/${base}.typ"`))) score -= 10;
  }
  if (/^\s*=\s+\S/m.test(content)) score += 3;
  if (/#bibliography\(/.test(content)) score += 3;
  score -= path.split("/").length - 1;
  return score;
}

export function detectLatexEngine(texSources: string[]): ImportResult["latexEngine"] {
  const all = texSources.map(stripComments).join("\n");
  if (/\\directlua|\\usepackage(\[[^\]]*\])?\{luacode|luatexja/.test(all)) return "lualatex";
  if (/\\usepackage(\[[^\]]*\])?\{(fontspec|unicode-math|polyglossia|xeCJK)\}|\\setmainfont/.test(all)) return "xelatex";
  return "pdflatex";
}

/** Unpacks an Overleaf / OpenAI Prism / arXiv source ZIP into project files. */
export async function importZip(bytes: Uint8Array): Promise<ImportResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  } catch {
    throw new ImportError("This file is not a valid ZIP archive.");
  }
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  if (entries.length === 0) throw new ImportError("The ZIP archive is empty.");
  if (entries.length > IMPORT_LIMITS.maxEntries) throw new ImportError(`The archive has too many files (${entries.length}; max ${IMPORT_LIMITS.maxEntries}).`);

  const skipped: ImportResult["skipped"] = [];
  const warnings: string[] = [];
  const raw: { path: string; bytes: Uint8Array }[] = [];
  let total = 0;
  for (const entry of entries) {
    const path = normalizeProjectPath(entry.name);
    if (!path) {
      skipped.push({ path: entry.name, reason: "unsafe path" });
      continue;
    }
    if (isJunkPath(path)) {
      skipped.push({ path, reason: "build artefact or system file" });
      continue;
    }
    // Declared size check first (zip-bomb guard), then the real size after inflating.
    const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    if (declared > IMPORT_LIMITS.maxFileBytes) {
      skipped.push({ path, reason: `larger than ${IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB` });
      continue;
    }
    const data = await entry.async("uint8array");
    if (data.byteLength > IMPORT_LIMITS.maxFileBytes) {
      skipped.push({ path, reason: `larger than ${IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB` });
      continue;
    }
    total += data.byteLength;
    if (total > IMPORT_LIMITS.maxTotalBytes) throw new ImportError(`The archive expands to more than ${IMPORT_LIMITS.maxTotalBytes / 1024 / 1024} MB.`);
    raw.push({ path, bytes: data });
  }
  if (!raw.length) throw new ImportError("No usable files were found in the archive.");

  // Strip a single shared top-level folder (common in Overleaf/Prism exports: "My Paper/main.tex").
  const firstSegs = new Set(raw.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  if (firstSegs.size === 1 && !firstSegs.has("")) {
    const prefix = [...firstSegs][0] + "/";
    for (const f of raw) f.path = f.path.slice(prefix.length);
  }

  const files: ImportedFile[] = raw.map(({ path, bytes: b }) =>
    isTextPath(path)
      ? { path, mimeType: mimeFor(path), size: b.byteLength, content: decodeText(b) }
      : { path, mimeType: mimeFor(path), size: b.byteLength, data: b },
  );

  const tex = new Map(files.filter((f) => f.path.toLowerCase().endsWith(".tex") && f.content !== undefined).map((f) => [f.path, f.content!]));
  const typ = new Map(files.filter((f) => f.path.toLowerCase().endsWith(".typ") && f.content !== undefined).map((f) => [f.path, f.content!]));

  const texRanked = [...tex.entries()].map(([p, c]) => ({ p, s: scoreLatexMain(p, c, tex) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const typRanked = [...typ.entries()].map(([p, c]) => ({ p, s: scoreTypstMain(p, c, typ) })).sort((a, b) => b.s - a.s);

  let engine: ImportResult["engine"];
  let mainFile: string;
  let mainCandidates: string[];
  if (texRanked.length) {
    engine = "latex";
    mainFile = texRanked[0].p;
    mainCandidates = texRanked.map((x) => x.p);
  } else if (typRanked.length) {
    engine = "typst";
    mainFile = typRanked[0].p;
    mainCandidates = typRanked.map((x) => x.p);
  } else if (tex.size) {
    throw new ImportError("Found .tex files, but none contains \\documentclass — which file is the main document?");
  } else {
    throw new ImportError("No LaTeX (.tex) or Typst (.typ) document was found in the archive.");
  }
  if (mainCandidates.length > 1) warnings.push(`Multiple possible main files; using ${mainFile}. You can change it in project settings.`);

  const names = files.map((f) => f.path.toLowerCase());
  const detectedSource: ImportResult["detectedSource"] = names.some((n) => /(^|\/)(\.?prism|prism[._-]?(project|meta|export))/.test(n))
    ? "openai-prism"
    : names.some((n) => /(^|\/)(\.?latexmkrc)$/.test(n))
      ? "overleaf"
      : names.some((n) => /^00readme/.test(n))
        ? "arxiv"
        : "unknown";

  let title: string | undefined;
  if (engine === "latex") {
    const t = findCommands(stripComments(tex.get(mainFile)!), "title", 1)[0]?.args[0];
    if (t) title = latexInlineToText(t).slice(0, 200) || undefined;
  } else {
    const m = typ.get(mainFile)!.match(/title:\s*(?:\[([^\]]{1,200})\]|"([^"]{1,200})")/);
    title = (m?.[1] ?? m?.[2])?.trim();
  }

  const latexEngine = engine === "latex" ? detectLatexEngine([...tex.values()]) : "pdflatex";
  if (files.some((f) => /latexmkrc$/i.test(f.path))) warnings.push("A latexmkrc was found; PaperForge compiles with its own sandboxed pipeline and ignores build scripts.");
  if (engine === "latex" && files.some((f) => f.path.endsWith(".bbl")) && !files.some((f) => f.path.endsWith(".bib"))) {
    warnings.push("Only a precompiled .bbl was found (no .bib). Citations will render, but the library can't be verified until you add the .bib file.");
  }

  return {
    engine,
    mainFile,
    latexEngine,
    detectedSource,
    title,
    files,
    bibFiles: files.filter((f) => f.path.endsWith(".bib")).map((f) => f.path),
    mainCandidates,
    skipped,
    warnings,
  };
}
