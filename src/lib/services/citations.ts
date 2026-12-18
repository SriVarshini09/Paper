import type { Prisma, Project } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { generateCiteKey, parseBibtex, toBibtex } from "@/lib/citations/bibtex";
import { parseIdentifier, resolveIdentifier, verifyRecordAgainstSource } from "@/lib/citations";
import type { PaperIdentifier, PaperRecord } from "@/lib/citations/types";
import { prisma } from "@/lib/db";
import { appendToBib, citationLibrary, loadFiles, textFileMap } from "@/lib/projects";

export interface AddedCitation {
  key: string;
  record: PaperRecord;
  bibPath: string;
  alreadyPresent: boolean;
}

/**
 * Resolves an identifier against the authoritative API (never trusting client metadata), assigns a
 * cite key, appends the BibTeX entry and stores it as a verified citation.
 */
export async function addCitation(project: Project, input: string | PaperIdentifier): Promise<AddedCitation> {
  const id = typeof input === "string" ? parseIdentifier(input) : input;
  if (!id) throw new HttpError(400, "Enter a DOI, arXiv id, OpenAlex id or Semantic Scholar id.", "bad_identifier");
  let record: PaperRecord | null;
  try {
    record = await resolveIdentifier(id);
  } catch (err) {
    throw new HttpError(503, `Could not reach the scholarly database: ${(err as Error).message}`, "literature_unavailable");
  }
  if (!record) throw new HttpError(404, "No paper found for that identifier.", "not_found");

  const or: Prisma.CitationWhereInput[] = [];
  if (record.doi) or.push({ doi: { equals: record.doi, mode: "insensitive" } });
  if (record.arxivId) or.push({ arxivId: record.arxivId });
  const existing = or.length ? await prisma.citation.findFirst({ where: { projectId: project.id, OR: or } }) : null;
  if (existing && (record.doi || record.arxivId)) {
    return { key: existing.citeKey, record, bibPath: "", alreadyPresent: true };
  }
  const files = textFileMap(await loadFiles(project.id));
  const { keys } = await citationLibrary(project.id, files);
  const key = generateCiteKey(record, keys);
  const bibtex = toBibtex(record, key);
  await prisma.citation.create({
    data: {
      projectId: project.id,
      citeKey: key,
      title: record.title,
      authors: record.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)),
      year: record.year ?? null,
      venue: record.venue ?? null,
      doi: record.doi ?? null,
      arxivId: record.arxivId ?? null,
      openalexId: record.openalexId ?? null,
      s2Id: record.s2Id ?? null,
      url: record.url ?? null,
      abstract: record.abstract ?? null,
      bibtex,
      source: record.source,
      verified: true,
      verifiedAt: new Date(),
    },
  });
  const bibPath = await appendToBib(project, [bibtex]);
  return { key, record, bibPath, alreadyPresent: false };
}

export interface VerifyReport {
  key: string;
  status: string;
  message?: string;
  titleSimilarity?: number;
}

/** Re-checks every .bib entry against Crossref/arXiv/OpenAlex and records the result. */
export async function verifyLibrary(project: Project, opts: { allowTitleSearch?: boolean; max?: number } = {}): Promise<VerifyReport[]> {
  const files = textFileMap(await loadFiles(project.id));
  const entries = [...files.entries()].filter(([p]) => p.endsWith(".bib")).flatMap(([, c]) => parseBibtex(c));
  const rows = await prisma.citation.findMany({ where: { projectId: project.id } });
  const verifiedKeys = new Set(rows.filter((r) => r.verified).map((r) => r.citeKey));
  const todo = entries.filter((e) => !verifiedKeys.has(e.key)).slice(0, opts.max ?? 40);
  const out: VerifyReport[] = rows.filter((r) => r.verified).map((r) => ({ key: r.citeKey, status: "verified" }));
  for (const e of todo) {
    const res = await verifyRecordAgainstSource(e, { allowTitleSearch: opts.allowTitleSearch });
    out.push({ key: e.key, status: res.status, message: res.message, titleSimilarity: res.titleSimilarity });
    if (res.status === "verified" && res.record) {
      await prisma.citation.updateMany({
        where: { projectId: project.id, citeKey: e.key },
        data: { verified: true, verifiedAt: new Date(), doi: res.record.doi ?? undefined, arxivId: res.record.arxivId ?? undefined, url: res.record.url ?? undefined },
      });
    }
  }
  return out;
}
