import type { PaperIdentifier } from "./types";

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"'<>]+)/i;
const NEW_ARXIV_RE = /^(\d{4}\.\d{4,5})(v\d+)?$/i;
const OLD_ARXIV_RE = /^([a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?$/i;
const OPENALEX_RE = /^(W\d{4,})$/i;
const S2_RE = /^([0-9a-f]{40})$/i;

/** Lower-cased DOI without resolver prefix or trailing punctuation. */
export function normalizeDoi(input: string): string {
  let doi = input.trim();
  doi = doi.replace(/^doi:\s*/i, "");
  doi = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  try {
    doi = decodeURIComponent(doi);
  } catch {
    /* keep as-is */
  }
  doi = doi.replace(/[.,;:)\]}>'"]+$/, "");
  return doi.toLowerCase();
}

/** arXiv id without version suffix or prefixes (e.g. "1706.03762", "hep-th/9901001"). */
export function normalizeArxivId(input: string): string {
  let id = input.trim();
  id = id.replace(/^arxiv:\s*/i, "");
  id = id.replace(/^https?:\/\/(www\.|export\.)?arxiv\.org\/(abs|pdf)\//i, "");
  id = id.replace(/\.pdf$/i, "");
  id = id.replace(/[.,;:)\]}]+$/, "");
  id = id.replace(/v\d+$/i, "");
  return id;
}

/** Returns the arXiv version suffix (e.g. "v7") if present. */
export function arxivVersion(input: string): string | undefined {
  const m = input.trim().match(/(v\d+)(?:\.pdf)?$/i);
  return m ? m[1].toLowerCase() : undefined;
}

export function isArxivId(input: string): boolean {
  const id = input.trim().replace(/^arxiv:\s*/i, "");
  return NEW_ARXIV_RE.test(id) || OLD_ARXIV_RE.test(id);
}

/** DOIs minted by arXiv (10.48550/arXiv.XXXX) map back to an arXiv id. */
export function arxivIdFromDoi(doi: string): string | undefined {
  const m = normalizeDoi(doi).match(/^10\.48550\/arxiv\.(.+)$/i);
  return m ? normalizeArxivId(m[1]) : undefined;
}

/**
 * Recognise a DOI, arXiv id, OpenAlex work id or Semantic Scholar paper id (bare or as URL).
 * Returns null for free-text queries.
 */
export function parseIdentifier(raw: string): PaperIdentifier | null {
  const input = raw.trim();
  if (!input) return null;

  // URLs first
  let url: URL | null = null;
  if (/^https?:\/\//i.test(input)) {
    try {
      url = new URL(input);
    } catch {
      url = null;
    }
  }
  if (url) {
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (host === "doi.org" || host === "dx.doi.org") {
      const doi = normalizeDoi(path);
      return DOI_RE.test(doi) ? { kind: "doi", value: doi } : null;
    }
    if (host.endsWith("arxiv.org")) {
      const m = path.match(/^(?:abs|pdf)\/(.+?)(?:\.pdf)?$/i);
      if (m && isArxivId(m[1])) return { kind: "arxiv", value: normalizeArxivId(m[1]) };
      return null;
    }
    if (host.endsWith("openalex.org")) {
      const m = path.match(/(?:works\/)?(W\d+)/i);
      return m ? { kind: "openalex", value: m[1].toUpperCase() } : null;
    }
    if (host.endsWith("semanticscholar.org")) {
      const m = path.match(/([0-9a-f]{40})/i);
      return m ? { kind: "s2", value: m[1].toLowerCase() } : null;
    }
    const doiInUrl = path.match(DOI_RE);
    if (doiInUrl) return { kind: "doi", value: normalizeDoi(doiInUrl[1]) };
    return null;
  }

  if (/^doi:/i.test(input) || /^10\.\d{4,9}\//.test(input)) {
    const doi = normalizeDoi(input);
    // arXiv-minted DOIs (10.48550/arXiv.*) stay DOIs here; resolveIdentifier routes them to arXiv.
    return DOI_RE.test(doi) ? { kind: "doi", value: doi } : null;
  }
  const arxivCandidate = input.replace(/^arxiv:\s*/i, "");
  if (NEW_ARXIV_RE.test(arxivCandidate) || OLD_ARXIV_RE.test(arxivCandidate)) {
    return { kind: "arxiv", value: normalizeArxivId(arxivCandidate) };
  }
  if (OPENALEX_RE.test(input)) return { kind: "openalex", value: input.toUpperCase() };
  if (S2_RE.test(input)) return { kind: "s2", value: input.toLowerCase() };
  return null;
}

/** Extract every DOI / arXiv id mentioned in free text (deduplicated, in order). */
export function findIdentifiersInText(text: string): PaperIdentifier[] {
  const out: PaperIdentifier[] = [];
  const seen = new Set<string>();
  const push = (id: PaperIdentifier) => {
    const k = `${id.kind}:${id.value}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(id);
    }
  };
  for (const m of text.matchAll(/\b10\.\d{4,9}\/[^\s"'<>\])]+/gi)) {
    const doi = normalizeDoi(m[0]);
    if (doi.length > 7) push({ kind: "doi", value: doi });
  }
  for (const m of text.matchAll(/arxiv[:\s]\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/gi)) {
    push({ kind: "arxiv", value: normalizeArxivId(m[1]) });
  }
  for (const m of text.matchAll(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/gi)) {
    push({ kind: "arxiv", value: normalizeArxivId(m[1]) });
  }
  return out;
}
