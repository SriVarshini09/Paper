import type { Prisma, Project, ProjectFile } from "@prisma/client";
import { HttpError, type SessionUser } from "@/lib/api";
import { assertCanCreateProject } from "@/lib/billing/entitlements";
import { prisma } from "@/lib/db";
import { isTextPath, mimeFor, normalizeProjectPath } from "@/lib/importer/files";
import { ImportError, importZip, type ImportResult } from "@/lib/importer/zip";
import { syncCitationsFromBib, textFileMap } from "@/lib/projects";
import { projectFileKey, storage } from "@/lib/storage";
import { getVenue } from "@/lib/venues";
import { newProjectFiles } from "@/lib/venues/starter";

export const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_BINARY_FILE_BYTES = 40 * 1024 * 1024;

export async function createProject(user: SessionUser, input: { title: string; venueId: string; engine: "latex" | "typst"; blind?: boolean }): Promise<Project> {
  await assertCanCreateProject(user.id);
  const venue = getVenue(input.venueId);
  if (!venue) throw new HttpError(400, `Unknown venue ${input.venueId}`, "unknown_venue");
  const blind = input.blind ?? venue.blindReview === "double";
  const { main, files } = newProjectFiles({
    venueId: venue.id,
    engine: input.engine,
    title: input.title,
    authors: [{ name: user.name || "Author", email: user.email }],
    blind,
  });
  return prisma.project.create({
    data: {
      title: input.title.trim() || "Untitled Paper",
      ownerId: user.id,
      venueId: venue.id,
      engine: input.engine,
      latexEngine: venue.latex.engine,
      mainFile: main,
      blindMode: blind,
      files: {
        create: Object.entries(files).map(([path, content]) => ({ path, content, mimeType: mimeFor(path), size: Buffer.byteLength(content) })),
      },
    },
  });
}

export async function importProjectZip(user: SessionUser, bytes: Uint8Array, opts: { title?: string; venueId?: string } = {}): Promise<{ project: Project; report: Omit<ImportResult, "files"> }> {
  await assertCanCreateProject(user.id);
  let result: ImportResult;
  try {
    result = await importZip(bytes);
  } catch (err) {
    if (err instanceof ImportError) throw new HttpError(400, err.message, "import_failed");
    throw err;
  }
  const venueId = opts.venueId && getVenue(opts.venueId) ? opts.venueId : "arxiv";
  const project = await prisma.project.create({
    data: {
      title: (opts.title?.trim() || result.title || "Imported paper").slice(0, 300),
      ownerId: user.id,
      venueId,
      engine: result.engine,
      latexEngine: result.latexEngine,
      mainFile: result.mainFile,
      metadata: { importedFrom: result.detectedSource, importedAt: new Date().toISOString() },
    },
  });
  try {
    const rows: Prisma.ProjectFileCreateManyInput[] = [];
    for (const f of result.files) {
      if (f.content !== undefined) {
        rows.push({ projectId: project.id, path: f.path, content: f.content, mimeType: f.mimeType, size: f.size });
      } else if (f.data) {
        const key = projectFileKey(project.id, f.path);
        await storage().put(key, f.data, f.mimeType);
        rows.push({ projectId: project.id, path: f.path, storageKey: key, mimeType: f.mimeType, size: f.size });
      }
    }
    await prisma.projectFile.createMany({ data: rows });
    await syncCitationsFromBib(project.id, new Map(result.files.filter((f) => f.content !== undefined).map((f) => [f.path, f.content!])));
  } catch (err) {
    await prisma.project.delete({ where: { id: project.id } }).catch(() => undefined);
    throw err;
  }
  const { files: _files, ...report } = result;
  void _files;
  return { project, report };
}

/** Adds or replaces a binary asset (figure, data file). */
export async function putBinaryFile(projectId: string, rawPath: string, bytes: Uint8Array, contentType?: string): Promise<ProjectFile> {
  const path = normalizeProjectPath(rawPath);
  if (!path) throw new HttpError(400, "Invalid file path", "invalid_path");
  if (bytes.length > MAX_BINARY_FILE_BYTES) throw new HttpError(413, "File is larger than 40 MB", "too_large");
  if (isTextPath(path)) {
    const content = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (bytes.length > MAX_TEXT_FILE_BYTES) throw new HttpError(413, "Text files are limited to 5 MB", "too_large");
    const existing = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId, path } } });
    if (existing && existing.content === null) await prisma.projectFile.delete({ where: { id: existing.id } });
    return prisma.projectFile.upsert({
      where: { projectId_path: { projectId, path } },
      create: { projectId, path, content, mimeType: mimeFor(path), size: bytes.length },
      update: { content, size: bytes.length, version: { increment: 1 } },
    });
  }
  const key = projectFileKey(projectId, path);
  // Never overwrite a stored object in place (snapshots may reference it): version the key.
  const versionedKey = `${key}@${Date.now().toString(36)}`;
  await storage().put(versionedKey, bytes, contentType ?? mimeFor(path));
  return prisma.projectFile.upsert({
    where: { projectId_path: { projectId, path } },
    create: { projectId, path, storageKey: versionedKey, mimeType: contentType ?? mimeFor(path), size: bytes.length },
    update: { storageKey: versionedKey, content: null, size: bytes.length, version: { increment: 1 } },
  });
}

