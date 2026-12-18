/**
 * Zero-hallucination citation guardrail.
 *
 * AI output may only cite keys that exist in the project's verified library (.bib / citations
 * table) or that were fetched live from an authoritative API during the session. Anything else is
 * stripped and replaced with a visible "[CITATION NEEDED]" marker so it can never silently reach
 * a manuscript.
 */

export interface CitationOccurrence {
  key: string;
  command: string;
  /** Offset of the key in the original text. */
  index: number;
  /** 1-based line number. */
  line: number;
}

export const LATEX_MARKER = "\\textbf{[CITATION NEEDED]}";
export const TYPST_MARKER = "*[CITATION NEEDED]*";

function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Replace LaTeX comments (unescaped % to end of line) with spaces, preserving offsets. */
export function maskLatexComments(text: string): string {
  return text.replace(/(^|[^\\])(%[^\n]*)/g, (m, pre: string, comment: string) => pre + " ".repeat(comment.length));
}

const LATEX_CITE_RE =
  /\\((?:[Cc]ite(?:p|t|alp|alt|author|year|yearpar|num)?)|[Pp]arencite|[Tt]extcite|[Aa]utocite|[Ff]ootcite|[Ss]martcite|[Ff]ullcite|[Ss]upercite|nocite)(\*?)((?:\s*\[[^\]]*\]){0,2})\s*\{([^{}]*)\}/g;

interface LatexCiteMatch {
  start: number;
  end: number;
  command: string;
  star: string;
  opts: string;
  keysStart: number;
  keys: { key: string; index: number }[];
}

function scanLatex(text: string): LatexCiteMatch[] {
  const masked = maskLatexComments(text);
  const out: LatexCiteMatch[] = [];
  for (const m of masked.matchAll(LATEX_CITE_RE)) {
    const start = m.index ?? 0;
    const full = m[0];
    const keysRaw = m[4];
    const keysStart = start + full.length - 1 - keysRaw.length;
    const keys: { key: string; index: number }[] = [];
    let offset = 0;
    for (const part of keysRaw.split(",")) {
      const lead = part.length - part.trimStart().length;
      const key = part.trim();
      if (key) keys.push({ key, index: keysStart + offset + lead });
      offset += part.length + 1;
    }
    out.push({ start, end: start + full.length, command: m[1], star: m[2], opts: m[3], keysStart, keys });
  }
  return out;
}

/** All citation keys used by LaTeX cite commands (comments ignored, \nocite{*} skipped). */
export function extractLatexCitations(text: string): CitationOccurrence[] {
  const toLine = lineIndex(text);
  const out: CitationOccurrence[] = [];
  for (const m of scanLatex(text)) {
    for (const k of m.keys) {
      if (k.key === "*") continue;
      out.push({ key: k.key, command: m.command, index: k.index, line: toLine(k.index) });
    }
  }
  return out;
}

/**
 * Replace Typst comments, raw text and strings in code calls with spaces, preserving offsets.
 * `//` preceded by ':' (URLs such as https://) is not treated as a comment.
 */
export function maskTypstNonContent(text: string): string {
  const chars = text.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < chars.length; i++) if (chars[i] !== "\n") chars[i] = " ";
  };
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (text.startsWith("//", i) && text[i - 1] !== ":") {
      const end = text.indexOf("\n", i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (text.startsWith("```", i)) {
      const end = text.indexOf("```", i + 3);
      const stop = end < 0 ? text.length : end + 3;
      blank(i, stop);
      i = stop;
    } else if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      const stop = end < 0 ? i + 1 : end + 1;
      blank(i, stop);
      i = stop;
    } else if (text[i] === "\\" && i + 1 < text.length) {
      // escaped character such as \@ – never a reference
      blank(i, i + 2);
      i += 2;
    } else i++;
  }
  return chars.join("");
}

const TYPST_LABEL_CHARS = "A-Za-z0-9_:.\\-";
const TYPST_REF_RE = new RegExp(`(?<![\\w@.])@([A-Za-z0-9_][${TYPST_LABEL_CHARS}]*)`, "g");
const TYPST_CITE_LABEL_RE = /#cite\(\s*<([^>\s]+)>/g;
const TYPST_CITE_FN_RE = /#cite\(\s*label\(\s*"([^"]+)"\s*\)/g;

