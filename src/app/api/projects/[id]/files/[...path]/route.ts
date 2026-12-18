import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { syncCitationsFromBib, writeTextFile } from "@/lib/projects";
import { fileView, MAX_TEXT_FILE_BYTES, renameFile } from "@/lib/services/projects";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";
type P = { id: string; path: string[] };

async function load(id: string, segments: string[]) {
  const path = segments.map(decodeURIComponent).join("/");
  const file = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: id, path } } });
  if (!file) throw new HttpError(404, "File not found", "not_found");
  return file;
}

export const GET = route<P>(async (_req, { params }) => {
  const { id, path } = await params;
  await requireProject(id);
  const file = await load(id, path);
  if (file.content !== null) return json({ file: fileView(file) });
  const bytes = file.storageKey ? await storage().get(file.storageKey) : null;
  if (!bytes) throw new HttpError(404, "File content missing", "not_found");
  const safeType = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(file.mimeType) ? file.mimeType : "application/octet-stream";
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": safeType,
      "content-length": String(bytes.length),
      "cache-control": "private, max-age=60",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
});

const SaveSchema = z.object({ content: z.string().max(MAX_TEXT_FILE_BYTES), expectedVersion: z.number().int().positive() });

export const PUT = route<P>(async (req, { params }) => {
  const { id, path } = await params;
  await requireProject(id, "EDITOR");
  const body = await parseJson(req, SaveSchema);
  const file = await load(id, path);
  const saved = await writeTextFile(id, file.path, body.content, body.expectedVersion);
  if (saved.path.endsWith(".bib")) await syncCitationsFromBib(id, new Map([[saved.path, body.content]]));
  return json({ file: fileView(saved, false) });
});

const RenameSchema = z.object({ newPath: z.string().min(1).max(300) });

export const PATCH = route<P>(async (req, { params }) => {
  const { id, path } = await params;
  await requireProject(id, "EDITOR");
  const body = await parseJson(req, RenameSchema);
  const file = await load(id, path);
  const renamed = await renameFile(id, file.path, body.newPath);
  return json({ file: fileView(renamed, false) });
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { id, path } = await params;
  const { project } = await requireProject(id, "EDITOR");
  const file = await load(id, path);
  if (file.path === project.mainFile) throw new HttpError(400, "Choose another main file before deleting this one", "main_file");
  await prisma.projectFile.delete({ where: { id: file.id } });
  return json({ ok: true });
});
