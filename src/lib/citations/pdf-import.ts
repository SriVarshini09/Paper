import { findIdentifiersInText } from "./identifiers";
import type { PaperIdentifier } from "./types";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfjsPromise: Promise<PdfJs> | null = null;

/**
 * Load pdf.js for server-side use. The worker module is imported up front and exposed as
 * `globalThis.pdfjsWorker`, so pdf.js runs its "fake worker" in-process without resolving a
 * worker file path at runtime (which breaks under bundlers).
 */
export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const g = globalThis as { pdfjsWorker?: unknown };
      if (!g.pdfjsWorker) {
        g.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
      }
      return import("pdfjs-dist/legacy/build/pdf.mjs");
    })();
  }
  return pdfjsPromise;
}

interface TextItemLike {
  str: string;
  transform: number[];
  height?: number;
  hasEOL?: boolean;
}

/** Narrow pdf.js text-content entries (TextItem | TextMarkedContent) to positioned text runs. */
function isTextItem<T extends object>(item: T): item is Extract<T, { str: string }> {
  return "str" in item && "transform" in item;
}

export interface PdfIdentifierExtraction {
  identifiers: PaperIdentifier[];
  /** Largest-font text run on page 1 – a good title candidate for a metadata search. */
  titleGuess?: string;
  /** Plain text of the pages that were read. */
  text: string;
}

/** Read the first pages of a PDF and pull out DOIs / arXiv ids and a title guess. */
export async function extractIdentifiersFromPdf(bytes: Uint8Array, maxPages = 2): Promise<PdfIdentifierExtraction> {
  const pdfjs = await loadPdfJs();
  // pdf.js may transfer/detach the buffer it is given, so pass a copy.
  const data = new Uint8Array(bytes);
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages = Math.min(doc.numPages, maxPages);
    let text = "";
    let titleGuess: string | undefined;
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: TextItemLike[] = content.items.filter(isTextItem);
      for (const item of items) {
        text += item.str;
        text += item.hasEOL ? "\n" : " ";
      }
      text += "\n";
      if (p === 1) titleGuess = guessTitle(items);
    }
    const identifiers = findIdentifiersInText(text.replace(/[ \t]+/g, " "));
    return { identifiers, titleGuess, text };
  } finally {
    await task.destroy();
  }
}

function fontSize(item: TextItemLike): number {
  const [a, b, c, d] = item.transform;
  return Math.max(Math.hypot(a, b), Math.hypot(c, d), item.height ?? 0);
}

function guessTitle(items: TextItemLike[]): string | undefined {
  const sized = items.filter((i) => i.str.trim()).map((i) => ({ item: i, size: Math.round(fontSize(i) * 10) / 10 }));
  if (!sized.length) return undefined;
  const sizes = [...new Set(sized.map((s) => s.size))].sort((a, b) => b - a);
  for (const size of sizes) {
    const run = sized
      .filter((s) => s.size === size)
      .map((s) => s.item.str.trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    // Skip tiny decorative runs (page numbers, journal logos) and whole-page blobs.
    if (run.length >= 8 && run.length <= 300 && /[a-z]/i.test(run)) return run;
  }
  return undefined;
}
