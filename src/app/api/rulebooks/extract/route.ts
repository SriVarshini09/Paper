import { HttpError, json, requireUser, route } from "@/lib/api";
import { extractIdentifiersFromPdf } from "@/lib/citations/pdf-import";
import { getVenue } from "@/lib/venues";
import { extractRulesFromText } from "@/lib/venues/custom";

export const runtime = "nodejs";

/** Custom rule builder: paste guidelines (JSON {text}) or upload a CFP PDF (multipart 'file'). */
export const POST = route(async (req) => {
  await requireUser();
  const type = req.headers.get("content-type") ?? "";
  let text = "";
  let baseVenueId: string | undefined;
  let name: string | undefined;
  if (type.startsWith("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    baseVenueId = (form.get("baseVenueId") as string | null) ?? undefined;
    name = (form.get("name") as string | null) ?? undefined;
    if (file instanceof File) {
      if (file.size > 20 * 1024 * 1024) throw new HttpError(413, "PDF is larger than 20 MB", "too_large");
      const bytes = new Uint8Array(await file.arrayBuffer());
      text = (await extractIdentifiersFromPdf(bytes, 30)).text;
    } else text = String(form.get("text") ?? "");
  } else {
    const body = (await req.json().catch(() => ({}))) as { text?: string; baseVenueId?: string; name?: string };
    text = body.text ?? "";
    baseVenueId = body.baseVenueId;
    name = body.name;
  }
  if (text.trim().length < 20) throw new HttpError(400, "Paste the submission guidelines (or upload the call-for-papers PDF).", "empty");
  if (baseVenueId && !getVenue(baseVenueId)) baseVenueId = undefined;
  const result = extractRulesFromText(text.slice(0, 200_000), { baseVenueId, name });
  return json(result);
});
