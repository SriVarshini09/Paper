import { fetchJson, s2Headers, type FetchOptions } from "./http";
import { normalizeArxivId, normalizeDoi } from "./identifiers";
import { cleanText, parseYear, splitName } from "./normalize";
import type { PaperRecord, SearchOptions } from "./types";

const BASE = "https://api.semanticscholar.org/graph/v1";
export const S2_FIELDS = "title,authors,year,venue,externalIds,abstract,url,citationCount,publicationTypes,journal";

export interface S2Paper {
  paperId: string;
  title?: string | null;
  abstract?: string | null;
  venue?: string | null;
  year?: number | null;
  url?: string | null;
  citationCount?: number | null;
  authors?: { authorId?: string | null; name?: string | null }[];
  externalIds?: Record<string, string | number | null | undefined> | null;
  publicationTypes?: string[] | null;
  journal?: { name?: string | null; volume?: string | null; pages?: string | null } | null;
}

function entryTypeFor(p: S2Paper, hasArxivOnly: boolean): PaperRecord["entryType"] {
  const types = (p.publicationTypes ?? []).map((t) => t.toLowerCase());
  if (types.includes("conference")) return "inproceedings";
  if (types.includes("journalarticle") || types.includes("review")) return "article";
  if (types.includes("book")) return "book";
  if (types.includes("booksection")) return "incollection";
  if (hasArxivOnly) return "misc";
  return p.venue ? "article" : "misc";
}

export function parseS2Paper(p: S2Paper): PaperRecord {
  const ext = p.externalIds ?? {};
  const doiRaw = ext.DOI ?? ext.doi;
  const arxivRaw = ext.ArXiv ?? ext.arXiv ?? ext.arxiv;
  const doi = doiRaw ? normalizeDoi(String(doiRaw)) : undefined;
  const arxivId = arxivRaw ? normalizeArxivId(String(arxivRaw)) : undefined;
  const venue = cleanText(p.venue ?? undefined) ?? cleanText(p.journal?.name ?? undefined) ?? (arxivId ? "arXiv" : undefined);
  return {
    source: "semanticscholar",
    sourceId: p.paperId,
    s2Id: p.paperId,
    title: cleanText(p.title ?? undefined) ?? "Untitled",
    authors: (p.authors ?? [])
      .map((a) => cleanText(a.name ?? undefined))
      .filter((n): n is string => !!n)
      .map(splitName),
    year: parseYear(p.year ?? undefined),
    venue,
    doi,
    arxivId,
    url: doi ? `https://doi.org/${doi}` : arxivId ? `https://arxiv.org/abs/${arxivId}` : (p.url ?? undefined),
    abstract: cleanText(p.abstract ?? undefined),
    citationCount: p.citationCount ?? undefined,
    entryType: entryTypeFor(p, !!arxivId && !doi),
    volume: cleanText(p.journal?.volume ?? undefined),
    pages: p.journal?.pages ? p.journal.pages.replace(/\s*[-–—]+\s*/, "--").trim() : undefined,
  };
}

export async function searchS2(query: string, opts: SearchOptions = {}): Promise<PaperRecord[]> {
  const params = new URLSearchParams({ query, limit: String(Math.min(opts.limit ?? 10, 100)), fields: S2_FIELDS });
  if (opts.yearFrom || opts.yearTo) params.set("year", `${opts.yearFrom ?? ""}-${opts.yearTo ?? ""}`);
  const data = await fetchJson<{ data?: S2Paper[] }>(`${BASE}/paper/search?${params}`, {
    signal: opts.signal,
    headers: s2Headers(),
  });
  return (data.data ?? []).filter((p) => p.title).map(parseS2Paper);
}

/** Accepts a 40-hex paperId, "DOI:10.x/...", "ARXIV:1706.03762", or "CorpusId:123". */
export async function fetchS2(id: string, opts: FetchOptions = {}): Promise<PaperRecord | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;
  const data = await fetchJson<S2Paper>(
    `${BASE}/paper/${encodeURI(trimmed).replace(/[?#]/g, "")}?fields=${S2_FIELDS}`,
    { ...opts, headers: { ...s2Headers(), ...opts.headers } },
  );
  return data?.paperId ? parseS2Paper(data) : null;
}
