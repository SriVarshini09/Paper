import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { loadPdfJs } from "@/lib/citations/pdf-import";
import type { PdfStats } from "@/lib/compliance/model";

const REFERENCES_HEADING = /^\s*(?:\d+\.?\s*|[IVX]+\.\s*)?(references|bibliography|literature cited|works cited|reference list)\s*$/i;
const APPENDIX_HEADING = /^\s*(?:[A-Z]\.?\s+)?(appendix|appendices|supplementary material)\b.{0,40}$/i;

interface Item {
  str: string;
  x: number;
  y: number;
}

/** Fonts referenced by the PDF: BaseFont names plus Type 3 count. */
async function inspectFonts(bytes: Uint8Array): Promise<{ fonts: string[]; type3: number; width: number; height: number; pages: number }> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const fonts = new Set<string>();
  let type3 = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const type = obj.get(PDFName.of("Type"));
    if (type !== PDFName.of("Font")) continue;
    const subtype = obj.get(PDFName.of("Subtype"));
    if (subtype === PDFName.of("Type3")) {
      type3++;
      continue;
    }
    if (subtype === PDFName.of("Type0")) continue; // descendant CIDFont carries the name too
    const base = obj.get(PDFName.of("BaseFont"));
    if (base instanceof PDFName) fonts.add(base.decodeText());
  }
  const first = doc.getPage(0);
  const { width, height } = first.getSize();
  return { fonts: [...fonts], type3, width, height, pages: doc.getPageCount() };
}

function headingFraction(items: Item[], target: Item, pageWidth: number): number {
  // Share of the page's text block preceding the heading; two-column aware.
  const ys = items.map((i) => i.y);
  const top = Math.max(...ys);
  const bottom = Math.min(...ys);
  const span = Math.max(1, top - bottom);
  const within = Math.min(1, Math.max(0, (top - target.y) / span));
  const xs = items.map((i) => i.x);
  const twoColumn = xs.filter((x) => x > pageWidth * 0.52).length > items.length * 0.25 && xs.filter((x) => x < pageWidth * 0.45).length > items.length * 0.25;
  if (!twoColumn) return within;
  return target.x > pageWidth * 0.5 ? 0.5 + within / 2 : within / 2;
}

/** Extracts layout facts from a compiled PDF for the compliance engine. */
export async function analyzePdf(bytes: Uint8Array): Promise<PdfStats> {
  const { fonts, type3, width, height, pages } = await inspectFonts(bytes);
  const stats: PdfStats = { pages, pageWidth: width, pageHeight: height, fonts, type3Fonts: type3 };
  try {
    const pdfjs = await loadPdfJs();
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    const doc = await task.promise;
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        const items: Item[] = [];
        for (const raw of content.items) {
          if (!("str" in raw) || !raw.str.trim()) continue;
          items.push({ str: raw.str, x: raw.transform[4], y: raw.transform[5] });
        }
        // Join runs on the same baseline so "R EFERENCES" style small-caps splits still match.
        const lines = new Map<number, Item>();
        for (const it of items) {
          const key = Math.round(it.y);
          const existing = [...lines.entries()].find(([y, l]) => Math.abs(y - key) < 1.5 && Math.abs(l.x - it.x) < width * 0.45);
          if (existing) existing[1].str += (existing[1].str.endsWith(" ") ? "" : " ") + it.str;
          else lines.set(key, { ...it });
        }
        const lineItems = [...lines.values()].map((l) => ({ ...l, str: l.str.replace(/\s+/g, " ").replace(/\b([A-Z]) ([A-Z]+)\b/g, "$1$2") }));
        if (stats.referencesStartPage === undefined && p > 1) {
          const h = lineItems.find((l) => REFERENCES_HEADING.test(l.str));
          if (h) {
            stats.referencesStartPage = p;
            stats.referencesStartFraction = headingFraction(items, h, width);
          }
        }
        if (stats.appendixStartPage === undefined && p > 1) {
          const h = lineItems.find((l) => APPENDIX_HEADING.test(l.str) && l.str.length < 60);
          if (h) {
            stats.appendixStartPage = p;
            stats.appendixStartFraction = headingFraction(items, h, width);
          }
        }
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
  } catch (err) {
    console.warn("[pdf] text analysis failed", err);
  }
  return stats;
}
