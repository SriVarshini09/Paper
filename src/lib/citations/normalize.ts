import type { PaperAuthor, PaperRecord } from "./types";

const PARTICLES = new Set(["van", "von", "der", "den", "de", "del", "della", "da", "di", "du", "la", "le", "dos", "das", "ter", "ten", "bin", "al"]);

/** Split a display name ("Ashish Vaswani", "Vaswani, Ashish", "Ludwig van Beethoven") into given/family. */
export function splitName(full: string): PaperAuthor {
  const name = full.replace(/\s+/g, " ").trim();
  if (!name) return { family: "Unknown" };
  if (name.includes(",")) {
    const [family, ...rest] = name.split(",");
    const given = rest.join(",").trim();
    return given ? { given, family: family.trim() } : { family: family.trim() };
  }
  const parts = name.split(" ");
  if (parts.length === 1) return { family: parts[0] };
  // Keep lower-case particles with the family name ("van der Berg").
  let i = parts.length - 1;
  while (i > 1 && PARTICLES.has(parts[i - 1].toLowerCase())) i--;
  return { given: parts.slice(0, i).join(" "), family: parts.slice(i).join(" ") };
}

export function authorToString(a: PaperAuthor): string {
  return a.given ? `${a.family}, ${a.given}` : a.family;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Strip XML/JATS/HTML tags and collapse whitespace. */
export function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function cleanText(s: string | undefined | null): string | undefined {
  if (!s) return undefined;
  const out = s.replace(/\s+/g, " ").trim();
  return out || undefined;
}

/** Lower-case alphanumeric form used for title comparison / dedupe. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[{}\\$]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Dice coefficient over word bigrams of normalised titles (0..1). */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const grams = (s: string) => {
    const t = s.replace(/ /g, "");
    const m = new Map<string, number>();
    for (let i = 0; i < t.length - 1; i++) {
      const g = t.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(na);
  const gb = grams(nb);
  let overlap = 0;
  let total = 0;
  for (const [g, c] of ga) {
    overlap += Math.min(c, gb.get(g) ?? 0);
    total += c;
  }
  for (const c of gb.values()) total += c;
  return total ? (2 * overlap) / total : 0;
}

/** Rough completeness score, used to pick the best duplicate. */
export function metadataScore(r: PaperRecord): number {
  let s = 0;
  if (r.doi) s += 3;
  if (r.arxivId) s += 1;
  if (r.year) s += 1;
  if (r.venue) s += 1;
  if (r.abstract) s += 1;
  if (r.authors.length) s += 1;
  if (r.pages) s += 0.5;
  if (r.volume) s += 0.5;
  if (r.source === "crossref") s += 0.5;
  return s;
}

export function parseYear(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseInt(v.slice(0, 4), 10) : NaN;
  return Number.isFinite(n) && n > 1000 && n < 3000 ? n : undefined;
}
