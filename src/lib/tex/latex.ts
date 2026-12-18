/**
 * Lightweight, dependency-free LaTeX source utilities.
 * They operate on raw source and never execute TeX; positions are preserved so diagnostics
 * can point at exact lines.
 */

/** Replace `%` comments with spaces (keeps offsets and line numbers stable). */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      out += ch + src[i + 1];
      i += 2;
      continue;
    }
    if (ch === "%") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** 1-based line number of a character offset. */
export function lineAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

/** Builds a fast offset→line lookup for repeated queries. */
export function lineIndexer(src: string): (index: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  return (index: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Reads a balanced group starting at `open` (which must be `{` or `[`). Returns null if unbalanced. */
export function readGroup(src: string, open: number): { content: string; end: number } | null {
  const opener = src[open];
  const closer = opener === "{" ? "}" : opener === "[" ? "]" : null;
  if (!closer) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (opener === "[" && ch === "{") {
      // braces inside optional args protect brackets
      const inner = readGroup(src, i);
      if (!inner) return null;
      i = inner.end - 1;
      continue;
    }
    if (ch === opener) depth++;
    else if (ch === closer) {
      depth--;
      if (depth === 0) return { content: src.slice(open + 1, i), end: i + 1 };
    }
  }
  return null;
}

function skipWs(src: string, i: number): number {
  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n" || src[i] === "\r")) i++;
  return i;
}

export interface CommandMatch {
  index: number;
  end: number;
  name: string;
  star: boolean;
  optArgs: string[];
  args: string[];
}

/**
 * Finds `\name` occurrences with up to `argCount` mandatory brace arguments (optional `[..]` args and
 * a `*` are captured). `src` should already be comment-stripped.
 */
export function findCommands(src: string, name: string | RegExp, argCount = 1): CommandMatch[] {
  const pattern = typeof name === "string" ? escapeRegExp(name) : name.source;
  const re = new RegExp(`\\\\(${pattern})(?![A-Za-z@])`, "g");
  const out: CommandMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    // skip escaped backslash (\\name means linebreak followed by text)
    if (m.index > 0 && src[m.index - 1] === "\\" && !(m.index > 1 && src[m.index - 2] === "\\")) continue;
    let i = m.index + m[0].length;
    let star = false;
    if (src[i] === "*") {
      star = true;
      i++;
    }
    const optArgs: string[] = [];
    const args: string[] = [];
    let j = skipWs(src, i);
    while (src[j] === "[" && args.length === 0) {
      const g = readGroup(src, j);
      if (!g) break;
      optArgs.push(g.content);
      i = g.end;
      j = skipWs(src, i);
    }
    while (args.length < argCount) {
      j = skipWs(src, i);
      if (src[j] === "[") {
        const g = readGroup(src, j);
        if (!g) break;
        optArgs.push(g.content);
        i = g.end;
        continue;
      }
      if (src[j] !== "{") break;
      const g = readGroup(src, j);
      if (!g) break;
      args.push(g.content);
      i = g.end;
    }
    out.push({ index: m.index, end: i, name: m[1], star, optArgs, args });
  }
  return out;
}

export interface EnvMatch {
  name: string;
  /** offset of `\begin` */
  start: number;
  /** offset after `\end{name}` */
  end: number;
  /** offset after `\begin{name}` (plus any immediate args are included in content) */
  contentStart: number;
  contentEnd: number;
  content: string;
}

