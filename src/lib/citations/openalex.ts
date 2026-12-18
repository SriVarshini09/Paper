import { fetchJson, openAlexMailto, type FetchOptions } from "./http";
import { arxivIdFromDoi, normalizeArxivId, normalizeDoi } from "./identifiers";
import { cleanText, parseYear, splitName } from "./normalize";
import type { PaperRecord, SearchOptions } from "./types";

const BASE = "https://api.openalex.org";

interface OpenAlexLocation {
  landing_page_url?: string | null;
  pdf_url?: string | null;
  source?: { display_name?: string | null; type?: string | null } | null;
}

export interface OpenAlexWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  publication_date?: string | null;
  type?: string | null;
  type_crossref?: string | null;
  authorships?: { author?: { display_name?: string | null } | null; raw_author_name?: string | null }[];
  primary_location?: OpenAlexLocation | null;
  locations?: OpenAlexLocation[];
  best_oa_location?: OpenAlexLocation | null;
  ids?: Record<string, string | undefined>;
  biblio?: { volume?: string | null; issue?: string | null; first_page?: string | null; last_page?: string | null };
  cited_by_count?: number;
  abstract_inverted_index?: Record<string, number[]> | null;
}

/** Rebuild plain-text abstract from OpenAlex's inverted index. */
export function reconstructAbstract(index: Record<string, number[]> | null | undefined): string | undefined {
  if (!index) return undefined;
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const p of positions) words[p] = word;
  }
  const text = words.filter((w) => w !== undefined).join(" ").replace(/\s+/g, " ").trim();
  return text || undefined;
}

function shortId(id: string): string {
  return id.replace(/^https?:\/\/openalex\.org\//i, "").toUpperCase();
}

function findArxivId(work: OpenAlexWork, doi?: string): string | undefined {
  if (doi) {
    const fromDoi = arxivIdFromDoi(doi);
    if (fromDoi) return fromDoi;
  }
  const locs = [work.primary_location, work.best_oa_location, ...(work.locations ?? [])];
  for (const loc of locs) {
    for (const url of [loc?.landing_page_url, loc?.pdf_url]) {
      const m = url?.match(/arxiv\.org\/(?:abs|pdf)\/([^\s?#]+?)(?:\.pdf)?$/i);
      if (m) return normalizeArxivId(m[1]);
    }
  }
  return undefined;
}

function entryTypeFor(work: OpenAlexWork, venueType?: string | null): PaperRecord["entryType"] {
  const t = (work.type_crossref || work.type || "").toLowerCase();
  if (t.includes("proceedings") || venueType === "conference") return "inproceedings";
  if (t === "book-chapter") return "incollection";
  if (t === "book" || t === "monograph") return "book";
  if (t === "dissertation") return "phdthesis";
  if (t === "report") return "techreport";
  if (t === "preprint" || t === "posted-content" || venueType === "repository") return "misc";
  if (t === "journal-article" || t === "article" || t === "review" || t === "letter") return "article";
  return "misc";
}

export function parseOpenAlexWork(work: OpenAlexWork): PaperRecord {
  const doiRaw = work.doi || work.ids?.doi;
  const doi = doiRaw ? normalizeDoi(doiRaw) : undefined;
  const arxivId = findArxivId(work, doi);
  const source = work.primary_location?.source;
  let venue = cleanText(source?.display_name ?? undefined);
  if (!venue && arxivId) venue = "arXiv";
  const first = work.biblio?.first_page;
  const last = work.biblio?.last_page;
  const id = shortId(work.id);
  return {
    source: "openalex",
    sourceId: id,
    openalexId: id,
    title: cleanText(work.title ?? work.display_name ?? undefined) ?? "Untitled",
    authors: (work.authorships ?? [])
      .map((a) => a.author?.display_name || a.raw_author_name)
      .filter((n): n is string => !!n)
      .map(splitName),
    year: parseYear(work.publication_year ?? work.publication_date),
    venue,
    doi,
    arxivId,
    url: doi ? `https://doi.org/${doi}` : (work.primary_location?.landing_page_url ?? undefined) || undefined,
    abstract: reconstructAbstract(work.abstract_inverted_index),
    citationCount: work.cited_by_count,
    entryType: entryTypeFor(work, source?.type),
    volume: work.biblio?.volume ?? undefined,
    issue: work.biblio?.issue ?? undefined,
    pages: first ? (last && last !== first ? `${first}--${last}` : first) : undefined,
  };
}

function withMailto(params: URLSearchParams) {
  const mailto = openAlexMailto();
  if (mailto) params.set("mailto", mailto);
  return params;
}

export async function searchOpenAlex(query: string, opts: SearchOptions = {}): Promise<PaperRecord[]> {
  const params = withMailto(new URLSearchParams({ search: query, "per-page": String(Math.min(opts.limit ?? 10, 50)) }));
  const filters: string[] = [];
  if (opts.yearFrom) filters.push(`from_publication_date:${opts.yearFrom}-01-01`);
  if (opts.yearTo) filters.push(`to_publication_date:${opts.yearTo}-12-31`);
  if (filters.length) params.set("filter", filters.join(","));
  const data = await fetchJson<{ results?: OpenAlexWork[] }>(`${BASE}/works?${params}`, { signal: opts.signal });
  return (data.results ?? []).map(parseOpenAlexWork);
}

export async function fetchOpenAlex(idOrUrl: string, opts: FetchOptions = {}): Promise<PaperRecord | null> {
  const m = idOrUrl.match(/(W\d+)/i);
  if (!m) return null;
  const params = withMailto(new URLSearchParams());
  const qs = params.toString();
  const work = await fetchJson<OpenAlexWork>(`${BASE}/works/${m[1].toUpperCase()}${qs ? `?${qs}` : ""}`, opts);
  return parseOpenAlexWork(work);
}

export async function fetchOpenAlexByDoi(doi: string, opts: FetchOptions = {}): Promise<PaperRecord | null> {
  const params = withMailto(new URLSearchParams());
  const qs = params.toString();
  const work = await fetchJson<OpenAlexWork>(
    `${BASE}/works/doi:${encodeURI(normalizeDoi(doi))}${qs ? `?${qs}` : ""}`,
    opts,
  );
  return parseOpenAlexWork(work);
}
