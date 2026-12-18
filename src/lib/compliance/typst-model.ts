import { countWords } from "@/lib/tex/latex";
import {
  findTypstCalls,
  namedArg,
  readTypstGroup,
  stripTypstComments,
  typstLengthToInches,
  typstToPlainText,
  unquote,
} from "@/lib/typst/parse";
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

interface Flat {
  text: string;
  map: Loc[];
}

function flattenTypst(files: Map<string, string>, main: string, depth = 0): Flat {
  const src = files.get(main) ?? "";
  if (depth > 10) return { text: "", map: [] };
  const lines = src.split(/\r?\n/);
  const out: string[] = [];
  const map: Loc[] = [];
  const dir = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  lines.forEach((line, i) => {
    const inc = line.match(/^\s*#include\s+"([^"]+)"\s*$/);
    const target = inc ? [inc[1], dir + inc[1]].find((p) => files.has(p)) : undefined;
    if (target) {
      const child = flattenTypst(files, target, depth + 1);
      out.push(...child.text.split("\n"));
      map.push(...child.map);
    } else {
      out.push(line);
      map.push({ file: main, line: i + 1 });
    }
  });
  return { text: out.join("\n"), map };
}

function canonicalFont(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const first = v.trim().startsWith("(") ? v.trim().slice(1).split(",")[0] : v;
  const name = unquote(first?.trim())?.toLowerCase();
  if (!name) return undefined;
  if (name.includes("times") || name.includes("termes") || name.includes("nimbus rom")) return "times";
  if (name.includes("libertinus")) return "libertinus";
  if (name.includes("libertine")) return "libertine";
  if (name.includes("new computer modern") || name.includes("computer modern")) return "computer modern";
  if (name.includes("latin modern")) return "latin modern";
  if (name.includes("calibri") || name.includes("carlito")) return "calibri";
  if (name.includes("arial") || name.includes("liberation sans")) return "arial";
  if (name.includes("georgia")) return "georgia";
  if (name.includes("palatino") || name.includes("pagella")) return "palatino";
  if (name.includes("charter")) return "charter";
  return name;
}

function findSetRules(src: string, name: string): { args: string; index: number }[] {
  const out: { args: string; index: number }[] = [];
  const re = new RegExp(`(?:^|[\\s;{\\[#])set\\s+${name}\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const open = m.index + m[0].length - 1;
    const g = readTypstGroup(src, open);
    if (g) out.push({ args: g.content, index: m.index });
  }
  return out;
}

function hayagrivaKeys(yaml: string): string[] {
  return [...yaml.matchAll(/^([A-Za-z0-9_:.\-]+):\s*$/gm)].map((m) => m[1]);
}

function bibtexKeys(bib: string): string[] {
  return [...bib.matchAll(/@(\w+)\s*[{(]\s*([^,\s]+)\s*,/g)]
    .filter((m) => !/^(string|comment|preamble)$/i.test(m[1]))
    .map((m) => m[2]);
}

export function analyzeTypst({ files, main }: { files: Map<string, string>; main: string }): DocModel {
  const flat = flattenTypst(files, main);
  const clean = stripTypstComments(flat.text);
  const starts: number[] = [0];
  for (let i = 0; i < clean.length; i++) if (clean[i] === "\n") starts.push(i + 1);
  const at = (index: number): Loc => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return flat.map[lo] ?? { file: main, line: lo + 1 };
  };

  // Layout: settings may live in the template file(s); main-file rules win.
  const layout: LayoutInfo = { classOptions: [], classAnonymizes: false };
  const typFiles = [...files.entries()].filter(([p]) => p.endsWith(".typ"));
  typFiles.sort(([a], [b]) => (a === main ? 1 : b === main ? -1 : 0));
  for (const [path, content] of typFiles) {
    const text = stripTypstComments(content);
    for (const rule of findSetRules(text, "page")) {
      const paper = unquote(namedArg(rule.args, "paper"));
      if (paper) Object.assign(layout, { paper: paper === "us-letter" ? "letter" : paper === "a4" ? "a4" : "other", paperSource: `${path}: set page(paper: "${paper}")` });
      const cols = namedArg(rule.args, "columns");
      if (cols && /^\d$/.test(cols.trim())) layout.columns = Number(cols.trim()) === 2 ? 2 : 1;
      const margin = namedArg(rule.args, "margin");
      if (margin) {
        const m: NonNullable<LayoutInfo["margins"]> = {};
        if (margin.trim().startsWith("(")) {
          const inner = margin.trim().slice(1, -1);
          const rest = typstLengthToInches(namedArg(inner, "rest"));
          const x = typstLengthToInches(namedArg(inner, "x")) ?? rest;
          const y = typstLengthToInches(namedArg(inner, "y")) ?? rest;
          m.left = typstLengthToInches(namedArg(inner, "left")) ?? typstLengthToInches(namedArg(inner, "inside")) ?? x;
          m.right = typstLengthToInches(namedArg(inner, "right")) ?? typstLengthToInches(namedArg(inner, "outside")) ?? x;
          m.top = typstLengthToInches(namedArg(inner, "top")) ?? y;
          m.bottom = typstLengthToInches(namedArg(inner, "bottom")) ?? y;
        } else {
          const all = typstLengthToInches(margin);
          if (all !== undefined) Object.assign(m, { top: all, bottom: all, left: all, right: all });
        }
        Object.assign(layout, { margins: m, marginSource: `${path}: set page(margin: ...)` });
      }
    }
    for (const rule of findSetRules(text, "text")) {
      const font = canonicalFont(namedArg(rule.args, "font"));
      if (font) Object.assign(layout, { fontFamily: font, fontSource: `${path}: set text(font: ...)` });
      const size = namedArg(rule.args, "size");
      const pt = size?.trim().match(/^(\d+(?:\.\d+)?)pt$/);
      if (pt) layout.fontSizePt = Number(pt[1]);
    }
    for (const rule of findSetRules(text, "par")) {
      const leading = namedArg(rule.args, "leading");
      const em = leading?.trim().match(/^(\d*\.?\d+)em$/);
      // Typst default leading is 0.65em ≈ single spacing; ~1.5em+ reads as double spacing.
      if (em) layout.lineSpacing = Number(em[1]) >= 1.4 ? 2 : Number(em[1]) >= 1 ? 1.5 : 1;
    }
    if (/columns:\s*2/.test(text) && /place\(|scope:\s*"parent"/.test(text) && layout.columns === undefined) layout.columns = 2;
  }
  layout.paper ??= "a4"; // Typst default
  layout.paperSource ??= "Typst default (A4)";
  layout.fontFamily ??= "libertinus";
  layout.fontSource ??= "Typst default (Libertinus Serif)";
  layout.fontSizePt ??= 11;
  layout.columns ??= 1;

  // Front matter from `#show: paper.with(...)` (PaperForge templates) or plain markup
  const showCall = clean.match(/#show:\s*[\w.-]+\.with\(/);
  let title: string | undefined;
  let abstract: DocModel["abstract"];
  const authors: DocModel["authors"] = [];
  const keywords: string[] = [];
  let authorBlock: DocModel["authorBlock"];
  let blind = false;
  if (showCall) {
    const open = (showCall.index ?? 0) + showCall[0].length - 1;
    const g = readTypstGroup(clean, open);
    if (g) {
      const args = g.content;
      title = unquote(namedArg(args, "title"))?.replace(/\s+/g, " ").trim();
      const abs = namedArg(args, "abstract");
      if (abs && abs !== "none") {
        const text = typstToPlainText(unquote(abs) ?? "").replace(/\s+/g, " ").trim();
        const absIdx = clean.indexOf("abstract:", open);
        abstract = { ...at(absIdx >= 0 ? absIdx : open), value: text, words: countWords(text) };
      }
      const auth = namedArg(args, "authors");
      if (auth) {
        const authIdx = clean.indexOf("authors:", open);
        authorBlock = { ...at(authIdx >= 0 ? authIdx : open), value: auth };
        for (const m of auth.matchAll(/\(\s*name:\s*"((?:[^"\\]|\\.)*)"([^)]*)\)/g)) {
          authors.push({
            name: m[1],
            affiliation: unquote(namedArg(m[2], "affiliation")),
            email: unquote(namedArg(m[2], "email")),
          });
        }
      }
      const kw = namedArg(args, "keywords");
      if (kw) keywords.push(...[...kw.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]));
      blind = /blind:\s*true/.test(args);
    }
  }
  if (!title) {
    const t = clean.match(/#set document\([^)]*title:\s*(?:"([^"]*)"|\[([^\]]*)\])/);
    title = t?.[1] ?? t?.[2];
  }
  if (blind) layout.classAnonymizes = true;

  // Headings
  const sections: SectionInfo[] = [];
  const headingRe = /^[ \t]*(=+)[ \t]+(.+?)\s*(<[^>]+>)?\s*$/gm;
  let hm: RegExpExecArray | null;
  while ((hm = headingRe.exec(clean))) {
    sections.push({ ...at(hm.index), title: typstToPlainText(hm[2]).replace(/\s+/g, " ").trim(), level: hm[1].length, starred: false });
  }
  for (const c of findTypstCalls(clean, "heading")) {
    const lvl = Number(namedArg(c.args, "level") ?? 1);
    sections.push({ ...at(c.index), title: typstToPlainText(c.content[0] ?? "").trim(), level: lvl, starred: /outlined:\s*false|numbering:\s*none/.test(c.args) });
  }
  sections.sort((a, b) => (a.file === b.file ? a.line - b.line : 0));

  // Bibliography
  const bibCall = findTypstCalls(clean, "bibliography")[0];
  const bibFilesReferenced: string[] = [];
  if (bibCall) for (const m of bibCall.args.matchAll(/"([^"]+\.(?:bib|ya?ml))"/g)) bibFilesReferenced.push(m[1]);
  const bibKeys = new Set<string>();
  const bibFilesMissing: string[] = [];
  for (const f of bibFilesReferenced) {
    const content = files.get(f) ?? files.get(f.replace(/^\.\//, ""));
    if (content === undefined) bibFilesMissing.push(f);
    else (f.endsWith(".bib") ? bibtexKeys(content) : hayagrivaKeys(content)).forEach((k) => bibKeys.add(k));
  }
  const references = bibCall ? at(bibCall.index) : undefined;

  // Labels / floats
  const labels: LabelInfo[] = [];
  const floats: FloatInfo[] = [];
  const figureCalls = findTypstCalls(clean, "figure");
  for (const f of figureCalls) {
    const isTable = /kind:\s*table/.test(f.args) || /^\s*table\(/.test(f.args) || /\btable\(/.test(f.args.slice(0, 200));
    const after = clean.slice(f.end, f.end + 80).match(/^\s*<([A-Za-z0-9_:.\-]+)>/);
    floats.push({ ...at(f.index), kind: isTable ? "table" : "figure", label: after?.[1], hasCaption: /caption:/.test(f.args) });
    if (after) labels.push({ ...at(f.index), key: after[1], kind: isTable ? "table" : "figure" });
  }
  const floatLabelKeys = new Set(labels.map((l) => l.key));
  for (const m of clean.matchAll(/<([A-Za-z0-9_:.\-]+)>/g)) {
    const key = m[1];
    if (floatLabelKeys.has(key) || /^https?:/.test(key)) continue;
    const before = clean.slice(Math.max(0, (m.index ?? 0) - 200), m.index);
    const lineStart = before.lastIndexOf("\n");
    const lineText = before.slice(lineStart + 1);
    const kind: LabelInfo["kind"] = /^\s*=+\s/.test(lineText) ? "section" : /\$\s*$/.test(before) ? "equation" : "other";
    labels.push({ ...at(m.index ?? 0), key, kind });
  }
  const labelKeys = new Set(labels.map((l) => l.key));

  // Citations vs references (@key is both in Typst)
  const citations: CitationUse[] = [];
  const refs: DocModel["refs"] = [];
  for (const m of clean.matchAll(/(?<![\w.@\\])@([A-Za-z0-9_:\-]+(?:\.[A-Za-z0-9_:\-]+)*)/g)) {
    const key = m[1];
    const loc = at(m.index ?? 0);
    if (labelKeys.has(key)) refs.push({ ...loc, key });
    else citations.push({ ...loc, key, command: "@" });
  }
  for (const c of findTypstCalls(clean, "cite")) {
    const lab = c.args.match(/<([A-Za-z0-9_:.\-]+)>|label\("([^"]+)"\)/);
    if (lab) citations.push({ ...at(c.index), key: lab[1] ?? lab[2], command: "#cite" });
  }
  for (const c of findTypstCalls(clean, "ref")) {
    const lab = c.args.match(/<([A-Za-z0-9_:.\-]+)>/);
    if (lab) refs.push({ ...at(c.index), key: lab[1] });
  }

  // Appendix & acknowledgments
  const appendixSection = sections.find((s) => /^appendi/i.test(s.title));
  const ackSection = sections.find((s) => /acknowledg/i.test(s.title));
  let acknowledgments: DocModel["acknowledgments"];
  if (ackSection) {
    const lines = clean.split("\n");
    const startLine = flat.map.findIndex((l) => l.file === ackSection.file && l.line === ackSection.line);
    const textLines: string[] = [];
    for (let i = startLine + 1; i >= 1 && i < lines.length; i++) {
      if (/^\s*=+\s/.test(lines[i]) || /#bibliography\(/.test(lines[i])) break;
      textLines.push(lines[i]);
    }
    acknowledgments = { file: ackSection.file, line: ackSection.line, value: typstToPlainText(textLines.join("\n")).replace(/\s+/g, " ").trim() };
  }

  // Word counts: body after the show rule, before bibliography/appendix
  const bodyStart = showCall ? (readTypstGroup(clean, (showCall.index ?? 0) + showCall[0].length - 1)?.end ?? 0) : 0;
  const lineToOffset = (loc?: Loc) => {
    if (!loc) return Infinity;
    const idx = flat.map.findIndex((l) => l.file === loc.file && l.line === loc.line);
    return idx >= 0 ? starts[idx] : Infinity;
  };
  const stops = [bibCall ? bibCall.index : Infinity, lineToOffset(appendixSection), lineToOffset(ackSection)];
  const mainEnd = Math.min(...stops, clean.length);
  const mainWords = countWords(typstToPlainText(clean.slice(bodyStart, mainEnd)));
  const totalWords = countWords(typstToPlainText(clean.slice(bodyStart)));

  const emails = [...clean.matchAll(EMAIL_RE)].map((m) => ({ ...at(m.index ?? 0), value: m[0] }));
  const urls = [...clean.matchAll(CODE_HOST_RE)].map((m) => ({ ...at(m.index ?? 0), value: m[0] }));
  const selfIdentifying: DocModel["selfIdentifying"] = [];
  for (const re of SELF_ID_PATTERNS) for (const m of clean.slice(bodyStart).matchAll(re)) selfIdentifying.push({ ...at(bodyStart + (m.index ?? 0)), value: m[0] });
  const docAuthor = clean.match(/#set document\([^)]*author:\s*(?:"([^"]+)"|\(([^)]*)\))/);
  const sectionTitles = sections.map((s) => s.title.toLowerCase());

  return {
    engine: "typst",
    mainFile: main,
    title,
    authors,
    authorBlock,
    abstract,
    keywords,
    sections,
    mainWords,
    totalWords,
    appendix: appendixSection ? { file: appendixSection.file, line: appendixSection.line } : undefined,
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
    pdfMetadataAuthor: docAuthor ? { ...at(docAuthor.index ?? 0), value: (docAuthor[1] ?? docAuthor[2]).trim() } : undefined,
    selfIdentifying,
    hasChecklist: sectionTitles.some((t) => t.includes("checklist")),
    hasHighlights: sectionTitles.some((t) => t.includes("highlights")) || [...files.keys()].some((f) => /highlights/i.test(f)),
    hasGraphicalAbstract: [...files.keys()].some((f) => /graphical[_-]?abstract/i.test(f)),
    runningHead: clean.match(/header:\s*\[([^\]]+)\]/)?.[1],
    hasAiDisclosure: AI_DISCLOSURE_RE.test(clean),
    hasDataAvailability: sectionTitles.some((t) => /data (?:and code )?availability|code availability/.test(t)),
    missingInputs: [],
  };
}