/** Finds top-level occurrences of an environment, handling nesting of the same environment. */
export function findEnvironments(src: string, name: string): EnvMatch[] {
  const begin = `\\begin{${name}}`;
  const end = `\\end{${name}}`;
  const out: EnvMatch[] = [];
  let from = 0;
  while (true) {
    const s = src.indexOf(begin, from);
    if (s < 0) break;
    let depth = 1;
    let cursor = s + begin.length;
    let e = -1;
    while (depth > 0) {
      const nb = src.indexOf(begin, cursor);
      const ne = src.indexOf(end, cursor);
      if (ne < 0) break;
      if (nb >= 0 && nb < ne) {
        depth++;
        cursor = nb + begin.length;
      } else {
        depth--;
        cursor = ne + end.length;
        if (depth === 0) e = ne;
      }
    }
    if (e < 0) {
      out.push({ name, start: s, end: src.length, contentStart: s + begin.length, contentEnd: src.length, content: src.slice(s + begin.length) });
      break;
    }
    out.push({ name, start: s, end: e + end.length, contentStart: s + begin.length, contentEnd: e, content: src.slice(s + begin.length, e) });
    from = e + end.length;
  }
  return out;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function splitCsv(s: string): string[] {
  return s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export interface DocumentClass {
  name: string;
  options: string[];
  line: number;
}

export function parseDocumentClass(src: string): DocumentClass | undefined {
  const clean = stripComments(src);
  const m = findCommands(clean, "documentclass", 1)[0];
  if (!m) return undefined;
  return {
    name: m.args[0]?.trim() ?? "article",
    options: m.optArgs.flatMap(splitCsv),
    line: lineAt(clean, m.index),
  };
}

export interface PackageUse {
  name: string;
  options: string[];
  line: number;
  /** offsets of the whole \usepackage command (in comment-stripped source) */
  start: number;
  end: number;
}

export function parsePackages(src: string): PackageUse[] {
  const clean = stripComments(src);
  const lines = lineIndexer(clean);
  const out: PackageUse[] = [];
  for (const m of findCommands(clean, /usepackage|RequirePackage/, 1)) {
    const options = m.optArgs.flatMap(splitCsv);
    for (const name of splitCsv(m.args[0] ?? "")) {
      out.push({ name, options, line: lines(m.index), start: m.index, end: m.end });
    }
  }
  return out;
}

export interface DocumentParts {
  preamble: string;
  body: string;
  /** offset of the body within the original source */
  bodyOffset: number;
  hasDocumentEnv: boolean;
}

export function splitDocument(src: string): DocumentParts {
  const clean = stripComments(src);
  const b = clean.indexOf("\\begin{document}");
  if (b < 0) return { preamble: "", body: src, bodyOffset: 0, hasDocumentEnv: false };
  const bodyStart = b + "\\begin{document}".length;
  const e = clean.lastIndexOf("\\end{document}");
  return {
    preamble: src.slice(0, b),
    body: src.slice(bodyStart, e > bodyStart ? e : src.length),
    bodyOffset: bodyStart,
    hasDocumentEnv: true,
  };
}

// ───────────────────────────── \input flattening ─────────────────────────────

export interface SourceLocation {
  file: string;
  line: number;
}

export interface FlatDocument {
  text: string;
  /** map[i] = origin of output line i+1 */
  map: SourceLocation[];
  /** Files that were referenced but not found. */
  missing: { name: string; from: SourceLocation }[];
}

function resolveTexPath(name: string, fromFile: string, files: Map<string, string>): string | undefined {
  const cleaned = name.trim().replace(/^\.\//, "");
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/") + 1) : "";
  const candidates = [cleaned, `${cleaned}.tex`, `${dir}${cleaned}`, `${dir}${cleaned}.tex`];
  return candidates.find((c) => files.has(c));
}

/** Inlines \input / \include / \subfile so analysis sees the whole manuscript, with a line map back to sources. */
export function flattenLatex(files: Map<string, string>, main: string, depth = 0, seen = new Set<string>()): FlatDocument {
  const src = files.get(main) ?? "";
  const out: string[] = [];
  const map: SourceLocation[] = [];
  const missing: FlatDocument["missing"] = [];
  if (depth > 12 || seen.has(main)) return { text: "", map: [], missing };
  seen.add(main);
  const lines = src.split(/\r?\n/);
  const includeRe = /\\(input|include|subfile)\s*\{([^}]+)\}/g;
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const code = stripComments(raw);
    includeRe.lastIndex = 0;
    const matches = [...code.matchAll(includeRe)];
    if (matches.length === 0) {
      out.push(raw);
      map.push({ file: main, line: lineNo });
      return;
    }
    let cursor = 0;
    for (const m of matches) {
      const before = raw.slice(cursor, m.index);
      if (before.trim()) {
        out.push(before);
        map.push({ file: main, line: lineNo });
      }
      const target = resolveTexPath(m[2], main, files);
      if (target) {
        const child = flattenLatex(files, target, depth + 1, new Set(seen));
        if (child.text) {
          out.push(...child.text.split("\n"));
          map.push(...child.map);
        }
        missing.push(...child.missing);
      } else {
        missing.push({ name: m[2], from: { file: main, line: lineNo } });
      }
      cursor = (m.index ?? 0) + m[0].length;
    }
    const after = raw.slice(cursor);
    if (after.trim()) {
      out.push(after);
      map.push({ file: main, line: lineNo });
    }
  });
  return { text: out.join("\n"), map, missing };
}

// ───────────────────────────── Plain text & words ─────────────────────────────

const MATH_ENVS = [
  "equation",
  "equation*",
  "align",
  "align*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "eqnarray",
  "eqnarray*",
  "displaymath",
  "math",
  "flalign",
  "flalign*",
];
const DROP_ENVS = [
  "figure",
  "figure*",
  "table",
  "table*",
  "tabular",
  "tabular*",
  "algorithm",
  "algorithmic",
  "lstlisting",
  "verbatim",
  "minted",
  "tikzpicture",
  "thebibliography",
  ...MATH_ENVS,
];
/** Commands whose arguments are not prose. */
const DROP_ARG_COMMANDS =
  /\\(?:cite[a-zA-Z]*|parencite|textcite|autocite|footcite|nocite|ref|eqref|autoref|cref|Cref|pageref|label|url|includegraphics|input|include|bibliography|bibliographystyle|addbibresource|usepackage|documentclass|newcommand|renewcommand|providecommand|DeclareMathOperator|setlength|vspace|hspace|thanks|email|orcid|affiliation|institute|keywords|hypersetup|graphicspath|definecolor|setcounter|addtocounter)\*?(?:\[[^\]]*\])*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*/g;

/** Removes math, floats, citations and markup, leaving approximate prose for word counting. */
export function latexToPlainText(src: string): string {
  let s = stripComments(src);
  for (const env of DROP_ENVS) {
    const begin = `\\begin{${env}}`;
    const end = `\\end{${env}}`;
    let at = s.indexOf(begin);
    while (at >= 0) {
      const e = s.indexOf(end, at);
      if (e < 0) {
        s = s.slice(0, at);
        break;
      }
      s = s.slice(0, at) + " " + s.slice(e + end.length);
      at = s.indexOf(begin, at);
    }
  }
  s = s
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ")
    .replace(/(?<!\\)\$(?:\\\$|[^$])*?\$/g, " MATH ")
    .replace(DROP_ARG_COMMANDS, " ")
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, " ")
    .replace(/\\(?:sub)*section\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/\\./g, " ")
    .replace(/[{}~&^_]/g, " ")
    .replace(/[ \t]+/g, " ");
  return s;
}

export function countWords(text: string): number {
  const tokens = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-.]*/gu);
  return tokens ? tokens.length : 0;
}

/** Strip LaTeX markup from a short inline string (titles, headings). */
export function latexInlineToText(s: string): string {
  return latexToPlainText(s).replace(/\s+/g, " ").replace(/\bMATH\b/g, "").trim();
}
