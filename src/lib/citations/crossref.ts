import { crossrefMailto, fetchJson, type FetchOptions } from "./http";
import { arxivIdFromDoi, normalizeDoi } from "./identifiers";
import { cleanText, parseYear, stripTags } from "./normalize";
import type { PaperRecord, SearchOptions } from "./types";

const BASE = "https://api.crossref.org";

export interface CrossrefWork {
  DOI: string;
  type?: string;
  title?: string[];
  subtitle?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  "container-title"?: string[];
  "short-container-title"?: string[];
  issued?: { "date-parts"?: (number | null)[][] };
  published?: { "date-parts"?: (number | null)[][] };
  "published-print"?: { "date-parts"?: (number | null)[][] };
  "published-online"?: { "date-parts"?: (number | null)[][] };
  page?: string;
  volume?: string;
  issue?: string;
  publisher?: string;
  URL?: string;
  abstract?: string;
  "is-referenced-by-count"?: number;
}

const TYPE_MAP: Record<string, PaperRecord["entryType"]> = {
  "journal-article": "article",
  "proceedings-article": "inproceedings",
  "book-chapter": "incollection",
  "book-section": "incollection",
  "reference-entry": "incollection",
  book: "book",
  monograph: "book",
  "edited-book": "book",
  "reference-book": "book",
  dissertation: "phdthesis",
  report: "techreport",
  "posted-content": "misc",
};

function yearOf(work: CrossrefWork): number | undefined {
  for (const field of [work.issued, work.published, work["published-print"], work["published-online"]]) {
    const y = field?.["date-parts"]?.[0]?.[0];
    const parsed = parseYear(y ?? undefined);
    if (parsed) return parsed;
  }
  return undefined;
}

export function parseCrossrefWork(work: CrossrefWork): PaperRecord {
  const doi = normalizeDoi(work.DOI);
  const baseTitle = cleanText(stripTags(work.title?.[0] ?? "")) ?? "Untitled";
  const subtitle = cleanText(stripTags(work.subtitle?.[0] ?? ""));
  const title = subtitle && !baseTitle.toLowerCase().includes(subtitle.toLowerCase()) ? `${baseTitle}: ${subtitle}` : baseTitle;
  return {
    source: "crossref",
    sourceId: doi,
    doi,
    arxivId: arxivIdFromDoi(doi),
    title,
    authors: (work.author ?? [])
      .map((a) => (a.family ? { given: cleanText(a.given), family: a.family.trim() } : a.name ? { family: a.name.trim() } : null))
      .filter((a): a is { given: string | undefined; family: string } => !!a)
      .map((a) => (a.given ? { given: a.given, family: a.family } : { family: a.family })),
    year: yearOf(work),
    venue: cleanText(stripTags(work["container-title"]?.[0] ?? "")) ?? undefined,
    url: `https://doi.org/${doi}`,
    abstract: work.abstract ? cleanText(stripTags(work.abstract.replace(/<jats:title>[^<]*<\/jats:title>/gi, " "))) : undefined,
    citationCount: work["is-referenced-by-count"],
    entryType: TYPE_MAP[work.type ?? ""] ?? (work["container-title"]?.length ? "article" : "misc"),
    volume: work.volume,
    issue: work.issue,
    pages: work.page ? work.page.replace(/\s*[-–—]+\s*/, "--") : undefined,
    publisher: cleanText(work.publisher),
  };
}

function baseParams(): URLSearchParams {
  const params = new URLSearchParams();
  const mailto = crossrefMailto();
  if (mailto) params.set("mailto", mailto);
  return params;
}

export async function searchCrossref(query: string, opts: SearchOptions = {}): Promise<PaperRecord[]> {
  const params = baseParams();
  params.set("query.bibliographic", query);
  params.set("rows", String(Math.min(opts.limit ?? 10, 50)));
  const filters: string[] = [];
  if (opts.yearFrom) filters.push(`from-pub-date:${opts.yearFrom}`);
  if (opts.yearTo) filters.push(`until-pub-date:${opts.yearTo}`);
  if (filters.length) params.set("filter", filters.join(","));
  const data = await fetchJson<{ message?: { items?: CrossrefWork[] } }>(`${BASE}/works?${params}`, { signal: opts.signal });
  return (data.message?.items ?? []).filter((w) => w.title?.length).map(parseCrossrefWork);
}

export async function fetchCrossref(doi: string, opts: FetchOptions = {}): Promise<PaperRecord | null> {
  const params = baseParams();
  const qs = params.toString();
  const data = await fetchJson<{ message?: CrossrefWork }>(
    `${BASE}/works/${encodeURIComponent(normalizeDoi(doi))}${qs ? `?${qs}` : ""}`,
    opts,
  );
  return data.message ? parseCrossrefWork(data.message) : null;
}
