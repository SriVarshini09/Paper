import {
  countWords,
  findCommands,
  findEnvironments,
  flattenLatex,
  latexInlineToText,
  latexToPlainText,
  lineIndexer,
  parseDocumentClass,
  parsePackages,
  splitCsv,
  splitDocument,
  stripComments,
} from "@/lib/tex/latex";
import {
  AI_DISCLOSURE_RE,
  CODE_HOST_RE,
  EMAIL_RE,
  SELF_ID_PATTERNS,
  type CitationUse,
  type DocModel,
  type FloatInfo,
  type LabelInfo,
  type LayoutInfo,
  type Loc,
  type SectionInfo,
} from "./model";

/** Defaults applied by common document classes when no option overrides them. */
export const CLASS_DEFAULTS: Record<string, { paper: "letter" | "a4"; fontPt: number; columns: 1 | 2; font: string; margins?: boolean }> = {
  article: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  report: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  book: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  amsart: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  memoir: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  IEEEtran: { paper: "letter", fontPt: 10, columns: 2, font: "times", margins: true },
  acmart: { paper: "letter", fontPt: 10, columns: 2, font: "libertine", margins: true },
  llncs: { paper: "a4", fontPt: 10, columns: 1, font: "computer modern", margins: true },
  elsarticle: { paper: "letter", fontPt: 12, columns: 1, font: "computer modern" },
  "revtex4-2": { paper: "letter", fontPt: 10, columns: 2, font: "computer modern" },
  apa7: { paper: "letter", fontPt: 12, columns: 1, font: "times" },
  svjour3: { paper: "a4", fontPt: 10, columns: 1, font: "computer modern" },
};

const FONT_PACKAGES: Record<string, string> = {
  times: "times",
  mathptmx: "times",
  newtxtext: "times",
  txfonts: "times",
  tgtermes: "times",
  ptm: "times",
  libertine: "libertine",
  libertinus: "libertinus",
  "libertinus-otf": "libertinus",
  "libertinus-type1": "libertinus",
  lmodern: "latin modern",
  helvet: "helvetica",
  uarial: "arial",
  arial: "arial",
  mathpazo: "palatino",
  palatino: "palatino",
  newpxtext: "palatino",
  tgpagella: "palatino",
  charter: "charter",
  XCharter: "charter",
  bitstreamcharter: "charter",
  "charter-otf": "charter",
};

function canonicalFontName(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("times") || n.includes("termes") || n.includes("nimbus rom")) return "times";
  if (n.includes("libertinus")) return "libertinus";
  if (n.includes("libertine")) return "libertine";
  if (n.includes("latin modern")) return "latin modern";
  if (n.includes("computer modern") || n === "cmr") return "computer modern";
  if (n.includes("calibri") || n.includes("carlito")) return "calibri";
  if (n.includes("arial") || n.includes("liberation sans")) return "arial";
  if (n.includes("helvetica")) return "helvetica";
  if (n.includes("georgia") || n.includes("gelasio")) return "georgia";
  if (n.includes("palatino") || n.includes("pagella")) return "palatino";
  if (n.includes("charter")) return "charter";
  return n;
}

const UNIT_TO_IN: Record<string, number> = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72.27, bp: 1 / 72, pc: 12 / 72.27 };

export function lengthToInches(value: string): number | undefined {
  const m = value.trim().match(/^(-?\d*\.?\d+)\s*(in|cm|mm|pt|bp|pc)$/);
  if (!m) return undefined;
  return Number(m[1]) * UNIT_TO_IN[m[2]];
}

const PAPER_SIZES_IN: Record<string, [number, number]> = { letter: [8.5, 11], a4: [8.27, 11.69] };

function parseKeyVals(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let depth = 0;
  let cur = "";
  const parts: string[] = [];
  for (const ch of s) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  for (const p of parts) {
    const [k, ...rest] = p.split("=");
    const key = k.trim();
    if (!key) continue;
    out[key] = rest.join("=").trim().replace(/^\{|\}$/g, "");
  }
  return out;
}

