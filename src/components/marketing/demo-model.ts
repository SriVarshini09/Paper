/**
 * Synthetic manuscript + compile summary for the landing-page compliance demo.
 * Feeds the real compliance engine (runCompliance) so the demo shows exactly what the product reports.
 */
import type { CompileSummary, DocModel, FloatInfo, LabelInfo } from "@/lib/compliance/model";
import type { Rulebook } from "@/lib/venues";

export interface DemoOptions {
  /** Main-body length in pages (before the reference list starts). */
  pages: number;
  blindMode: boolean;
  /** Author names printed on the first page and in the PDF metadata. */
  authorNames: boolean;
  /** Whether Auto-Format has been applied for the selected venue. */
  formatted: boolean;
}

const FILE = "main.tex";
const REFERENCE_PAGES = 1.3;

/** Canonical font family → a typical embedded PDF font name for it. */
const PDF_FONT: Record<string, string> = {
  times: "NimbusRomNo9L-Regu",
  libertine: "LinLibertineT",
  libertinus: "LibertinusSerif-Regular",
  "computer modern": "CMR10",
  "latin modern": "LMRoman10-Regular",
  calibri: "Calibri",
  arial: "ArialMT",
  helvetica: "Helvetica",
  georgia: "Georgia",
  palatino: "URWPalladioL-Roma",
  charter: "XCharter-Roman",
};

const PAGE_PT = { letter: [612, 792], a4: [595.28, 841.89] } as const;

const BASE_SECTIONS = ["Introduction", "Related Work", "Method", "Experiments", "Results", "Discussion", "Limitations", "Conclusion"];

export function demoMainWords(rulebook: Rulebook, pages: number): number {
  // ~18% of a typical page goes to figures, tables and equations.
  return Math.round(pages * rulebook.wordsPerPage * 0.82);
}

export function demoTotalPages(pages: number): number {
  return Math.ceil(pages + REFERENCE_PAGES);
}

export function buildDemoModel(rulebook: Rulebook, o: DemoOptions): DocModel {
  let line = 30;
  const at = (step = 14) => ({ file: FILE, line: (line += step) });

  const sections = BASE_SECTIONS.map((title) => ({ ...at(40), title, level: 1, starred: false }));
  for (const rule of rulebook.requiredSections) {
    if (["abstract", "references", "keywords", "acknowledgments"].includes(rule.id)) continue;
    const titles = sections.map((s) => s.title.toLowerCase());
    if (!rule.aliases.some((a) => titles.some((t) => t.includes(a.toLowerCase())))) {
      const alias = rule.aliases[0];
      sections.push({ ...at(30), title: alias.charAt(0).toUpperCase() + alias.slice(1), level: 1, starred: false });
    }
  }

  const floats: FloatInfo[] = [];
  const labels: LabelInfo[] = [];
  for (let i = 1; i <= 4; i++) {
    const label = `fig:result-${i}`;
    floats.push({ ...at(), kind: "figure", label, hasCaption: true });
    labels.push({ ...at(1), key: label, kind: "figure" });
  }
  for (let i = 1; i <= 2; i++) {
    const label = `tab:ablation-${i}`;
    floats.push({ ...at(), kind: "table", label, hasCaption: true });
    labels.push({ ...at(1), key: label, kind: "table" });
  }

  const citationKeys = Array.from({ length: 28 }, (_, i) => `ref${String(i + 1).padStart(2, "0")}`);
  const mainWords = demoMainWords(rulebook, o.pages);

  const authorBlock = { file: FILE, line: 12, value: o.authorNames ? "\\author{Maya Okafor \\and Lukas Brandt}" : "\\author{Anonymous Author(s)}" };
  const fontFamily = o.formatted ? rulebook.font.families[0] : "computer modern";

  return {
    engine: "latex",
    mainFile: FILE,
    title: "Venue-Aware Evaluation of Long-Context Retrieval",
    authors: o.authorNames
      ? [
          { name: "Maya Okafor", affiliation: "Institute for Applied Research" },
          { name: "Lukas Brandt", affiliation: "Institute for Applied Research" },
        ]
      : [{ name: "Anonymous Author(s)" }],
    authorBlock,
    abstract: { file: FILE, line: 20, value: "We study…", words: 168 },
    keywords: ["retrieval", "long context", "evaluation", "benchmarks"],
    sections,
    mainWords,
    totalWords: mainWords + 168 + 1400,
    references: { file: FILE, line: line + 200 },
    citations: citationKeys.map((key) => ({ ...at(6), key, command: "cite" })),
    bibKeys: new Set(citationKeys),
    bibFilesReferenced: ["refs.bib"],
    bibFilesMissing: [],
    labels,
    refs: labels.map((l) => ({ ...at(3), key: l.key })),
    floats,
    layout: o.formatted
      ? {
          documentClass: rulebook.latex.documentclass,
          classOptions: rulebook.latex.classOptions,
          paper: rulebook.page.size,
          paperSource: `\\documentclass[${rulebook.page.size === "a4" ? "a4paper" : "letterpaper"}]`,
          fontFamily,
          fontSource: "venue template",
          fontSizePt: rulebook.font.sizePt,
          columns: rulebook.page.columns,
          margins: rulebook.page.marginsIn ? { ...rulebook.page.marginsIn } : undefined,
          marginSource: "\\usepackage{geometry}",
          lineSpacing: rulebook.font.lineSpacing ?? 1,
          classAnonymizes: false,
        }
      : {
          documentClass: "article",
          classOptions: ["11pt"],
          paper: "letter",
          paperSource: "\\documentclass[11pt]{article}",
          fontFamily,
          fontSource: "article class default",
          fontSizePt: 11,
          columns: 1,
          margins: { top: 1, bottom: 1, left: 1, right: 1 },
          marginSource: "\\usepackage[margin=1in]{geometry}",
          lineSpacing: 1,
          classAnonymizes: false,
        },
    emails: [],
    urls: [],
    pdfMetadataAuthor: { file: FILE, line: 8, value: o.authorNames ? "Maya Okafor; Lukas Brandt" : "Anonymous" },
    selfIdentifying: [],
    hasChecklist: true,
    hasHighlights: true,
    hasGraphicalAbstract: true,
    runningHead: "Venue-aware long-context retrieval",
    hasAiDisclosure: true,
    hasDataAvailability: true,
    missingInputs: [],
  };
}

export function buildDemoCompile(rulebook: Rulebook, o: DemoOptions): CompileSummary {
  const paper = o.formatted ? rulebook.page.size : "letter";
  const [w, h] = PAGE_PT[paper];
  const family = o.formatted ? rulebook.font.families[0] : "computer modern";
  const bodyFont = PDF_FONT[family] ?? family;
  const whole = Math.floor(o.pages);
  return {
    ok: true,
    at: "2026-12-01T09:00:00.000Z",
    engine: rulebook.latex.engine,
    durationMs: 2400,
    diagnostics: [],
    stats: {
      pages: demoTotalPages(o.pages),
      pageWidth: w,
      pageHeight: h,
      fonts: [bodyFont, `${bodyFont}-Bold`, "CMMI10", "CMSY10"],
      type3Fonts: 0,
      referencesStartPage: whole + 1,
      referencesStartFraction: Math.round((o.pages - whole) * 100) / 100,
    },
  };
}