export async function renameFile(projectId: string, from: string, toRaw: string): Promise<ProjectFile> {
  const to = normalizeProjectPath(toRaw);
  if (!to) throw new HttpError(400, "Invalid file path", "invalid_path");
  const file = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId, path: from } } });
  if (!file) throw new HttpError(404, "File not found", "not_found");
  const clash = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId, path: to } } });
  if (clash) throw new HttpError(409, `${to} already exists`, "exists");
  const updated = await prisma.projectFile.update({ where: { id: file.id }, data: { path: to, mimeType: mimeFor(to), version: { increment: 1 } } });
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  if (project.mainFile === from) await prisma.project.update({ where: { id: projectId }, data: { mainFile: to } });
  return updated;
}

// ───────────────────────────── snapshots ─────────────────────────────

interface SnapshotFile {
  path: string;
  content?: string;
  storageKey?: string;
  mimeType: string;
  size: number;
}

export async function createSnapshot(projectId: string, userId: string, label: string) {
  const files = await prisma.projectFile.findMany({ where: { projectId } });
  const payload: SnapshotFile[] = files.map((f) => ({
    path: f.path,
    ...(f.content !== null ? { content: f.content } : { storageKey: f.storageKey ?? undefined }),
    mimeType: f.mimeType,
    size: f.size,
  }));
  const snap = await prisma.snapshot.create({
    data: { projectId, userId, label: label.slice(0, 200) || "Snapshot", files: payload as unknown as Prisma.InputJsonValue },
  });
  // Keep the most recent 100 snapshots per project.
  const old = await prisma.snapshot.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, skip: 100, select: { id: true } });
  if (old.length) await prisma.snapshot.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  return snap;
}

export async function restoreSnapshot(projectId: string, userId: string, snapshotId: string) {
  const snap = await prisma.snapshot.findFirst({ where: { id: snapshotId, projectId } });
  if (!snap) throw new HttpError(404, "Snapshot not found", "not_found");
  await createSnapshot(projectId, userId, `Before restoring “${snap.label}”`);
  const files = snap.files as unknown as SnapshotFile[];
  const current = await prisma.projectFile.findMany({ where: { projectId } });
  const versions = new Map(current.map((f) => [f.path, f.version]));
  await prisma.$transaction([
    prisma.projectFile.deleteMany({ where: { projectId } }),
    prisma.projectFile.createMany({
      data: files.map((f) => ({
        projectId,
        path: f.path,
        content: f.content ?? null,
        storageKey: f.storageKey ?? null,
        mimeType: f.mimeType,
        size: f.size,
        // Bump versions so open editors detect the change instead of overwriting it.
        version: (versions.get(f.path) ?? 0) + 1,
      })),
    }),
  ]);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  if (!files.some((f) => f.path === project.mainFile)) {
    const main = files.find((f) => /\.(tex|typ)$/.test(f.path));
    if (main) await prisma.project.update({ where: { id: projectId }, data: { mainFile: main.path } });
  }
  return snap;
}

export function projectSummary(p: Project & { _count?: { files: number } }, role: string) {
  const venue = getVenue(p.venueId);
  const compile = p.lastCompile as { ok?: boolean; at?: string; stats?: { pages?: number } } | null;
  return {
    id: p.id,
    title: p.title,
    venueId: p.venueId,
    venueName: p.venueId === "custom" ? "Custom" : (venue?.shortName ?? p.venueId),
    engine: p.engine,
    role,
    blindMode: p.blindMode,
    updatedAt: p.updatedAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
    lastCompile: compile ? { ok: !!compile.ok, at: compile.at, pages: compile.stats?.pages } : null,
  };
}

export function fileView(f: ProjectFile, withContent = true) {
  return {
    path: f.path,
    mimeType: f.mimeType,
    size: f.size,
    version: f.version,
    binary: f.content === null,
    ...(withContent && f.content !== null ? { content: f.content } : {}),
    updatedAt: f.updatedAt.toISOString(),
  };
}

export { textFileMap };
