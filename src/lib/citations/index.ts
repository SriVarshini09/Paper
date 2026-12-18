import { fetchArxiv, searchArxiv } from "./arxiv";
import { bibEntryToHints, type BibEntry } from "./bibtex";
import { fetchCrossref, searchCrossref } from "./crossref";
import { HttpError, errorMessage } from "./http";
import { arxivIdFromDoi, normalizeArxivId, normalizeDoi } from "./identifiers";
import { metadataScore, normalizeTitle, titleSimilarity } from "./normalize";
import { fetchOpenAlex, fetchOpenAlexByDoi, searchOpenAlex } from "./openalex";
import { fetchS2, searchS2 } from "./semanticscholar";
import type { LiteratureSource, PaperIdentifier, PaperRecord, SearchOptions, SearchResult } from "./types";

export * from "./types";
export { parseIdentifier, normalizeDoi, normalizeArxivId, findIdentifiersInText } from "./identifiers";

export const ALL_SOURCES: LiteratureSource[] = ["openalex", "arxiv", "crossref", "semanticscholar"];

const SEARCHERS: Record<LiteratureSource, (q: string, o: SearchOptions) => Promise<PaperRecord[]>> = {
  openalex: searchOpenAlex,
  arxiv: searchArxiv,
  crossref: searchCrossref,
  semanticscholar: searchS2,
};

function mergeRecords(a: PaperRecord, b: PaperRecord): PaperRecord {
  const [primary, secondary] = metadataScore(b) > metadataScore(a) ? [b, a] : [a, b];
  return {
    ...secondary,
    ...Object.fromEntries(Object.entries(primary).filter(([, v]) => v !== undefined && v !== "")),
    doi: primary.doi ?? secondary.doi,
    arxivId: primary.arxivId ?? secondary.arxivId,
    openalexId: primary.openalexId ?? secondary.openalexId,
    s2Id: primary.s2Id ?? secondary.s2Id,
    abstract: primary.abstract ?? secondary.abstract,
    venue: primary.venue && primary.venue !== "arXiv" ? primary.venue : (secondary.venue ?? primary.venue),
    citationCount: Math.max(primary.citationCount ?? 0, secondary.citationCount ?? 0) || undefined,
    authors: primary.authors.length ? primary.authors : secondary.authors,
    arxivPrimaryClass: primary.arxivPrimaryClass ?? secondary.arxivPrimaryClass,
  } as PaperRecord;
}

function dedupeKeys(r: PaperRecord): string[] {
  const keys: string[] = [];
  if (r.doi) keys.push(`doi:${normalizeDoi(r.doi)}`);
  if (r.arxivId) keys.push(`arxiv:${normalizeArxivId(r.arxivId)}`);
  const t = normalizeTitle(r.title);
  if (t.length > 10) keys.push(`title:${t}|${r.year ?? ""}`);
  return keys;
}

/** Merge duplicate records (by DOI, then arXiv id, then normalised title + year), keeping first-seen order. */
export function mergeAndDedupe(lists: PaperRecord[][]): PaperRecord[] {
  // Interleave sources so every source's best hits surface near the top.
  const interleaved: PaperRecord[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const list of lists) if (list[i]) interleaved.push(list[i]);

  const merged: PaperRecord[] = [];
  const index = new Map<string, number>();
  for (const rec of interleaved) {
    const keys = dedupeKeys(rec);
    const hit = keys.map((k) => index.get(k)).find((i) => i !== undefined);
    if (hit === undefined) {
      merged.push(rec);
      for (const k of keys) index.set(k, merged.length - 1);
    } else {
      merged[hit] = mergeRecords(merged[hit], rec);
      for (const k of dedupeKeys(merged[hit])) index.set(k, hit);
    }
  }
  return merged;
}

/** Search the selected sources in parallel; a failing source never fails the whole search. */
export async function searchLiterature(
  query: string,
  sources: LiteratureSource[] = ALL_SOURCES,
  opts: SearchOptions = {},
): Promise<{ results: PaperRecord[]; bySource: SearchResult[] }> {
  const q = query.trim();
  if (!q) return { results: [], bySource: [] };
  const unique = [...new Set(sources)].filter((s) => s in SEARCHERS);
  const bySource = await Promise.all(
    unique.map(async (source): Promise<SearchResult> => {
      try {
        return { source, records: await SEARCHERS[source](q, opts) };
      } catch (err) {
        return { source, records: [], error: errorMessage(err) };
      }
    }),
  );
  return { results: mergeAndDedupe(bySource.map((r) => r.records)), bySource };
}

