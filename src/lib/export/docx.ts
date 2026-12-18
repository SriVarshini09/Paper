import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  Packer,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ISectionOptions,
} from "docx";
import type { Rulebook } from "@/lib/venues/types";
import { authorYearLabel, formatReference, type Block, type ManuscriptDoc, type Run } from "./docmodel";

const FONT_MAP: Record<string, string> = {
  times: "Times New Roman",
  "times new roman": "Times New Roman",
  "computer modern": "Cambria",
  "latin modern": "Cambria",
  libertine: "Linux Libertine G",
  libertinus: "Linux Libertine G",
  arial: "Arial",
  helvetica: "Arial",
  calibri: "Calibri",
  georgia: "Georgia",
  "lucida sans unicode": "Lucida Sans Unicode",
  palatino: "Palatino Linotype",
};

const TWIPS_PER_IN = 1440;

interface Numbering {
  labels: Map<string, { kind: "section" | "figure" | "table" | "equation"; number: string }>;
  citeOrder: string[];
}

function collectNumbering(doc: ManuscriptDoc): Numbering {
  const labels: Numbering["labels"] = new Map();
  const counters = [0, 0, 0, 0];
  let fig = 0;
  let tab = 0;
  let eq = 0;
  let appendixMode = false;
  const visit = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === "heading" && b.numbered) {
        counters[b.level - 1]++;
        for (let k = b.level; k < counters.length; k++) counters[k] = 0;
        const head = appendixMode ? String.fromCharCode(64 + counters[0]) : String(counters[0]);
        const num = [head, ...counters.slice(1, b.level)].join(".");
        if (b.label) labels.set(b.label, { kind: "section", number: num });
      } else if (b.type === "figure") {
        fig++;
        if (b.label) labels.set(b.label, { kind: "figure", number: String(fig) });
      } else if (b.type === "table") {
        tab++;
        if (b.label) labels.set(b.label, { kind: "table", number: String(tab) });
      } else if (b.type === "equation" && b.numbered) {
        eq++;
        if (b.label) labels.set(b.label, { kind: "equation", number: String(eq) });
      }
    }
  };
  visit(doc.blocks);
  appendixMode = true;
  counters.fill(0);
  visit(doc.appendix);
  const citeOrder: string[] = [];
  const seen = new Set<string>();
  const walkRuns = (runs: Run[]) => runs.forEach((r) => r.kind === "cite" && r.keys.forEach((k) => !seen.has(k) && (seen.add(k), citeOrder.push(k))));
  const walk = (blocks: Block[]) =>
    blocks.forEach((b) => {
      if (b.type === "para" || b.type === "heading") walkRuns(b.runs);
      else if (b.type === "list") b.items.forEach(walkRuns);
      else if (b.type === "figure") walkRuns(b.caption);
      else if (b.type === "table") {
        walkRuns(b.caption);
        b.rows.forEach((row) => row.forEach(walkRuns));
      }
    });
  walkRuns(doc.abstract);
  walk(doc.blocks);
  walk(doc.appendix);
  return { labels, citeOrder };
}

export interface DocxOptions {
  rulebook: Rulebook;
  /** Image bytes for figure paths (png/jpg/gif/bmp only). */
  images: Map<string, Uint8Array>;
}

function imageType(path: string): "png" | "jpg" | "gif" | "bmp" | null {
  const ext = path.toLowerCase().split(".").pop();
  if (ext === "png") return "png";
  if (ext === "jpg" || ext === "jpeg") return "jpg";
  if (ext === "gif") return "gif";
  if (ext === "bmp") return "bmp";
  return null;
}

