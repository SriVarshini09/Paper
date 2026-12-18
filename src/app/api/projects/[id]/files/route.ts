import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { mimeFor, normalizeProjectPath } from "@/lib/importer/files";
import { syncCitationsFromBib } from "@/lib/projects";
import { fileView, MAX_TEXT_FILE_BYTES, putBinaryFile } from "@/lib/services/projects";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const files = await prisma.projectFile.findMany({ where: { projectId: id }, orderBy: { path: "asc" } });
  return json({ files: files.map((f) => fileView(f, false)) });
});

const CreateSchema = z.object({ path: z.string().min(1).max(300), content: z.string().max(MAX_TEXT_FILE_BYTES).default("") });

/** Create a text file (JSON) or upload a file (multipart: file + optional path). */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  await requireProject(id, "EDITOR");
  const type = req.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file uploaded", "no_file");
    const path = String(form.get("path") ?? file.name);
    const saved = await putBinaryFile(id, path, new Uint8Array(await file.arrayBuffer()), file.type || undefined);
    if (saved.path.endsWith(".bib") && saved.content) await syncCitationsFromBib(id, new Map([[saved.path, saved.content]]));
    return json({ file: fileView(saved, true) }, 201);
  }
  const body = await parseJson(req, CreateSchema);
  const path = normalizeProjectPath(body.path);
  if (!path) throw new HttpError(400, "Invalid file path", "invalid_path");
  const exists = await prisma.projectFile.findUnique({ where: { projectId_path: { projectId: id, path } } });
  if (exists) throw new HttpError(409, `${path} already exists`, "exists");
  const file = await prisma.projectFile.create({ data: { projectId: id, path, content: body.content, mimeType: mimeFor(path), size: Buffer.byteLength(body.content) } });
  return json({ file: fileView(file) }, 201);
});
