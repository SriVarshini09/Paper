/** File-type helpers shared by the importer, file API and exporters. */

const TEXT_EXT = new Set([
  "tex", "ltx", "bib", "bbl", "sty", "cls", "bst", "bbx", "cbx", "lbx", "dbx", "def", "cfg", "clo", "typ",
  "md", "markdown", "txt", "csv", "tsv", "json", "yml", "yaml", "dat", "tikz", "pgf", "lua", "py", "r", "m",
  "jl", "sh", "toml", "ini", "xml", "html", "css", "js", "ts", "gitignore", "latexmkrc", "Rnw",
]);

const MIME: Record<string, string> = {
  tex: "text/x-tex",
  ltx: "text/x-tex",
  sty: "text/x-tex",
  cls: "text/x-tex",
  bib: "text/x-bibtex",
  bbl: "text/x-tex",
  typ: "text/x-typst",
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  yml: "application/yaml",
  yaml: "application/yaml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  eps: "application/postscript",
  ps: "application/postscript",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
};

export function extOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  if (!name.includes(".")) return name;
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}

export function isTextPath(path: string): boolean {
  return TEXT_EXT.has(extOf(path));
}

export function mimeFor(path: string): string {
  const ext = extOf(path);
  return MIME[ext] ?? (isTextPath(path) ? "text/plain" : "application/octet-stream");
}

const SAFE_SEGMENT = /^[A-Za-z0-9._ +\-()[\]@,=~]+$/;

/** Normalises a project-relative path and rejects traversal / absolute / control characters. */
export function normalizeProjectPath(input: string): string | null {
  const p = input.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
  if (!p || p.length > 300 || p.startsWith("/") || /^[A-Za-z]:/.test(p) || /[\x00-\x1f]/.test(p)) return null;
  const parts = p.split("/").filter((s) => s !== "");
  if (!parts.length) return null;
  for (const seg of parts) {
    if (seg === "." || seg === ".." || !SAFE_SEGMENT.test(seg) || seg.startsWith("-")) return null;
  }
  return parts.join("/");
}

/** Build artefacts and OS junk that should never be imported. */
export function isJunkPath(path: string): boolean {
  return (
    /(^|\/)(__MACOSX|\.git|\.svn|\.idea|\.vscode|node_modules)(\/|$)/.test(path) ||
    /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path) ||
    /\.(aux|log|out|toc|lof|lot|fls|fdb_latexmk|synctex\.gz|synctex|blg|bcf|run\.xml|nav|snm|vrb|xdv|dvi|idx|ilg|ind|brf|glo|gls|ist|acn|acr|alg)$/i.test(path)
  );
}

export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}
