import { XMLParser } from "fast-xml-parser";
import { fetchText, type FetchOptions } from "./http";
import { arxivVersion, isArxivId, normalizeArxivId, normalizeDoi } from "./identifiers";
import { cleanText, parseYear, splitName } from "./normalize";
import type { PaperRecord, SearchOptions } from "./types";

const BASE = "https://export.arxiv.org/api/query";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ["entry", "author", "link", "category"].includes(name),
});

type XmlNode = string | { "#text"?: string; [k: string]: unknown } | undefined;

function text(node: XmlNode): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  const t = node["#text"];
  return typeof t === "string" ? t : undefined;
}

interface AtomEntry {
  id?: XmlNode;
  title?: XmlNode;
  summary?: XmlNode;
  published?: XmlNode;
  updated?: XmlNode;
  author?: { name?: XmlNode }[];
  link?: { "@_href"?: string; "@_title"?: string; "@_rel"?: string }[];
  "arxiv:doi"?: XmlNode;
  "arxiv:journal_ref"?: XmlNode;
  "arxiv:primary_category"?: { "@_term"?: string };
  category?: { "@_term"?: string }[];
}

/** Parse an arXiv Atom feed into records (error entries are skipped). */
export function parseArxivAtom(xml: string): PaperRecord[] {
  const doc = parser.parse(xml) as { feed?: { entry?: AtomEntry[] } };
  const entries = doc.feed?.entry ?? [];
  const out: PaperRecord[] = [];
  for (const entry of entries) {
    const idUrl = text(entry.id) ?? "";
    const m = idUrl.match(/arxiv\.org\/abs\/(.+)$/i);
    if (!m || /api\/errors/i.test(idUrl)) continue;
    const rawId = m[1].trim();
    const title = cleanText(text(entry.title));
    if (!title || title.toLowerCase() === "error") continue;
    const arxivId = normalizeArxivId(rawId);
    const version = arxivVersion(rawId);
    const doiText = text(entry["arxiv:doi"]);
    const journalRef = cleanText(text(entry["arxiv:journal_ref"]));
    const primary = entry["arxiv:primary_category"]?.["@_term"] ?? entry.category?.[0]?.["@_term"];
    out.push({
      source: "arxiv",
      sourceId: arxivId,
      arxivId,
      title,
      authors: (entry.author ?? [])
        .map((a) => cleanText(text(a.name)))
        .filter((n): n is string => !!n)
        .map(splitName),
      year: parseYear(text(entry.published)),
      venue: journalRef ?? "arXiv",
      doi: doiText ? normalizeDoi(doiText) : undefined,
      url: `https://arxiv.org/abs/${arxivId}${version ?? ""}`,
      abstract: cleanText(text(entry.summary)),
      entryType: journalRef ? "article" : "misc",
      arxivPrimaryClass: primary || undefined,
    });
  }
  return out;
}

// arXiv's Lucene index drops stopwords, so ANDing them (e.g. `all:of`) yields zero hits.
const ARXIV_STOPWORDS = new Set([
  "a", "an", "and", "or", "not", "the", "of", "for", "in", "on", "to", "with", "by", "via", "from", "at", "as",
  "is", "are", "be", "into", "its", "it", "this", "that", "using",
]);

/** Build an arXiv API search_query from free text (terms are ANDed; quoted phrases preserved). */
export function buildArxivQuery(query: string, opts: Pick<SearchOptions, "yearFrom" | "yearTo"> = {}): string {
  const parts: string[] = [];
  const phraseRe = /"([^"]+)"/g;
  for (const m of query.matchAll(phraseRe)) parts.push(`all:"${m[1].trim()}"`);
  const rest = query.replace(phraseRe, " ");
  // Hyphenated words are split too: `all:low-rank` matches nothing, `all:low AND all:rank` does.
  for (const term of rest.split(/[\s\-–—/]+/)) {
    const t = term.replace(/[^\p{L}\p{N}.]/gu, "").replace(/^\.+|\.+$/g, "");
    if (t.length > 1 && !ARXIV_STOPWORDS.has(t.toLowerCase())) parts.push(`all:${t}`);
  }
  let q = parts.join(" AND ") || "all:*";
  if (opts.yearFrom || opts.yearTo) {
    const from = opts.yearFrom ?? 1991;
    const to = opts.yearTo ?? new Date().getUTCFullYear();
    q += ` AND submittedDate:[${from}01010000 TO ${to}12312359]`;
  }
  return q;
}

export async function searchArxiv(query: string, opts: SearchOptions = {}): Promise<PaperRecord[]> {
  const params = new URLSearchParams({
    search_query: buildArxivQuery(query, opts),
    start: "0",
    max_results: String(Math.min(opts.limit ?? 10, 50)),
    sortBy: "relevance",
    sortOrder: "descending",
  });
  const xml = await fetchText(`${BASE}?${params}`, { signal: opts.signal, timeoutMs: 15_000 });
  return parseArxivAtom(xml);
}

export async function fetchArxiv(id: string, opts: FetchOptions = {}): Promise<PaperRecord | null> {
  const cleaned = id
    .trim()
    .replace(/^https?:\/\/(www\.|export\.)?arxiv\.org\/(abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arxiv:\s*/i, "");
  if (!isArxivId(cleaned)) return null;
  // Request the exact version when one was given, otherwise the latest.
  const params = new URLSearchParams({ id_list: cleaned, max_results: "1" });
  const xml = await fetchText(`${BASE}?${params}`, { timeoutMs: 15_000, ...opts });
  const [record] = parseArxivAtom(xml);
  return record ?? null;
}
