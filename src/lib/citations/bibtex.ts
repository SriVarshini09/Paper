import { normalizeArxivId, normalizeDoi } from "./identifiers";
import { parseYear, splitName } from "./normalize";
import type { PaperAuthor, PaperRecord } from "./types";

// ───────────────────────────── Cite keys ─────────────────────────────

const STOPWORDS = new Set([
  "a", "an", "the", "on", "of", "in", "for", "to", "and", "with", "towards", "toward", "via", "from", "at", "by",
  "is", "are", "be", "do", "does", "can", "how", "what", "why", "when", "we", "our", "using", "into", "about",
]);

function asciiSlug(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[øØ]/g, "o")
    .replace(/[æÆ]/g, "ae")
    .replace(/[łŁ]/g, "l")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** `vaswani2017attention`; deduplicated against existing keys with a/b/c… suffixes. */
export function generateCiteKey(record: Pick<PaperRecord, "authors" | "year" | "title">, existingKeys: Set<string>): string {
  const family = record.authors[0]?.family ?? "anon";
  const name = asciiSlug(family.split(/\s+/).pop() ?? family) || "anon";
  const year = record.year ? String(record.year) : "nd";
  const word =
    record.title
      .split(/[\s\-–—:/]+/)
      .map(asciiSlug)
      .find((w) => w.length > 2 && !STOPWORDS.has(w)) ?? "";
  const base = `${name}${year}${word}`;
  const taken = new Set([...existingKeys].map((k) => k.toLowerCase()));
  if (!taken.has(base)) return base;
  for (let i = 0; i < 26 * 27; i++) {
    const suffix = i < 26 ? String.fromCharCode(97 + i) : `${String.fromCharCode(97 + Math.floor(i / 26) - 1)}${String.fromCharCode(97 + (i % 26))}`;
    if (!taken.has(base + suffix)) return base + suffix;
  }
  return `${base}${Date.now().toString(36)}`;
}

// ───────────────────────────── Serialisation ─────────────────────────────