/** The identifier the server should use to re-fetch a record authoritatively. */
export function preferredIdentifier(r: PaperRecord): PaperIdentifier | null {
  if (r.doi && !arxivIdFromDoi(r.doi)) return { kind: "doi", value: r.doi };
  if (r.arxivId) return { kind: "arxiv", value: r.arxivId };
  if (r.doi) return { kind: "doi", value: r.doi };
  if (r.openalexId) return { kind: "openalex", value: r.openalexId };
  if (r.s2Id) return { kind: "s2", value: r.s2Id };
  return null;
}

function isNotFound(err: unknown): boolean {
  return err instanceof HttpError && (err.status === 404 || err.status === 400);
}

/**
 * Fetch authoritative metadata for an identifier. Returns null when the work does not exist;
 * throws when every source failed for transient reasons (network, rate limit).
 */
export async function resolveIdentifier(id: PaperIdentifier): Promise<PaperRecord | null> {
  const attempts: (() => Promise<PaperRecord | null>)[] = [];
  switch (id.kind) {
    case "doi": {
      const doi = normalizeDoi(id.value);
      const arxiv = arxivIdFromDoi(doi);
      if (arxiv) {
        attempts.push(async () => {
          const r = await fetchArxiv(arxiv);
          return r ? { ...r, doi: r.doi ?? doi } : null;
        });
      }
      attempts.push(() => fetchCrossref(doi), () => fetchOpenAlexByDoi(doi));
      break;
    }
    case "arxiv":
      attempts.push(() => fetchArxiv(id.value));
      break;
    case "openalex":
      attempts.push(() => fetchOpenAlex(id.value));
      break;
    case "s2":
      attempts.push(() => fetchS2(id.value));
      break;
  }
  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const rec = await attempt();
      if (rec) return rec;
    } catch (err) {
      if (!isNotFound(err)) lastError = err;
    }
  }
  if (lastError) throw lastError instanceof Error ? lastError : new Error(String(lastError));
  return null;
}

export interface VerificationResult {
  status: "verified" | "mismatch" | "not_found" | "no_identifier" | "error";
  record?: PaperRecord;
  titleSimilarity?: number;
  yearMatches?: boolean;
  message?: string;
}

/**
 * Re-fetch an imported .bib entry by its DOI / arXiv eprint and compare title (similarity ≥ 0.85)
 * and year (±1 tolerated for preprint vs. publication year).
 */
export async function verifyRecordAgainstSource(
  entry: Pick<BibEntry, "fields">,
  opts: { allowTitleSearch?: boolean } = {},
): Promise<VerificationResult> {
  const hints = bibEntryToHints(entry);
  let record: PaperRecord | null = null;
  try {
    if (hints.doi) record = await resolveIdentifier({ kind: "doi", value: hints.doi });
    if (!record && hints.arxivId) record = await resolveIdentifier({ kind: "arxiv", value: hints.arxivId });
    if (!record && !hints.doi && !hints.arxivId) {
      if (!opts.allowTitleSearch || !hints.title) {
        return { status: "no_identifier", message: "Entry has no DOI or arXiv id to verify against." };
      }
      const { results } = await searchLiterature(hints.title, ["crossref", "openalex"], { limit: 5 });
      record = results.find((r) => titleSimilarity(r.title, hints.title!) >= 0.95) ?? null;
    }
  } catch (err) {
    return { status: "error", message: errorMessage(err) };
  }
  if (!record) return { status: "not_found", message: "No authoritative record found for this identifier." };
  const sim = hints.title ? titleSimilarity(hints.title, record.title) : 1;
  const yearMatches = !hints.year || !record.year || hints.year === record.year;
  const yearClose = !hints.year || !record.year || Math.abs(hints.year - record.year) <= 1;
  const ok = sim >= 0.85 && yearClose;
  return {
    status: ok ? "verified" : "mismatch",
    record,
    titleSimilarity: Math.round(sim * 100) / 100,
    yearMatches,
    message: ok
      ? undefined
      : sim < 0.85
        ? `Title differs from the authoritative record ("${record.title}").`
        : `Year ${hints.year} differs from the authoritative record (${record.year}).`,
  };
}