function imageSize(bytes: Uint8Array, type: string): { w: number; h: number } | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (type === "png") return { w: dv.getUint32(16), h: dv.getUint32(20) };
    if (type === "gif") return { w: dv.getUint16(6, true), h: dv.getUint16(8, true) };
    if (type === "jpg") {
      let i = 2;
      while (i < bytes.length) {
        if (bytes[i] !== 0xff) return null;
        const marker = bytes[i + 1];
        const len = dv.getUint16(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: dv.getUint16(i + 5), w: dv.getUint16(i + 7) };
        i += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Resolve a LaTeX/Typst graphics path against the project file list (extensions are optional in LaTeX). */
function resolveImage(path: string, images: Map<string, Uint8Array>): { path: string; bytes: Uint8Array } | null {
  const clean = path.replace(/^\.\//, "");
  for (const cand of [clean, `${clean}.png`, `${clean}.jpg`, `${clean}.jpeg`]) {
    const hit = images.get(cand) ?? [...images.entries()].find(([k]) => k.endsWith(`/${cand}`))?.[1];
    if (hit) return { path: cand, bytes: hit };
  }
  return null;
}

export async function buildDocx(doc: ManuscriptDoc, opts: DocxOptions): Promise<Uint8Array> {
  const rb = opts.rulebook;
  const font = FONT_MAP[rb.font.families[0]] ?? "Times New Roman";
  const sizeHalfPts = Math.round(rb.font.sizePt * 2);
  const lineSpacing = Math.round(240 * (rb.font.lineSpacing ?? 1));
  const numbering = collectNumbering(doc);
  const authorYear = rb.latex.authorYear || ["apa", "mla", "natbib-author-year", "elsevier-harvard"].includes(rb.citationStyle);
  const citeNumber = new Map(numbering.citeOrder.map((k, i) => [k, i + 1]));
  const usedKeys = numbering.citeOrder;

  const runsOut = (runs: Run[], base: { bold?: boolean; italic?: boolean; size?: number } = {}): TextRun[] =>
    runs.map((r) => {
      if (r.kind === "text") {
        return new TextRun({
          text: r.text,
          bold: base.bold || r.bold,
          italics: base.italic || r.italic,
          font: r.mono ? "Consolas" : font,
          size: base.size ?? sizeHalfPts,
          superScript: r.sup,
        });
      }
      if (r.kind === "cite") {
        let label: string;
        if (authorYear) {
          const parts = r.keys.map((k) => authorYearLabel(doc.bib.get(k), k));
          label = r.textual ? parts.map((p) => `${p.author} (${p.year})`).join("; ") : `(${parts.map((p) => `${p.author}, ${p.year}`).join("; ")})`;
        } else {
          label = `[${r.keys.map((k) => citeNumber.get(k) ?? "?").join(", ")}]`;
        }
        return new TextRun({ text: label, font, size: base.size ?? sizeHalfPts, bold: base.bold, italics: base.italic });
      }
      const auto = r.key.startsWith("@auto:");
      const key = auto ? r.key.slice(6) : r.key;
      const target = numbering.labels.get(key);
      const prefix = auto && target ? { section: "Section ", figure: "Figure ", table: "Table ", equation: "Eq. " }[target.kind] : "";
      return new TextRun({ text: target ? `${prefix}${target.number}` : "??", font, size: base.size ?? sizeHalfPts });
    });

  const p = (children: TextRun[] | ImageRun[], extra: Partial<ConstructorParameters<typeof Paragraph>[0] & object> = {}) =>
    new Paragraph({ children, spacing: { line: lineSpacing, lineRule: LineRuleType.AUTO, after: 120 }, ...(extra as object) });

  const counters = [0, 0, 0, 0];
  let fig = 0;
  let tab = 0;
  let eqn = 0;
  const contentWidthIn = (() => {
    const pageW = rb.page.size === "a4" ? 8.27 : 8.5;
    const m = rb.page.marginsIn ?? { left: 1, right: 1, top: 1, bottom: 1 };
    const w = pageW - m.left - m.right;
    return rb.page.columns === 2 ? (w - 0.25) / 2 : w;
  })();

  const render = (blocks: Block[], appendixMode = false): (Paragraph | Table)[] => {
    const out: (Paragraph | Table)[] = [];
    if (appendixMode) counters.fill(0);
    for (const b of blocks) {
      switch (b.type) {
        case "heading": {
          let num = "";
          if (b.numbered) {
            counters[b.level - 1]++;
            for (let k = b.level; k < counters.length; k++) counters[k] = 0;
            const head = appendixMode ? String.fromCharCode(64 + counters[0]) : String(counters[0]);
            num = [head, ...counters.slice(1, b.level)].join(".") + "  ";
          }
          const level = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4][Math.min(b.level, 4) - 1];
          out.push(
            new Paragraph({
              heading: level,
              spacing: { before: 240, after: 120 },
              children: [new TextRun({ text: num, bold: true, font, size: sizeHalfPts + (b.level === 1 ? 4 : 2) }), ...runsOut(b.runs, { bold: true, size: sizeHalfPts + (b.level === 1 ? 4 : 2) })],
            }),
          );
          break;
        }
        case "para":
          out.push(p(runsOut(b.runs), { alignment: AlignmentType.JUSTIFIED }));
          break;
        case "list":
          b.items.forEach((item, idx) =>
            out.push(p([new TextRun({ text: b.ordered ? `${idx + 1}. ` : "• ", font, size: sizeHalfPts }), ...runsOut(item)], { indent: { left: 360, hanging: 260 } })),
          );
          break;
        case "equation": {
          if (b.numbered) eqn++;
          out.push(
            p([new TextRun({ text: b.text, italics: true, font: "Cambria Math", size: sizeHalfPts }), new TextRun({ text: b.numbered ? `\t(${eqn})` : "", font, size: sizeHalfPts })], {
              alignment: AlignmentType.CENTER,
            }),
          );
          break;
        }
        case "code":
          for (const line of b.text.split("\n")) out.push(new Paragraph({ children: [new TextRun({ text: line, font: "Consolas", size: Math.max(14, sizeHalfPts - 4) })] }));
          break;
        case "figure": {
          fig++;
          const resolved = b.image ? resolveImage(b.image, opts.images) : null;
          const type = resolved ? imageType(resolved.path) : null;
          if (resolved && type) {
            const dims = imageSize(resolved.bytes, type) ?? { w: 800, h: 600 };
            const maxW = contentWidthIn * 96;
            const scale = Math.min(1, maxW / dims.w);
            out.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new ImageRun({ type, data: resolved.bytes, transformation: { width: Math.round(dims.w * scale), height: Math.round(dims.h * scale) } })],
              }),
            );
          } else {
            out.push(p([new TextRun({ text: `[Figure: ${b.image ?? "graphic"} — vector/PDF figures must be inserted manually in Word]`, italics: true, font, size: sizeHalfPts - 2 })], { alignment: AlignmentType.CENTER }));
          }
          out.push(p([new TextRun({ text: `Figure ${fig}. `, bold: true, font, size: sizeHalfPts - 2 }), ...runsOut(b.caption, { size: sizeHalfPts - 2 })], { alignment: AlignmentType.CENTER }));
          break;
        }
        case "table": {
          tab++;
          out.push(p([new TextRun({ text: `Table ${tab}. `, bold: true, font, size: sizeHalfPts - 2 }), ...runsOut(b.caption, { size: sizeHalfPts - 2 })], { alignment: AlignmentType.CENTER }));
          if (b.rows.length) {
            const ncols = Math.max(...b.rows.map((r) => r.length));
            const thin = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
            const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
            out.push(
              new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: b.rows.map(
                  (row, ri) =>
                    new TableRow({
                      tableHeader: ri === 0,
                      children: Array.from({ length: ncols }, (_, ci) =>
                        new TableCell({
                          borders: { top: ri === 0 ? thin : none, bottom: ri === 0 || ri === b.rows.length - 1 ? thin : none, left: none, right: none },
                          children: [new Paragraph({ children: runsOut(row[ci] ?? [], { bold: ri === 0, size: sizeHalfPts - 2 }) })],
                        }),
                      ),
                    }),
                ),
              }),
            );
          }
          break;
        }
      }
    }
    return out;
  };

  const front: Paragraph[] = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: doc.title, bold: true, font, size: sizeHalfPts + 12 })] }),
  ];
  if (doc.authors.length) {
    front.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: doc.authors.flatMap((a, i) => [
          new TextRun({ text: `${i ? "; " : ""}${a.name}`, font, size: sizeHalfPts }),
          ...(a.affiliation ? [new TextRun({ text: ` (${a.affiliation}${a.email ? `, ${a.email}` : ""})`, font, size: sizeHalfPts - 2, italics: true })] : []),
        ]),
      }),
    );
  }
  if (doc.abstract.length) {
    front.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Abstract", bold: true, font, size: sizeHalfPts })] }));
    front.push(p(runsOut(doc.abstract), { alignment: AlignmentType.JUSTIFIED, indent: { left: 360, right: 360 } }));
  }
  if (doc.keywords.length) {
    front.push(p([new TextRun({ text: "Keywords: ", bold: true, italics: true, font, size: sizeHalfPts }), new TextRun({ text: doc.keywords.join(", "), italics: true, font, size: sizeHalfPts })]));
  }

  const body = render(doc.blocks);
  if (doc.acknowledgments?.length) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: "Acknowledgments", bold: true, font, size: sizeHalfPts + 4 })] }));
    body.push(p(runsOut(doc.acknowledgments)));
  }
  if (usedKeys.length) {
    const refTitle = rb.family === "mla" ? "Works Cited" : "References";
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240, after: 120 }, children: [new TextRun({ text: refTitle, bold: true, font, size: sizeHalfPts + 4 })] }));
    const ordered = authorYear
      ? [...usedKeys].sort((a, b) => authorYearLabel(doc.bib.get(a), a).author.localeCompare(authorYearLabel(doc.bib.get(b), b).author))
      : usedKeys;
    for (const key of ordered) {
      const ref = formatReference(doc.bib.get(key), key);
      body.push(
        p([new TextRun({ text: authorYear ? "" : `[${citeNumber.get(key)}] `, font, size: sizeHalfPts - 2 }), new TextRun({ text: ref, font, size: sizeHalfPts - 2 })], {
          indent: { left: 400, hanging: 400 },
        }),
      );
    }
  }
  if (doc.appendix.length) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [new TextRun({ text: "Appendix", bold: true, font, size: sizeHalfPts + 4 })] }));
    body.push(...render(doc.appendix, true));
  }

  const m = rb.page.marginsIn ?? { top: 1, bottom: 1, left: 1, right: 1 };
  const page = {
    size: rb.page.size === "a4" ? { width: 11906, height: 16838 } : { width: 12240, height: 15840 },
    margin: { top: Math.round(m.top * TWIPS_PER_IN), bottom: Math.round(m.bottom * TWIPS_PER_IN), left: Math.round(m.left * TWIPS_PER_IN), right: Math.round(m.right * TWIPS_PER_IN) },
  };
  const sections: ISectionOptions[] = [
    { properties: { page }, children: front },
    {
      properties: { page, type: SectionType.CONTINUOUS, column: { count: rb.page.columns, space: 360 } },
      children: body,
    },
  ];
  const document = new Document({
    creator: "PaperForge",
    title: doc.title,
    styles: { default: { document: { run: { font, size: sizeHalfPts } } } },
    sections,
  });
  return new Uint8Array(await Packer.toBuffer(document));
}