function detectLayout(preamble: string, body: string): LayoutInfo {
  const cls = parseDocumentClass(preamble);
  const packages = parsePackages(preamble);
  const clean = stripComments(preamble);
  const defaults = cls ? CLASS_DEFAULTS[cls.name] : undefined;
  const opts = cls?.options ?? [];
  const layout: LayoutInfo = {
    documentClass: cls?.name,
    classOptions: opts,
    classAnonymizes: false,
  };

  // Paper size
  if (opts.some((o) => /^a4paper$/i.test(o))) Object.assign(layout, { paper: "a4", paperSource: "class option a4paper" });
  else if (opts.some((o) => /^letterpaper$/i.test(o))) Object.assign(layout, { paper: "letter", paperSource: "class option letterpaper" });
  else if (opts.some((o) => /paper$/i.test(o) && !/^(draft|final)paper$/.test(o)))
    Object.assign(layout, { paper: "other", paperSource: `class option ${opts.find((o) => /paper$/i.test(o))}` });
  else if (defaults) Object.assign(layout, { paper: defaults.paper, paperSource: `${cls!.name} default` });

  // Font size
  const sizeOpt = opts.find((o) => /^\d+(\.\d+)?pt$/.test(o));
  if (sizeOpt) layout.fontSizePt = parseFloat(sizeOpt);
  else if (cls?.name === "acmart") layout.fontSizePt = opts.includes("sigconf") ? 10 : 10;
  else if (defaults) layout.fontSizePt = defaults.fontPt;

  // Columns
  if (opts.includes("twocolumn")) layout.columns = 2;
  else if (opts.includes("onecolumn")) layout.columns = 1;
  else if (cls?.name === "acmart") layout.columns = opts.some((o) => /^(sigconf|sigplan)$/.test(o)) ? 2 : 1;
  else if (cls?.name === "elsarticle") layout.columns = opts.some((o) => /^(3p|5p)$/.test(o)) && opts.includes("twocolumn") ? 2 : opts.includes("5p") ? 2 : 1;
  else if (defaults) layout.columns = defaults.columns;
  if (/\\twocolumn(?![A-Za-z])/.test(stripComments(body)) && layout.columns !== 2) layout.columns = 2;

  // Font family
  if (defaults) Object.assign(layout, { fontFamily: defaults.font, fontSource: `${cls!.name} default` });
  for (const p of packages) {
    if (FONT_PACKAGES[p.name]) Object.assign(layout, { fontFamily: FONT_PACKAGES[p.name], fontSource: `\\usepackage{${p.name}}` });
  }
  const rmdefault = clean.match(/\\renewcommand\s*\{?\\rmdefault\}?\s*\{(\w+)\}/);
  if (rmdefault && FONT_PACKAGES[rmdefault[1]]) Object.assign(layout, { fontFamily: FONT_PACKAGES[rmdefault[1]], fontSource: "\\rmdefault" });
  const mainfont = findCommands(clean, "setmainfont", 1)[0];
  if (mainfont?.args[0]) Object.assign(layout, { fontFamily: canonicalFontName(mainfont.args[0]), fontSource: "\\setmainfont" });

  // Margins via geometry / fullpage
  const geometryArgs: string[] = [];
  for (const p of packages) {
    if (p.name === "geometry" && p.options.length) geometryArgs.push(p.options.join(","));
    if (p.name === "fullpage") Object.assign(layout, { margins: { top: 1, bottom: 1, left: 1, right: 1 }, marginSource: "\\usepackage{fullpage}" });
  }
  for (const g of findCommands(clean, "geometry", 1)) geometryArgs.push(g.args[0] ?? "");
  if (geometryArgs.length) {
    const kv = parseKeyVals(geometryArgs.join(","));
    if ("a4paper" in kv || kv.paper === "a4paper") Object.assign(layout, { paper: "a4", paperSource: "geometry a4paper" });
    if ("letterpaper" in kv || kv.paper === "letterpaper") Object.assign(layout, { paper: "letter", paperSource: "geometry letterpaper" });
    const m: NonNullable<LayoutInfo["margins"]> = { ...(layout.margins ?? {}) };
    const all = kv.margin ? lengthToInches(kv.margin) : undefined;
    if (all !== undefined) Object.assign(m, { top: all, bottom: all, left: all, right: all });
    const pair = (v?: string) => (v ? v.split(",").map((x) => lengthToInches(x)) : []);
    const [hl, hr] = pair(kv.hmargin);
    const [vt, vb] = pair(kv.vmargin);
    if (hl !== undefined) Object.assign(m, { left: hl, right: hr ?? hl });
    if (vt !== undefined) Object.assign(m, { top: vt, bottom: vb ?? vt });
    for (const [k, side] of [
      ["left", "left"],
      ["lmargin", "left"],
      ["inner", "left"],
      ["right", "right"],
      ["rmargin", "right"],
      ["outer", "right"],
      ["top", "top"],
      ["tmargin", "top"],
      ["bottom", "bottom"],
      ["bmargin", "bottom"],
    ] as const) {
      const v = kv[k] ? lengthToInches(kv[k]) : undefined;
      if (v !== undefined) m[side] = v;
    }
    const paperIn = PAPER_SIZES_IN[layout.paper === "a4" ? "a4" : "letter"];
    const tw = kv.textwidth ? lengthToInches(kv.textwidth) : undefined;
    const th = kv.textheight ? lengthToInches(kv.textheight) : undefined;
    if (tw !== undefined && m.left === undefined) m.left = m.right = (paperIn[0] - tw) / 2;
    if (th !== undefined && m.top === undefined) m.top = m.bottom = (paperIn[1] - th) / 2;
    if (Object.keys(m).length) Object.assign(layout, { margins: m, marginSource: "geometry" });
  }

  // Line spacing
  const all = clean + "\n" + stripComments(body);
  if (/\\doublespacing\b/.test(all) || /\\usepackage\[[^\]]*doublespacing[^\]]*\]\{setspace\}/.test(clean)) layout.lineSpacing = 2;
  else if (/\\onehalfspacing\b/.test(all)) layout.lineSpacing = 1.5;
  const stretch = all.match(/\\setstretch\{([\d.]+)\}|\\linespread\{([\d.]+)\}|\\renewcommand\{?\\baselinestretch\}?\{([\d.]+)\}/);
  if (stretch) {
    const v = parseFloat(stretch[1] ?? stretch[2] ?? stretch[3]);
    // \linespread{1.6} ≈ double spacing at 12pt in LaTeX terms
    layout.lineSpacing = stretch[2] ? (v >= 1.6 ? 2 : v >= 1.25 ? 1.5 : 1) : v;
  }
  if (cls?.name === "apa7" && (opts.includes("man") || !opts.some((o) => /^(jou|doc|stu)$/.test(o)))) layout.lineSpacing = 2;

  // Class-level anonymisation
  if (cls?.name === "acmart" && opts.includes("anonymous")) layout.classAnonymizes = true;
  const neurips = packages.find((p) => /^neurips_\d{4}$|^icml\d{4}$|^iclr\d{4}_conference$/.test(p.name));
  if (neurips) {
    const isFinal = neurips.options.some((o) => /^(final|preprint|accepted)$/.test(o));
    if (!isFinal) layout.classAnonymizes = true;
    // NeurIPS/ICML style files fix the page geometry.
    layout.paper ??= "letter";
  }
  if (cls?.name === "llncs" && /\\institute\{\s*Anonymous/.test(clean)) layout.classAnonymizes = false;
  return layout;
}