function bracesBalanced(s: string): boolean {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

function escapeTextSegment(s: string): string {
  return s.replace(/(?<!\\)([&%#_])/g, "\\$1").replace(/(?<!\\)\$/g, "\\$");
}

/**
 * Escape a metadata value for a BibTeX field: LaTeX specials outside math are escaped,
 * balanced inline math ($...$) is kept, Unicode is preserved, unbalanced braces are neutralised.
 */
export function escapeBibValue(raw: string): string {
  const value = raw.replace(/\s+/g, " ").trim();
  const parts: string[] = [];
  const mathRe = /\$[^$]+\$/g;
  let last = 0;
  for (const m of value.matchAll(mathRe)) {
    parts.push(escapeTextSegment(value.slice(last, m.index)));
    parts.push(bracesBalanced(m[0]) ? m[0] : escapeTextSegment(m[0]));
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(escapeTextSegment(value.slice(last)));
  let out = parts.join("");
  if (!bracesBalanced(out)) out = out.replace(/(?<!\\)([{}])/g, "\\$1");
  return out;
}

function formatBibAuthor(a: PaperAuthor): string {
  const family = escapeBibValue(a.family);
  if (!a.given) return /\s/.test(a.family) ? `{${family}}` : family;
  return `${family}, ${escapeBibValue(a.given)}`;
}

/** Serialise a verified record as a BibTeX entry. */
export function toBibtex(record: PaperRecord, key: string): string {
  const fields: [string, string][] = [];
  const add = (name: string, value: string | number | undefined | null, raw = false) => {
    if (value === undefined || value === null || value === "") return;
    fields.push([name, raw ? String(value) : escapeBibValue(String(value))]);
  };
  fields.push(["title", `{${escapeBibValue(record.title)}}`]);
  if (record.authors.length) fields.push(["author", record.authors.map(formatBibAuthor).join(" and ")]);
  const isArxivPreprint = !!record.arxivId && (record.entryType === "misc" || !record.venue || record.venue === "arXiv");
  switch (record.entryType) {
    case "article":
      add("journal", isArxivPreprint && record.arxivId ? `arXiv preprint arXiv:${record.arxivId}` : record.venue);
      break;
    case "inproceedings":
    case "incollection":
      add("booktitle", record.venue);
      break;
    case "phdthesis":
      add("school", record.venue ?? record.publisher);
      break;
    case "techreport":
      add("institution", record.venue ?? record.publisher);
      break;
    default:
      if (isArxivPreprint && record.arxivId) add("howpublished", `arXiv preprint arXiv:${record.arxivId}`);
      else add("howpublished", record.venue);
  }
  add("year", record.year);
  add("volume", record.volume);
  add("number", record.issue);
  add("pages", record.pages);
  if (record.entryType !== "phdthesis" && record.entryType !== "techreport") add("publisher", record.publisher);
  add("doi", record.doi, true);
  if (record.arxivId) {
    add("eprint", record.arxivId, true);
    add("archivePrefix", "arXiv", true);
    add("primaryClass", record.arxivPrimaryClass, true);
  }
  add("url", record.url ?? (record.doi ? `https://doi.org/${record.doi}` : undefined), true);
  const width = Math.max(...fields.map(([n]) => n.length));
  const body = fields.map(([n, v]) => `  ${n.padEnd(width)} = {${v}}`).join(",\n");
  return `@${record.entryType}{${key},\n${body}\n}\n`;
}

// ───────────────────────────── Parsing ─────────────────────────────

export interface BibEntry {
  type: string;
  key: string;
  /** Lower-cased field names → raw value (outer delimiters removed, inner braces kept, macros expanded). */
  fields: Record<string, string>;
  raw: string;
  /** 1-based line of the `@` that opens the entry. */
  startLine: number;
}

const MONTHS: Record<string, string> = {
  jan: "January", feb: "February", mar: "March", apr: "April", may: "May", jun: "June",
  jul: "July", aug: "August", sep: "September", oct: "October", nov: "November", dec: "December",
};

class BibScanner {
  i = 0;
  constructor(readonly s: string) {}
  get done() {
    return this.i >= this.s.length;
  }
  peek() {
    return this.s[this.i];
  }
  skipWs() {
    while (!this.done) {
      const ch = this.s[this.i];
      if (ch === "%") {
        // biber treats % as a line comment inside entries
        while (!this.done && this.s[this.i] !== "\n") this.i++;
      } else if (/\s/.test(ch)) this.i++;
      else break;
    }
  }
  ident(): string {
    const start = this.i;
    while (!this.done && /[^\s{}(),=#"%@]/.test(this.s[this.i])) this.i++;
    return this.s.slice(start, this.i);
  }
  /** Reads a {...} group starting at an opening brace; returns the inner text. */
  braced(): string {
    if (this.s[this.i] !== "{") throw new Error("expected {");
    let depth = 0;
    const start = this.i + 1;
    for (; this.i < this.s.length; this.i++) {
      const ch = this.s[this.i];
      if (ch === "\\") {
        this.i++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        const inner = this.s.slice(start, this.i);
        this.i++;
        return inner;
      }
    }
    throw new Error("unterminated {");
  }
  quoted(): string {
    if (this.s[this.i] !== '"') throw new Error('expected "');
    this.i++;
    const start = this.i;
    let depth = 0;
    for (; this.i < this.s.length; this.i++) {
      const ch = this.s[this.i];
      if (ch === "\\") {
        this.i++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === '"' && depth === 0) {
        const inner = this.s.slice(start, this.i);
        this.i++;
        return inner;
      }
    }
    throw new Error('unterminated "');
  }
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function readValue(sc: BibScanner, macros: Map<string, string>): string {
  const parts: string[] = [];
  for (;;) {
    sc.skipWs();
    const ch = sc.peek();
    if (ch === "{") parts.push(sc.braced());
    else if (ch === '"') parts.push(sc.quoted());
    else {
      const id = sc.ident();
      if (!id) throw new Error("expected value");
      if (/^\d+$/.test(id)) parts.push(id);
      else parts.push(macros.get(id.toLowerCase()) ?? MONTHS[id.toLowerCase()] ?? id);
    }
    sc.skipWs();
    if (sc.peek() === "#") {
      sc.i++;
      continue;
    }
    return parts.join("");
  }
}

/** Find the next `@` that is not inside a %-comment line (outside entries). */
function nextAt(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "%") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "@") return i;
    i++;
  }
  return -1;
}

/** Tolerant BibTeX parser: @string macros, # concatenation, nested braces, quotes, comments, CRLF. */
export function parseBibtex(input: string): BibEntry[] {
  const text = input.replace(/\r\n?/g, "\n");
  const entries: BibEntry[] = [];
  const macros = new Map<string, string>();
  let pos = 0;
  for (;;) {
    const at = nextAt(text, pos);
    if (at < 0) break;
    const sc = new BibScanner(text);
    sc.i = at + 1;
    try {
      sc.skipWs();
      const type = sc.ident().toLowerCase();
      sc.skipWs();
      const open = sc.peek();
      if (!type || (open !== "{" && open !== "(")) {
        pos = at + 1;
        continue;
      }
      const close = open === "{" ? "}" : ")";
      if (type === "comment" || type === "preamble") {
        if (open === "{") sc.braced();
        else {
          while (!sc.done && sc.peek() !== ")") sc.i++;
          sc.i++;
        }
        pos = sc.i;
        continue;
      }
      sc.i++; // consume opener
      if (type === "string") {
        sc.skipWs();
        const name = sc.ident().toLowerCase();
        sc.skipWs();
        if (sc.peek() !== "=") throw new Error("expected =");
        sc.i++;
        macros.set(name, readValue(sc, macros));
        sc.skipWs();
        if (sc.peek() === close) sc.i++;
        pos = sc.i;
        continue;
      }
      sc.skipWs();
      const keyStart = sc.i;
      while (!sc.done && sc.peek() !== "," && sc.peek() !== close && sc.peek() !== "\n") sc.i++;
      const key = text.slice(keyStart, sc.i).trim();
      const fields: Record<string, string> = {};
      for (;;) {
        sc.skipWs();
        if (sc.peek() === ",") {
          sc.i++;
          continue;
        }
        if (sc.peek() === close) {
          sc.i++;
          break;
        }
        if (sc.done || sc.peek() === "@") throw new Error("unterminated entry");
        const name = sc.ident().toLowerCase();
        if (!name) throw new Error("expected field name");
        sc.skipWs();
        if (sc.peek() !== "=") throw new Error(`expected = after ${name}`);
        sc.i++;
        fields[name] = readValue(sc, macros).replace(/\s+/g, " ").trim();
      }
      if (key) {
        entries.push({ type, key, fields, raw: text.slice(at, sc.i), startLine: lineAt(text, at) });
      }
      pos = sc.i;
    } catch {
      // Malformed entry: resume scanning after this '@' so one bad entry never hides the rest.
      pos = at + 1;
    }
  }
  return entries;
}

// ───────────────────────────── Field helpers ─────────────────────────────

const ACCENTS: Record<string, Record<string, string>> = {
  "'": { a: "á", e: "é", i: "í", o: "ó", u: "ú", y: "ý", c: "ć", n: "ń", s: "ś", z: "ź", A: "Á", E: "É", I: "Í", O: "Ó", U: "Ú", C: "Ć", S: "Ś", Z: "Ź" },
  "`": { a: "à", e: "è", i: "ì", o: "ò", u: "ù", A: "À", E: "È", O: "Ò", U: "Ù" },
  '"': { a: "ä", e: "ë", i: "ï", o: "ö", u: "ü", y: "ÿ", A: "Ä", E: "Ë", I: "Ï", O: "Ö", U: "Ü" },
  "^": { a: "â", e: "ê", i: "î", o: "ô", u: "û", A: "Â", E: "Ê", I: "Î", O: "Ô", U: "Û" },
  "~": { a: "ã", n: "ñ", o: "õ", A: "Ã", N: "Ñ", O: "Õ" },
  c: { c: "ç", C: "Ç", s: "ş", S: "Ş" },
  v: { c: "č", s: "š", z: "ž", r: "ř", e: "ě", C: "Č", S: "Š", Z: "Ž", R: "Ř" },
  u: { a: "ă", g: "ğ", A: "Ă", G: "Ğ" },
  H: { o: "ő", u: "ű", O: "Ő", U: "Ű" },
};
const SYMBOLS: Record<string, string> = { ss: "ß", o: "ø", O: "Ø", aa: "å", AA: "Å", ae: "æ", AE: "Æ", l: "ł", L: "Ł", i: "ı" };

/** Human-readable form of a BibTeX value: accents → Unicode, braces and escapes removed. */
export function cleanBibValue(value: string): string {
  let s = value;
  s = s.replace(/\\([`'"^~])\s*\{?\\?([A-Za-z])\}?/g, (m, acc: string, ch: string) => ACCENTS[acc]?.[ch] ?? ch);
  s = s.replace(/\\([cvuH])\s*\{([A-Za-z])\}/g, (m, acc: string, ch: string) => ACCENTS[acc]?.[ch] ?? ch);
  s = s.replace(/\\(ss|aa|AA|ae|AE|o|O|l|L|i)\b\s*/g, (m, sym: string) => SYMBOLS[sym] ?? m);
  s = s.replace(/\\([&%$#_{}])/g, "$1");
  s = s.replace(/\\(?:textit|textbf|emph|textsc|texttt|mathrm|mbox|text)\s*/g, "");
  s = s.replace(/\\([A-Za-z]+)/g, "$1");
  s = s.replace(/[{}]/g, "");
  s = s.replace(/~/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

function splitTopLevel(value: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth === 0) {
      sep.lastIndex = 0;
      const m = sep.exec(value.slice(i));
      if (m && m.index === 0) {
        out.push(value.slice(start, i));
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  out.push(value.slice(start));
  return out.map((p) => p.trim()).filter(Boolean);
}

/** Authors of an entry as "Last, First" strings (corporate names kept whole). */
export function bibEntryAuthors(fields: Record<string, string>): string[] {
  const raw = fields.author ?? fields.editor;
  if (!raw) return [];
  return splitTopLevel(raw, /^\s+and\s+/i).map((name) => {
    const trimmed = name.trim();
    if (/^\{.*\}$/.test(trimmed) && bracesBalanced(trimmed.slice(1, -1))) return cleanBibValue(trimmed);
    const commaParts = splitTopLevel(trimmed, /^,/);
    if (commaParts.length >= 2) {
      const last = cleanBibValue(commaParts[0]);
      const first = cleanBibValue(commaParts[commaParts.length - 1]);
      const jr = commaParts.length === 3 ? `, ${cleanBibValue(commaParts[1])}` : "";
      return first ? `${last}${jr}, ${first}` : last;
    }
    const a = splitName(cleanBibValue(trimmed));
    return a.given ? `${a.family}, ${a.given}` : a.family;
  });
}

/** Identifier / matching hints for verifying an imported entry against an authoritative source. */
export function bibEntryToHints(entry: Pick<BibEntry, "fields">): { doi?: string; arxivId?: string; title?: string; year?: number } {
  const f = entry.fields;
  let doi = f.doi ? normalizeDoi(cleanBibValue(f.doi)) : undefined;
  if (!doi && f.url) {
    const m = f.url.match(/doi\.org\/(10\.\d{4,9}\/\S+)/i);
    if (m) doi = normalizeDoi(m[1]);
  }
  let arxivId: string | undefined;
  const eprint = f.eprint ? cleanBibValue(f.eprint) : undefined;
  const prefix = (f.archiveprefix ?? f.eprinttype ?? "").toLowerCase();
  if (eprint && (prefix === "arxiv" || /^\d{4}\.\d{4,5}(v\d+)?$/.test(eprint) || /^[a-z-]+\/\d{7}/.test(eprint))) {
    arxivId = normalizeArxivId(eprint);
  }
  if (!arxivId) {
    const hay = [f.journal, f.howpublished, f.note, f.url, f.archivePrefix].filter(Boolean).join(" ");
    const m = hay.match(/arxiv[:\s/]+(?:abs\/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7})/i) ?? hay.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i);
    if (m) arxivId = normalizeArxivId(m[1]);
  }
  if (!arxivId && doi) {
    const m = doi.match(/^10\.48550\/arxiv\.(.+)$/i);
    if (m) arxivId = normalizeArxivId(m[1]);
  }
  const title = f.title ? cleanBibValue(f.title) : undefined;
  const year = parseYear(f.year ?? f.date);
  return { doi, arxivId, title, year };
}

/** Flatten an imported entry into citation-table fields (unverified until checked against an API). */
export function bibEntryToCitation(entry: BibEntry): {
  citeKey: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  bibtex: string;
  abstract?: string;
} {
  const hints = bibEntryToHints(entry);
  const f = entry.fields;
  const venue = f.journal ?? f.booktitle ?? f.howpublished ?? f.publisher ?? f.school ?? f.institution;
  return {
    citeKey: entry.key,
    title: hints.title ?? "Untitled",
    authors: bibEntryAuthors(f),
    year: hints.year,
    venue: venue ? cleanBibValue(venue) : undefined,
    doi: hints.doi,
    arxivId: hints.arxivId,
    url: f.url ? cleanBibValue(f.url) : hints.doi ? `https://doi.org/${hints.doi}` : hints.arxivId ? `https://arxiv.org/abs/${hints.arxivId}` : undefined,
    bibtex: entry.raw.trim() + "\n",
    abstract: f.abstract ? cleanBibValue(f.abstract) : undefined,
  };
}

/** "Smith", "Smith and Doe", "Smith et al." from "Last, First" strings or structured authors. */
export function formatAuthorsShort(authors: (string | PaperAuthor)[]): string {
  const families = authors.map((a) => (typeof a === "string" ? (a.includes(",") ? a.split(",")[0] : (splitName(a).family)) : a.family).trim());
  if (families.length === 0) return "Anonymous";
  if (families.length === 1) return families[0];
  if (families.length === 2) return `${families[0]} and ${families[1]}`;
  return `${families[0]} et al.`;
}
