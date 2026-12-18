/**
 * Normalised scholarly record returned by every literature source.
 * Records are only ever constructed from authoritative API responses (never from model output).
 */
export type LiteratureSource = "openalex" | "arxiv" | "crossref" | "semanticscholar";

export interface PaperAuthor {
  given?: string;
  family: string;
}

export interface PaperRecord {
  source: LiteratureSource;
  /** Stable identifier within the source (OpenAlex W-id, arXiv id, DOI, S2 paperId). */
  sourceId: string;
  title: string;
  authors: PaperAuthor[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  openalexId?: string;
  s2Id?: string;
  url?: string;
  abstract?: string;
  citationCount?: number;
  /** BibTeX entry type, e.g. article, inproceedings, misc. */
  entryType: "article" | "inproceedings" | "misc" | "book" | "incollection" | "phdthesis" | "techreport";
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  /** arXiv primary subject class, e.g. "cs.CL" (arXiv records only). */
  arxivPrimaryClass?: string;
}

/** Reference to fetch authoritatively; the server never trusts client-supplied metadata. */
export type PaperIdentifier =
  | { kind: "doi"; value: string }
  | { kind: "arxiv"; value: string }
  | { kind: "openalex"; value: string }
  | { kind: "s2"; value: string };

export interface SearchOptions {
  limit?: number;
  yearFrom?: number;
  yearTo?: number;
  signal?: AbortSignal;
}

export interface SearchResult {
  source: LiteratureSource;
  records: PaperRecord[];
  error?: string;
}