function extractBibKeys(bib: string): string[] {
  const keys: string[] = [];
  const re = /@(\w+)\s*[{(]\s*([^,\s]+)\s*,/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bib))) {
    const type = m[1].toLowerCase();
    if (type === "string" || type === "comment" || type === "preamble") continue;
    keys.push(m[2]);
  }
  return keys;
}

const CITE_CMDS =
  /cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|parencite|textcite|autocite|footcite|smartcite|fullcite|supercite|nocite|Citep|Citet|Parencite|Textcite|Autocite/;
const REF_CMDS = /ref|autoref|cref|Cref|eqref|pageref|vref|nameref|subref|Autoref/;

function sectionLevel(cmd: string): number {
  return { part: -1, chapter: 0, section: 1, subsection: 2, subsubsection: 3, paragraph: 4 }[cmd] ?? 1;
}

export interface LatexProjectInput {
  files: Map<string, string>;
  main: string;
}

/** Builds a DocModel from a LaTeX project (main file + \input-ed files + .bib files). */
export function analyzeLatex({ files, main }: LatexProjectInput): DocModel {
  const flat = flattenLatex(files, main);
  const src = flat.text;
  const clean = stripComments(src);
  const lineOf = lineIndexer(clean);
  const at = (index: number): Loc => {
    const l = lineOf(index);
    return flat.map[l - 1] ?? { file: main, line: l };
  };
  const parts = splitDocument(src);
  const body = parts.body;
  const bodyClean = stripComments(body);
  const bodyOffset = parts.bodyOffset;
  const layout = detectLayout(parts.preamble, body);

  // Title / authors
  const titleCmd = findCommands(clean, "title", 1)[0];
  const title = titleCmd?.args[0] ? latexInlineToText(titleCmd.args[0]) : undefined;
  const authorCmds = findCommands(clean, "author", 1);
  const authors: DocModel["authors"] = [];
  let authorBlock: DocModel["authorBlock"];
  if (authorCmds.length) {
    const first = authorCmds[0];
    const raw = authorCmds.map((a) => a.args[0] ?? "").join("\n");
    authorBlock = { ...at(first.index), value: raw };
    for (const a of authorCmds) {
      const arg = a.args[0] ?? "";
      const blockNames = findCommands(arg, "IEEEauthorblockN", 1).map((c) => c.args[0] ?? "");
      const names = blockNames.length ? blockNames : arg.split(/\\and\b|\\And\b|\\AND\b/);
      for (const n of names) {
        const nameOnly = n.split(/\\\\|\\thanks|\\inst|\\textsuperscript|\$\^/)[0];
        const name = latexInlineToText(nameOnly).replace(/[,;]+$/, "").trim();
        if (name) authors.push({ name });
      }
    }
  }
  // acmart / elsarticle affiliations
  for (const c of findCommands(clean, /affiliation|institute|address|IEEEauthorblockA/, 1)) {
    const text = latexInlineToText(c.args[0] ?? "");
    if (text && authors.length) {
      const target = authors.find((a) => !a.affiliation) ?? authors[authors.length - 1];
      target.affiliation = text;
    }
  }

  // Abstract
  let abstract: DocModel["abstract"];
  const absEnv = findEnvironments(clean, "abstract")[0];
  const absCmd = absEnv ? undefined : findCommands(clean, "abstract", 1)[0];
  if (absEnv || absCmd) {
    const content = absEnv ? absEnv.content : absCmd!.args[0] ?? "";
    const text = latexToPlainText(content).replace(/\s+/g, " ").trim();
    abstract = { ...at(absEnv ? absEnv.start : absCmd!.index), value: text, words: countWords(text) };
  }

  // Keywords
  const keywords: string[] = [];
  for (const env of ["IEEEkeywords", "keyword", "keywords"]) {
    for (const k of findEnvironments(clean, env)) keywords.push(...latexInlineToText(k.content.replace(/\\sep/g, ",")).split(/[,;]|\s·\s/));
  }
  for (const k of findCommands(clean, /keywords/, 1)) keywords.push(...latexInlineToText((k.args[0] ?? "").replace(/\\and/g, ",")).split(/[,;]/));
  const kwLine = clean.match(/\\textbf\{\s*(?:Index Terms|Keywords)\s*[:.—-]?\s*\}\s*[:.—-]?\s*([^\n]+)/i);
  if (kwLine) keywords.push(...latexInlineToText(kwLine[1]).split(/[,;]/));

  // Sections
  const sections: SectionInfo[] = findCommands(clean, /part|chapter|section|subsection|subsubsection/, 1).map((c) => ({
    ...at(c.index),
    title: latexInlineToText(c.args[0] ?? ""),
    level: sectionLevel(c.name),
    starred: c.star,
  }));

  // Acknowledgments
  let acknowledgments: DocModel["acknowledgments"];
  const ackEnv = [...findEnvironments(clean, "acks"), ...findEnvironments(clean, "ack"), ...findEnvironments(clean, "acknowledgments"), ...findEnvironments(clean, "acknowledgements")][0];
  if (ackEnv) acknowledgments = { ...at(ackEnv.start), value: latexToPlainText(ackEnv.content).trim() };
  const ackSection = findCommands(clean, /section|subsection/, 1).find((c) => /acknowledg/i.test(c.args[0] ?? ""));
  if (!acknowledgments && ackSection) {
    const nextSec = findCommands(clean.slice(ackSection.end), /section|bibliography|printbibliography|appendix|end\{document/, 0)[0];
    const content = clean.slice(ackSection.end, nextSec ? ackSection.end + nextSec.index : undefined);
    acknowledgments = { ...at(ackSection.index), value: latexToPlainText(content).replace(/\s+/g, " ").trim() };
  }
  for (const c of findCommands(clean, /acknowledgments|acknowledgements/, 1)) {
    acknowledgments ??= { ...at(c.index), value: latexToPlainText(c.args[0] ?? "").trim() };
  }

  // References & appendix positions (within body)
  const refCmd = findCommands(bodyClean, /bibliography|printbibliography/, 0)[0] ?? undefined;
  const theBib = findEnvironments(bodyClean, "thebibliography")[0];
  const refIndex = Math.min(refCmd ? refCmd.index : Infinity, theBib ? theBib.start : Infinity);
  const appendixCmd = findCommands(bodyClean, /appendix/, 0)[0];
  const appendicesEnv = findEnvironments(bodyClean, "appendices")[0];
  const appIndex = Math.min(appendixCmd ? appendixCmd.index : Infinity, appendicesEnv ? appendicesEnv.start : Infinity);
  const references = Number.isFinite(refIndex) ? at(bodyOffset + refIndex) : undefined;
  const appendix = Number.isFinite(appIndex) ? at(bodyOffset + appIndex) : undefined;

  // Word counts
  const mainEnd = Math.min(refIndex, appIndex, bodyClean.length);
  let mainSrc = bodyClean.slice(0, mainEnd);
  if (absEnv) mainSrc = mainSrc.replace(stripComments(absEnv.content), " ");
  for (const env of ["acks", "ack", "IEEEkeywords", "keyword", "keywords", "abstract"]) {
    for (const e of findEnvironments(mainSrc, env)) mainSrc = mainSrc.slice(0, e.start) + " ".repeat(e.end - e.start) + mainSrc.slice(e.end);
  }
  if (ackSection && ackSection.index > bodyOffset) {
    const rel = ackSection.index - bodyOffset;
    if (rel < mainSrc.length) {
      const nextSec = findCommands(mainSrc.slice(rel + 5), /section/, 1)[0];
      const stop = nextSec ? rel + 5 + nextSec.index : mainSrc.length;
      mainSrc = mainSrc.slice(0, rel) + mainSrc.slice(stop);
    }
  }
  mainSrc = mainSrc.replace(/\\maketitle/g, " ");
  const mainWords = countWords(latexToPlainText(mainSrc));
  const totalWords = countWords(latexToPlainText(bodyClean));

  // Citations
  const citations: CitationUse[] = [];
  for (const c of findCommands(clean, CITE_CMDS, 1)) {
    for (const key of splitCsv(c.args[0] ?? "")) {
      if (c.name === "nocite" && key === "*") continue;
      citations.push({ ...at(c.index), key, command: c.name });
    }
  }

  // Bibliography sources
  const bibFilesReferenced: string[] = [];
  for (const c of findCommands(clean, /bibliography|addbibresource|addglobalbib/, 1)) {
    for (const name of splitCsv(c.args[0] ?? "")) bibFilesReferenced.push(name.endsWith(".bib") ? name : `${name}.bib`);
  }
  const bibKeys = new Set<string>();
  const bibFilesMissing: string[] = [];
  const bibCandidates = bibFilesReferenced.length ? bibFilesReferenced : [...files.keys()].filter((f) => f.endsWith(".bib"));
  for (const name of bibCandidates) {
    const dir = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
    const content = files.get(name) ?? files.get(dir + name) ?? files.get(name.replace(/^\.\//, ""));
    if (content === undefined) bibFilesMissing.push(name);
    else extractBibKeys(content).forEach((k) => bibKeys.add(k));
  }
  for (const b of findCommands(clean, "bibitem", 1)) if (b.args[0]) bibKeys.add(b.args[0].trim());

  // Floats, labels, refs
  const floats: FloatInfo[] = [];
  const floatRanges: { start: number; end: number; kind: "figure" | "table" }[] = [];
  for (const kind of ["figure", "figure*", "table", "table*", "wrapfigure", "wraptable", "SCfigure"] as const) {
    for (const e of findEnvironments(clean, kind)) {
      const k = kind.startsWith("figure") || kind === "wrapfigure" || kind === "SCfigure" ? "figure" : "table";
      const label = findCommands(e.content, "label", 1)[0]?.args[0]?.trim();
      floats.push({ ...at(e.start), kind: k, label, hasCaption: /\\caption/.test(e.content) });
      floatRanges.push({ start: e.start, end: e.end, kind: k });
    }
  }
  const eqRanges = ["equation", "align", "gather", "multline", "eqnarray"].flatMap((n) => [...findEnvironments(clean, n), ...findEnvironments(clean, `${n}*`)]);
  const algRanges = findEnvironments(clean, "algorithm");
  const labels: LabelInfo[] = findCommands(clean, "label", 1).map((c) => {
    const key = (c.args[0] ?? "").trim();
    const fl = floatRanges.find((r) => c.index > r.start && c.index < r.end);
    let kind: LabelInfo["kind"] = fl ? fl.kind : "other";
    if (!fl) {
      if (eqRanges.some((r) => c.index > r.start && c.index < r.end)) kind = "equation";
      else if (algRanges.some((r) => c.index > r.start && c.index < r.end)) kind = "algorithm";
      else if (/^(sec|ch|chap|app|subsec)[:\-]/i.test(key)) kind = "section";
      else if (/^fig[:\-]/i.test(key)) kind = "figure";
      else if (/^tab[:\-]/i.test(key)) kind = "table";
    }
    return { ...at(c.index), key, kind };
  });
  const refs = findCommands(clean, REF_CMDS, 1).flatMap((c) => splitCsv(c.args[0] ?? "").map((key) => ({ ...at(c.index), key })));

  // Anonymity signals
  const emails = [...clean.matchAll(EMAIL_RE)].map((m) => ({ ...at(m.index ?? 0), value: m[0] }));
  const urls = [...clean.matchAll(CODE_HOST_RE)].map((m) => ({ ...at(m.index ?? 0), value: m[0] }));
  const pdfAuthor = clean.match(/pdfauthor\s*=\s*\{([^}]*)\}/);
  const pdfMetadataAuthor = pdfAuthor && pdfAuthor[1].trim() ? { ...at(pdfAuthor.index ?? 0), value: pdfAuthor[1].trim() } : undefined;
  const selfIdentifying: DocModel["selfIdentifying"] = [];
  for (const re of SELF_ID_PATTERNS) {
    for (const m of bodyClean.matchAll(re)) selfIdentifying.push({ ...at(bodyOffset + (m.index ?? 0)), value: m[0] });
  }

  const lowered = clean.toLowerCase();
  const sectionTitles = sections.map((s) => s.title.toLowerCase());
  return {
    engine: "latex",
    mainFile: main,
    title,
    authors,
    authorBlock,
    abstract,
    keywords: keywords.map((k) => k.trim().replace(/\.$/, "")).filter(Boolean),
    sections,
    mainWords,
    totalWords,
    appendix,
    references,
    acknowledgments,
    citations,
    bibKeys,
    bibFilesReferenced,
    bibFilesMissing,
    labels,
    refs,
    floats,
    layout,
    emails,
    urls,
    pdfMetadataAuthor,
    selfIdentifying,
    hasChecklist: sectionTitles.some((t) => t.includes("checklist")) || /neurips paper checklist|\\input\{checklist/.test(lowered),
    hasHighlights: findEnvironments(clean, "highlights").length > 0 || [...files.keys()].some((f) => /highlights/i.test(f)),
    hasGraphicalAbstract: findEnvironments(clean, "graphicalabstract").length > 0 || [...files.keys()].some((f) => /graphical[_-]?abstract/i.test(f)),
    runningHead: findCommands(clean, /shorttitle|runninghead|markboth|fancyhead|lhead|rhead|chead/, 1)[0]?.args[0],
    hasAiDisclosure: AI_DISCLOSURE_RE.test(clean),
    hasDataAvailability: sectionTitles.some((t) => /data (?:and code )?availability|code availability/.test(t)),
    missingInputs: flat.missing,
  };
}
