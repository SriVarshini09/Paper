import { HttpError, json, requireProject, route } from "@/lib/api";
import { resolveIdentifier, searchLiterature } from "@/lib/citations";
import { extractIdentifiersFromPdf } from "@/lib/citations/pdf-import";
import type { PaperRecord } from "@/lib/citations/types";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 60;
type P = { id: string };

/** PDF import: read DOIs/arXiv ids (or the title) from an uploaded paper and look them up live. */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { user } = await requireProject(id, "EDITOR");
  limit("literature", user.id);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Upload a PDF in the 'file' field", "no_file");
  if (file.size > 40 * 1024 * 1024) throw new HttpError(413, "PDF is larger than 40 MB", "too_large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new HttpError(400, "That file is not a PDF", "not_pdf");
  const extraction = await extractIdentifiersFromPdf(bytes, 2);
  const candidates: PaperRecord[] = [];
  for (const ident of extraction.identifiers.slice(0, 3)) {
    try {
      const rec = await resolveIdentifier(ident);
      if (rec) candidates.push(rec);
    } catch {
      // keep trying other identifiers
    }
  }
  if (!candidates.length && extraction.titleGuess) {
    const { results } = await searchLiterature(extraction.titleGuess, ["crossref", "openalex", "arxiv"], { limit: 3 });
    candidates.push(...results.slice(0, 3));
  }
  return json({ identifiers: extraction.identifiers, titleGuess: extraction.titleGuess, candidates });
});
