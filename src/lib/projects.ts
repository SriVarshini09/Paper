import type { Project, ProjectFile } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { bibEntryToCitation, parseBibtex } from "@/lib/citations/bibtex";
import { analyzeProject } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { mimeFor } from "@/lib/importer/files";
import { resolveRulebook } from "@/lib/venues";
import type { Rulebook } from "@/lib/venues/types";
import type { LibraryEntry } from "@/lib/ai/prompts";

export async function loadFiles(projectId: string): Promise<ProjectFile[]> {
  return prisma.projectFile.findMany({ where: { projectId }, orderBy: { path: "asc" } });
}

export function textFileMap(files: ProjectFile[]): Map<string, string> {
  return new Map(files.filter((f) => f.content !== null).map((f) => [f.path, f.content as string]));
}

export function rulebookFor(project: Pick<Project, "venueId" | "customRulebook">): Rulebook {
  return resolveRulebook(project.venueId, project.customRulebook ?? undefined);
}

/** Writes a text file, enforcing optimistic concurrency when `expectedVersion` is given. */
export async function writeTextFile(projectId: string, path: string, content: string, expectedVersion?: number): Promise<ProjectFile> {
  const existing = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId, path } } });
  if (!existing) {
    return prisma.projectFile.create({
      data: { projectId, path, content, mimeType: mimeFor(path), size: Buffer.byteLength(content) },
    });
  }
  if (existing.content === null) throw new HttpError(400, `${path} is a binary file`, "binary_file");
  if (expectedVersion !== undefined && existing.version !== expectedVersion) {
    throw new HttpError(409, `${path} was changed by someone else. Reload to get the latest version.`, "version_conflict", {
      currentVersion: existing.version,
      content: existing.content,
    });
  }
  const res = await prisma.projectFile.updateMany({
    where: { id: existing.id, version: existing.version },
    data: { content, size: Buffer.byteLength(content), version: { increment: 1 } },
  });
  if (res.count === 0) throw new HttpError(409, `${path} was changed concurrently. Reload and retry.`, "version_conflict");
  await prisma.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
  return (await prisma.projectFile.findUnique({ where: { id: existing.id } }))!;
}

/** The bibliography file new references should be appended to. */
export function primaryBibPath(project: Pick<Project, "engine" | "mainFile">, files: Map<string, string>): string {
  try {
    const model = analyzeProject({ engine: project.engine, main: project.mainFile, files });
    const referenced = model.bibFilesReferenced.find((f) => f.endsWith(".bib"));
    if (referenced) {
      const dir = project.mainFile.includes("/") ? project.mainFile.slice(0, project.mainFile.lastIndexOf("/") + 1) : "";
      return files.has(referenced) ? referenced : files.has(dir + referenced) ? dir + referenced : referenced;
    }
  } catch {
    // fall through
  }
  return [...files.keys()].find((p) => p.endsWith(".bib")) ?? "references.bib";
}

/** Keys defined in every .bib file plus the verified citation table. */
export async function citationLibrary(projectId: string, files: Map<string, string>): Promise<{ entries: LibraryEntry[]; keys: Set<string> }> {
  const rows = await prisma.citation.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } });
  const byKey = new Map<string, LibraryEntry>();
  for (const r of rows) {
    byKey.set(r.citeKey, { key: r.citeKey, title: r.title, year: r.year, authors: r.authors as string[], doi: r.doi, url: r.url });
  }
  for (const [path, content] of files) {
    if (!path.endsWith(".bib")) continue;
    for (const entry of parseBibtex(content)) {
      if (byKey.has(entry.key)) continue;
      const c = bibEntryToCitation(entry);
      byKey.set(entry.key, { key: entry.key, title: c.title, year: c.year, authors: c.authors, doi: c.doi, url: c.url });
    }
  }
  return { entries: [...byKey.values()], keys: new Set(byKey.keys()) };
}

/** Mirrors .bib entries into the citations table (unverified until checked against an API). */
export async function syncCitationsFromBib(projectId: string, files: Map<string, string>): Promise<number> {
  const existing = new Set((await prisma.citation.findMany({ where: { projectId }, select: { citeKey: true } })).map((c) => c.citeKey));
  const toCreate = [];
  for (const [path, content] of files) {
    if (!path.endsWith(".bib")) continue;
    for (const entry of parseBibtex(content)) {
      if (existing.has(entry.key)) continue;
      existing.add(entry.key);
      const c = bibEntryToCitation(entry);
      toCreate.push({
        projectId,
        citeKey: entry.key,
        title: c.title || "(untitled)",
        authors: c.authors,
        year: c.year ?? null,
        venue: c.venue ?? null,
        doi: c.doi ?? null,
        arxivId: c.arxivId ?? null,
        url: c.url ?? null,
        bibtex: entry.raw,
        abstract: c.abstract ?? null,
        source: "bibfile",
        verified: false,
      });
    }
  }
  if (toCreate.length) await prisma.citation.createMany({ data: toCreate, skipDuplicates: true });
  return toCreate.length;
}

/** Appends BibTeX entries to the project's bibliography file (creating it if needed). */
export async function appendToBib(project: Pick<Project, "id" | "engine" | "mainFile">, entries: string[]): Promise<string> {
  const files = textFileMap(await loadFiles(project.id));
  const bibPath = primaryBibPath(project, files);
  const current = files.get(bibPath) ?? "";
  const presentKeys = new Set(parseBibtex(current).map((e) => e.key));
  const fresh = entries.filter((e) => {
    const key = e.match(/@\w+\s*\{\s*([^,\s]+)/)?.[1];
    return key && !presentKeys.has(key);
  });
  if (!fresh.length) return bibPath;
  const next = `${current.replace(/\s*$/, "")}${current.trim() ? "\n\n" : ""}${fresh.join("\n\n")}\n`;
  await writeTextFile(project.id, bibPath, next);
  return bibPath;
}