/** Labels defined in a Typst document (`<name>` not used as a #cite argument). */
export function collectTypstLabels(text: string): Set<string> {
  const masked = maskTypstNonContent(text);
  const labels = new Set<string>();
  for (const m of masked.matchAll(new RegExp(`<([${TYPST_LABEL_CHARS}]+)>`, "g"))) {
    const before = masked.slice(Math.max(0, (m.index ?? 0) - 12), m.index);
    if (/#cite\(\s*$/.test(before)) continue;
    labels.add(m[1]);
  }
  return labels;
}

interface TypstCiteMatch {
  start: number;
  end: number;
  key: string;
  keyIndex: number;
  command: string;
}

function trimRefKey(key: string): string {
  return key.replace(/[.:]+$/, "");
}

function findClosingParen(text: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return text.length - 1;
}

function scanTypst(text: string, knownLabels: Set<string>): TypstCiteMatch[] {
  const masked = maskTypstNonContent(text);
  const out: TypstCiteMatch[] = [];
  for (const re of [TYPST_CITE_LABEL_RE, TYPST_CITE_FN_RE]) {
    for (const m of masked.matchAll(re)) {
      const start = m.index ?? 0;
      const open = masked.indexOf("(", start);
      const close = findClosingParen(masked, open);
      out.push({ start, end: close + 1, key: m[1], keyIndex: start + m[0].indexOf(m[1]), command: "#cite" });
    }
  }
  for (const m of masked.matchAll(TYPST_REF_RE)) {
    const key = trimRefKey(m[1]);
    if (!key || knownLabels.has(key)) continue;
    const start = m.index ?? 0;
    let end = start + 1 + key.length;
    // Include an optional supplement: @key[p. 4]
    if (masked[end] === "[") {
      let depth = 0;
      for (let i = end; i < masked.length; i++) {
        if (masked[i] === "[") depth++;
        else if (masked[i] === "]" && --depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    out.push({ start, end, key, keyIndex: start + 1, command: "@" });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Citation keys used in Typst markup (`@key`, `#cite(<key>)`, `#cite(label("key"))`). */
export function extractTypstCitations(text: string, knownLabels: Set<string> = new Set()): CitationOccurrence[] {
  const labels = new Set([...knownLabels, ...collectTypstLabels(text)]);
  const toLine = lineIndex(text);
  return scanTypst(text, labels).map((m) => ({ key: m.key, command: m.command, index: m.keyIndex, line: toLine(m.keyIndex) }));
}

function resolveAllowed(key: string, allowed: Set<string>, lower: Map<string, string>): string | undefined {
  if (allowed.has(key)) return key;
  return lower.get(key.toLowerCase());
}

export interface GuardrailInput {
  text: string;
  engine: "latex" | "typst";
  /** Keys present in the project's library or retrieved live from an authoritative API this session. */
  allowedKeys: Set<string>;
  /** Typst document labels (so @fig:x cross-references are never treated as citations). */
  knownLabels?: Set<string>;
}

export interface GuardrailResult {
  text: string;
  /** Unknown keys that were stripped (unique, in order of first appearance). */
  removedKeys: string[];
  /** Allowed keys that remain cited (unique, in order). */
  keptKeys: string[];
}

/** Strip every citation key that is not in the allowed set and mark the spot visibly. */
export function enforceCitationGuardrail({ text, engine, allowedKeys, knownLabels }: GuardrailInput): GuardrailResult {
  const lower = new Map([...allowedKeys].map((k) => [k.toLowerCase(), k]));
  const removed: string[] = [];
  const kept: string[] = [];
  const note = (arr: string[], k: string) => {
    if (!arr.includes(k)) arr.push(k);
  };
  let out = "";
  let cursor = 0;

  if (engine === "latex") {
    for (const m of scanLatex(text)) {
      const good: string[] = [];
      let bad = 0;
      for (const { key } of m.keys) {
        if (key === "*") {
          good.push(key);
          continue;
        }
        const resolved = resolveAllowed(key, allowedKeys, lower);
        if (resolved) {
          good.push(resolved);
          note(kept, resolved);
        } else {
          bad++;
          note(removed, key);
        }
      }
      const unchanged = bad === 0 && good.every((k, i) => k === m.keys[i]?.key);
      if (unchanged) continue;
      out += text.slice(cursor, m.start);
      const rebuilt = good.length ? `\\${m.command}${m.star}${m.opts}{${good.join(",")}}` : "";
      if (m.command === "nocite") out += rebuilt;
      else if (bad === 0) out += rebuilt;
      else out += rebuilt ? `${rebuilt} ${LATEX_MARKER}` : LATEX_MARKER;
      cursor = m.end;
    }
  } else {
    const labels = new Set([...(knownLabels ?? []), ...collectTypstLabels(text)]);
    for (const m of scanTypst(text, labels)) {
      if (m.start < cursor) continue;
      const resolved = resolveAllowed(m.key, allowedKeys, lower);
      if (resolved) {
        note(kept, resolved);
        if (resolved === m.key) continue;
        out += text.slice(cursor, m.keyIndex) + resolved;
        cursor = m.keyIndex + m.key.length;
        continue;
      }
      note(removed, m.key);
      out += text.slice(cursor, m.start) + TYPST_MARKER;
      cursor = m.end;
    }
  }
  out += text.slice(cursor);
  return { text: out, removedKeys: removed, keptKeys: kept };
}

const NOT_NAMES = new Set([
  "In", "The", "Table", "Figure", "Fig", "Section", "Sec", "Eq", "Equation", "Since", "From", "As", "See", "Year",
  "Version", "Appendix", "Chapter", "Algorithm", "Step", "Phase", "Stage", "Release", "Update", "Before", "After", "Until",
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
]);

/**
 * Heuristic: plain-text author–year mentions ("Smith et al. (2020)", "(Smith and Doe, 2019)") that are
 * not backed by a cite command. Returned as warnings, never auto-edited.
 */
export function findUncitedAuthorYearClaims(text: string): string[] {
  const masked = maskLatexComments(text).replace(LATEX_CITE_RE, (m) => " ".repeat(m.length));
  const name = "[A-Z][\\p{L}'’\\-]+";
  const multi = `${name}(?:\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+${name})`;
  const patterns = [
    new RegExp(`\\b(${multi})\\s*\\((\\d{4}[a-z]?)\\)`, "gu"),
    new RegExp(`\\b(${name})\\s*\\((\\d{4}[a-z]?)\\)`, "gu"),
    new RegExp(`\\((${multi}|${name}),\\s*(\\d{4}[a-z]?)(?:;[^)]*)?\\)`, "gu"),
  ];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const re of patterns) {
    for (const m of masked.matchAll(re)) {
      const first = m[1].split(/\s+/)[0];
      if (NOT_NAMES.has(first)) continue;
      const year = parseInt(m[2], 10);
      if (year < 1800 || year > 2100) continue;
      const s = m[0].trim();
      if ([...seen].some((x) => x.includes(s) || s.includes(x))) continue;
      seen.add(s);
      found.push(s);
    }
  }
  return found;
}
