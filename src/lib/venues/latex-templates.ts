/**
 * LaTeX venue templates: turn a Rulebook + TemplateData into a complete main.tex.
 * Pure string generation – safe for server and client.
 */
import type { Author, Rulebook, RenderedProject, TemplateData } from "./types";

export interface LatexClassDefaults {
  paper: "letter" | "a4";
  fontPt: number;
  columns: 1 | 2;
  /** Canonical lower-case font family (see rulebook font families). */
  font: string;
}

/**
 * Defaults a document class applies when no explicit option overrides them.
 * `acmart` describes the sigconf format (the one PaperForge targets); `acmart/<format>`
 * keys cover other acmart formats for analyzers that inspect class options.
 */
export const latexClassDefaults: Record<string, LatexClassDefaults> = {
  article: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  report: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  book: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  amsart: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  memoir: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  scrartcl: { paper: "a4", fontPt: 11, columns: 1, font: "latin modern" },
  IEEEtran: { paper: "letter", fontPt: 10, columns: 2, font: "times" },
  acmart: { paper: "letter", fontPt: 9, columns: 2, font: "libertinus" },
  "acmart/sigconf": { paper: "letter", fontPt: 9, columns: 2, font: "libertinus" },
  "acmart/manuscript": { paper: "letter", fontPt: 10, columns: 1, font: "libertinus" },
  "acmart/acmsmall": { paper: "letter", fontPt: 10, columns: 1, font: "libertinus" },
  llncs: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  elsarticle: { paper: "letter", fontPt: 10, columns: 1, font: "computer modern" },
  "revtex4-2": { paper: "letter", fontPt: 10, columns: 2, font: "computer modern" },
  apa7: { paper: "letter", fontPt: 12, columns: 1, font: "times" },
};

// ───────────────────────────── helpers ─────────────────────────────

/** Escape plain text for LaTeX (author names, affiliations, emails, keywords). */
export function escapeLatex(text: string): string {
  return text
    .replace(/\\/g, "\u0000BS\u0000")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\u0000BS\u0000/g, "\\textbackslash{}")
    .replace(/\s+/g, " ")
    .trim();
}

const PKG_LINE = /^\s*\\(?:usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{([^}]*)\}(.*)$/;
const NEWTHEOREM = /^\s*\\(?:newtheorem|spnewtheorem)\*?\s*\{([^}]+)\}/;
/** Venue-specific style files that will not exist after re-targeting. */
const VENUE_STYLE_PKG = /^(neurips|nips|icml|iclr|aaai|cvpr|iccv|eccv|acl|emnlp|naacl|coling|colm)[_\d-]*\w*$/i;
/** Front-matter / class-specific commands that must not survive a class change. */
const DROP_COMMANDS = new RegExp(
  "^\\s*\\\\(" +
    [
      "documentclass",
      "bibliographystyle",
      "bibliography",
      "addbibresource",
      "title",
      "author",
      "date",
      "affiliation",
      "address",
      "institute",
      "email",
      "ead",
      "keywords",
      "journal",
      "shorttitle",
      "authorrunning",
      "titlerunning",
      "acmConference",
      "acmBooktitle",
      "acmYear",
      "acmDOI",
      "acmISBN",
      "acmPrice",
      "acmSubmissionID",
      "acmJournal",
      "acmVolume",
      "acmNumber",
      "acmArticle",
      "acmMonth",
      "copyrightyear",
      "setcopyright",
      "settopmatter",
      "citestyle",
      "setcitestyle",
      "IEEEoverridecommandlockouts",
      "IEEEpubid",
      "received",
    ].join("|") +
    ")\\b",
);

function packagesOf(line: string): string[] {
  const m = PKG_LINE.exec(line);
  if (!m) return [];
  return m[2]
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

interface MigratedPreamble {
  lines: string[];
  packages: Set<string>;
}

/**
 * Filter preamble lines carried over from another class: drop packages the target class
 * conflicts with, theorem definitions the class predefines, and class-specific commands.
 */
export function migratePreamble(preamble: string[] | undefined, rb: Rulebook): MigratedPreamble {
  const conflicting = new Set(rb.latex.conflictingPackages);
  const predefined = new Set(rb.latex.predefinedEnvironments);
  const lines: string[] = [];
  const packages = new Set<string>();
  const flat = (preamble ?? []).flatMap((entry) => entry.split(/\r?\n/));
  for (const line of flat) {
    const pkgMatch = PKG_LINE.exec(line);
    if (pkgMatch) {
      const keep = packagesOf(line).filter((p) => !conflicting.has(p) && !VENUE_STYLE_PKG.test(p));
      if (keep.length === 0) continue;
      keep.forEach((p) => packages.add(p));
      lines.push(`\\usepackage${pkgMatch[1] ?? ""}{${keep.join(",")}}${pkgMatch[3] ?? ""}`);
      continue;
    }
    const thm = NEWTHEOREM.exec(line);
    if (thm && predefined.has(thm[1].trim())) continue;
    if (DROP_COMMANDS.test(line)) continue;
    lines.push(line);
  }
  // Trim leading/trailing blank lines.
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return { lines, packages };
}

interface Ctx {
  rb: Rulebook;
  data: TemplateData;
  blind: boolean;
  authors: Author[];
  preamble: MigratedPreamble;
}

const ANONYMOUS: Author = { name: "Anonymous Author(s)" };

function makeCtx(rb: Rulebook, data: TemplateData): Ctx {
  return {
    rb,
    data,
    blind: data.blind,
    authors: data.blind ? [ANONYMOUS] : data.authors.filter((a) => a.name.trim().length > 0),
    preamble: migratePreamble(data.preamble, rb),
  };
}

/** `\usepackage[opts]{names}` for the names the user preamble does not already load. */
function pkgLine(ctx: Ctx, names: string | string[], opts?: string): string {
  const list = (Array.isArray(names) ? names : [names]).filter((n) => !ctx.preamble.packages.has(n));
  if (list.length === 0) return "";
  return `\\usepackage${opts ? `[${opts}]` : ""}{${list.join(",")}}`;
}

/** Emit user preamble, inserting hyperref before cleveref (which must load after it). */
function preambleWithHyperref(ctx: Ctx, hyperref: string): string {
  const lines = [...ctx.preamble.lines];
  if (hyperref) {
    const idx = lines.findIndex((l) => packagesOf(l).some((p) => p === "cleveref" || p === "autonum"));
    if (idx >= 0) lines.splice(idx, 0, hyperref);
    else lines.push(hyperref);
  }
  return lines.join("\n");
}

function classLine(ctx: Ctx, extra: string[] = []): string {
  const opts = [...ctx.rb.latex.classOptions, ...(ctx.blind ? ctx.rb.latex.blindClassOptions : []), ...extra];
  const unique = [...new Set(opts)];
  return `\\documentclass${unique.length ? `[${unique.join(",")}]` : ""}{${ctx.rb.latex.documentclass}}`;
}

function biblatexPreamble(ctx: Ctx): string {
  return [
    `\\usepackage[style=${ctx.rb.latex.bibStyle},backend=biber,natbib=true]{biblatex}`,
    `\\addbibresource{${ctx.data.bibFile}.bib}`,
  ].join("\n");
}

function bibliographyBlock(ctx: Ctx, bst: string, title?: string): string {
  if (ctx.rb.latex.citationPackage === "biblatex") {
    return title ? `\\printbibliography[title={${title}}]` : "\\printbibliography";
  }
  return `\\bibliographystyle{${bst}}\n\\bibliography{${ctx.data.bibFile}}`;
}

function acknowledgments(ctx: Ctx, heading = "Acknowledgments"): string {
  if (ctx.blind || !ctx.data.acknowledgments?.trim()) return "";
  if (ctx.rb.latex.documentclass === "acmart") {
    return `\\begin{acks}\n${ctx.data.acknowledgments.trim()}\n\\end{acks}`;
  }
  return `\\section*{${heading}}\n${ctx.data.acknowledgments.trim()}`;
}

function appendixBlock(ctx: Ctx): string {
  const appendix = ctx.data.appendix?.trim();
  return appendix ? `\\appendix\n\n${appendix}` : "";
}

function keywordList(ctx: Ctx, sep = ", "): string {
  return ctx.data.keywords.map((k) => escapeLatex(k)).filter(Boolean).join(sep);
}

/** Comment out every line (used to preserve content a format does not display). */
function commentOut(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => `% ${l}`)
    .join("\n");
}

/** Plain-text short title for running heads: strip markup, upper-case, <= 50 chars. */
export function runningHead(title: string, max = 50): string {
  const plain = title
    .replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, " ")
    .replace(/[{}$]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : plain.slice(0, max)).trim();
}

function join(...parts: (string | false | undefined | null)[]): string {
  return (
    parts
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      .join("\n\n")
      .replace(/\n{3,}/g, "\n\n") + "\n"
  );
}

function generatedHeader(rb: Rulebook): string {
  return `%% Generated by PaperForge for ${rb.name} (${rb.id}).\n%% Venue rules: page ${rb.page.size}, ${rb.page.columns}-column, ${rb.font.sizePt}pt.`;
}

// ───────────────────────────── IEEE ─────────────────────────────

function renderIeee(ctx: Ctx): string {
  const { data } = ctx;
  const authorYear = !!data.usesAuthorYearCites;
  const cites = authorYear
    ? "% \\citet/\\citep are used, so natbib is loaded in numeric mode with the natbib-compatible IEEEtranN style.\n\\usepackage[numbers,sort&compress]{natbib}"
    : pkgLine(ctx, "cite");
  const bst = authorYear ? "IEEEtranN" : ctx.rb.latex.bibStyle;
  const authorBlocks = ctx.authors.map((a) => {
    const lines = [escapeLatex(a.affiliation ?? ""), a.email ? escapeLatex(a.email) : ""].filter(Boolean);
    const blockA = !ctx.blind && lines.length ? `\n\\IEEEauthorblockA{${lines.join(" \\\\\n")}}` : "";
    return `\\IEEEauthorblockN{${escapeLatex(a.name)}}${blockA}`;
  });
  const kw = keywordList(ctx);
  return join(
    generatedHeader(ctx.rb),
    classLine(ctx),
    [cites, pkgLine(ctx, ["amsmath", "amssymb", "amsfonts"]), pkgLine(ctx, "graphicx"), pkgLine(ctx, "textcomp"), pkgLine(ctx, "xcolor")]
      .filter(Boolean)
      .join("\n"),
    preambleWithHyperref(ctx, ""),
    "\\begin{document}",
    `\\title{${data.title}}`,
    `\\author{${authorBlocks.join("\n\\and\n")}}`,
    "\\maketitle",
    `\\begin{abstract}\n${data.abstract.trim()}\n\\end{abstract}`,
    kw && `\\begin{IEEEkeywords}\n${kw}\n\\end{IEEEkeywords}`,
    data.body.trim(),
    acknowledgments(ctx, "Acknowledgment"),
    bibliographyBlock(ctx, bst),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── ACM ─────────────────────────────

function renderAcm(ctx: Ctx): string {
  const { data } = ctx;
  const authors = ctx.authors.map((a) => {
    const out = [`\\author{${escapeLatex(a.name)}}`];
    if (!ctx.blind) {
      if (a.affiliation) out.push(`\\affiliation{\\institution{${escapeLatex(a.affiliation)}}\\country{}}`);
      if (a.email) out.push(`\\email{${escapeLatex(a.email)}}`);
    }
    return out.join("\n");
  });
  const kw = keywordList(ctx);
  return join(
    generatedHeader(ctx.rb),
    classLine(ctx),
    [
      "%% Submission settings. Replace with the rights-management block ACM issues for the camera-ready version.",
      "\\setcopyright{none}",
      "\\settopmatter{printacmref=false}",
      "\\renewcommand\\footnotetextcopyrightpermission[1]{}",
    ].join("\n"),
    [pkgLine(ctx, "booktabs")].filter(Boolean).join("\n"),
    preambleWithHyperref(ctx, ""),
    "\\begin{document}",
    `\\title{${data.title}}`,
    authors.join("\n\n"),
    `\\begin{abstract}\n${data.abstract.trim()}\n\\end{abstract}`,
    kw && `\\keywords{${kw}}`,
    "\\maketitle",
    data.body.trim(),
    acknowledgments(ctx),
    bibliographyBlock(ctx, ctx.rb.latex.bibStyle),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── Springer LNCS ─────────────────────────────

function renderLncs(ctx: Ctx): string {
  const { data } = ctx;
  const institutes: string[] = [];
  const instEmails = new Map<number, string[]>();
  const authorParts = ctx.authors.map((a) => {
    if (ctx.blind) return escapeLatex(a.name);
    if (!a.affiliation && !a.email) return escapeLatex(a.name);
    const key = a.affiliation?.trim() || "";
    let idx = institutes.indexOf(key);
    if (idx < 0) {
      institutes.push(key);
      idx = institutes.length - 1;
    }
    if (a.email) instEmails.set(idx, [...(instEmails.get(idx) ?? []), a.email]);
    return `${escapeLatex(a.name)}\\inst{${idx + 1}}`;
  });
  const instituteText = institutes
    .map((inst, i) => {
      const emails = instEmails.get(i) ?? [];
      const emailText = emails.length ? `${inst ? " \\\\\n" : ""}\\email{${emails.map(escapeLatex).join(", ")}}` : "";
      return `${escapeLatex(inst)}${emailText}`;
    })
    .join(" \\and\n");
  const running =
    ctx.authors.length > 2 ? `${escapeLatex(ctx.authors[0].name)} et al.` : ctx.authors.map((a) => escapeLatex(a.name)).join(" and ");
  const kw = keywordList(ctx, " \\and ");
  const authorYearNote = data.usesAuthorYearCites
    ? "% splncs04 is numeric: \\citet/\\citep were converted to \\cite during re-targeting."
    : "";
  return join(
    generatedHeader(ctx.rb),
    classLine(ctx),
    [pkgLine(ctx, "fontenc", "T1"), pkgLine(ctx, "graphicx"), pkgLine(ctx, ["amsmath", "amssymb"]), ctx.rb.latex.citationPackage === "cite" ? pkgLine(ctx, "cite") : "", authorYearNote]
      .filter(Boolean)
      .join("\n"),
    preambleWithHyperref(ctx, pkgLine(ctx, "hyperref")),
    "\\begin{document}",
    `\\title{${data.title}}`,
    `\\author{${authorParts.join(" \\and\n")}}`,
    running && `\\authorrunning{${running}}`,
    instituteText && `\\institute{${instituteText}}`,
    "\\maketitle",
    `\\begin{abstract}\n${data.abstract.trim()}${kw ? `\n\n\\keywords{${kw}}` : ""}\n\\end{abstract}`,
    data.body.trim(),
    acknowledgments(ctx),
    bibliographyBlock(ctx, ctx.rb.latex.bibStyle),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── Elsevier ─────────────────────────────

function renderElsevier(ctx: Ctx): string {
  const { data } = ctx;
  const affiliations: string[] = [];
  const authorLines = ctx.authors.map((a) => {
    if (ctx.blind || !a.affiliation) {
      return `\\author{${escapeLatex(a.name)}}${!ctx.blind && a.email ? `\n\\ead{${escapeLatex(a.email)}}` : ""}`;
    }
    let idx = affiliations.indexOf(a.affiliation.trim());
    if (idx < 0) {
      affiliations.push(a.affiliation.trim());
      idx = affiliations.length - 1;
    }
    return `\\author[${idx + 1}]{${escapeLatex(a.name)}}${a.email ? `\n\\ead{${escapeLatex(a.email)}}` : ""}`;
  });
  const affLines = affiliations.map((aff, i) => `\\affiliation[${i + 1}]{organization={${escapeLatex(aff)}}}`);
  const kw = keywordList(ctx, " \\sep ");
  const front = [
    "\\begin{frontmatter}",
    `\\title{${data.title}}`,
    ...authorLines,
    ...affLines,
    `\\begin{abstract}\n${data.abstract.trim()}\n\\end{abstract}`,
    "%% Graphical abstract (recommended by most Elsevier journals):",
    "% \\begin{graphicalabstract}",
    "% \\includegraphics[width=\\linewidth]{graphical-abstract}",
    "% \\end{graphicalabstract}",
    "%% Highlights (required by most journals: 3-5 bullets, max 85 characters each):",
    "% \\begin{highlights}",
    "% \\item First highlight",
    "% \\end{highlights}",
    kw ? `\\begin{keyword}\n${kw}\n\\end{keyword}` : "",
    "\\end{frontmatter}",
  ]
    .filter(Boolean)
    .join("\n");
  return join(
    generatedHeader(ctx.rb),
    classLine(ctx),
    [pkgLine(ctx, ["amssymb", "amsmath"]), pkgLine(ctx, "graphicx")].filter(Boolean).join("\n"),
    preambleWithHyperref(ctx, pkgLine(ctx, "hyperref")),
    "\\journal{Journal Name}",
    "\\begin{document}",
    front,
    data.body.trim(),
    acknowledgments(ctx),
    bibliographyBlock(ctx, ctx.rb.latex.bibStyle),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── APA 7 ─────────────────────────────

function geometryLine(rb: Rulebook, extra = ""): string {
  const paper = rb.page.size === "a4" ? "a4paper" : "letterpaper";
  const m = rb.page.marginsIn;
  const margins = m ? `,top=${m.top}in,bottom=${m.bottom}in,left=${m.left}in,right=${m.right}in` : "";
  return `\\usepackage[${paper}${margins}${extra}]{geometry}`;
}

function spacingCommand(rb: Rulebook): string {
  const s = rb.font.lineSpacing;
  if (!s || s <= 1.05) return "";
  if (s >= 1.9) return "\\doublespacing";
  if (s >= 1.4) return "\\onehalfspacing";
  return `\\setstretch{${s}}`;
}

function renderApa(ctx: Ctx): string {
  const { rb, data } = ctx;
  const head = escapeLatex(runningHead(data.title));
  const authorLines = ctx.authors
    .map((a) => [escapeLatex(a.name), !ctx.blind && a.affiliation ? escapeLatex(a.affiliation) : ""].filter(Boolean).join("\\\\\n"))
    .join("\\\\[1em]\n");
  const kw = keywordList(ctx);
  return join(
    generatedHeader(rb),
    classLine(ctx),
    [
      geometryLine(rb),
      pkgLine(ctx, "fontenc", "T1"),
      "\\usepackage{mathptmx}",
      pkgLine(ctx, "babel", "american"),
      pkgLine(ctx, "csquotes"),
      biblatexPreamble(ctx),
      "\\usepackage{setspace}",
      pkgLine(ctx, "fancyhdr"),
      pkgLine(ctx, "titlesec"),
      pkgLine(ctx, "graphicx"),
      pkgLine(ctx, "amsmath"),
    ]
      .filter(Boolean)
      .join("\n"),
    preambleWithHyperref(ctx, pkgLine(ctx, "hyperref")),
    [
      spacingCommand(rb) || "\\doublespacing",
      "\\setcounter{secnumdepth}{0}",
      "\\titleformat{\\section}{\\normalfont\\bfseries\\filcenter}{}{0pt}{}",
      "\\titleformat{\\subsection}{\\normalfont\\bfseries}{}{0pt}{}",
      "\\titleformat{\\subsubsection}{\\normalfont\\bfseries\\itshape}{}{0pt}{}",
      "\\setlength{\\headheight}{15pt}",
      "\\pagestyle{fancy}",
      "\\fancyhf{}",
      "\\renewcommand{\\headrulewidth}{0pt}",
      `\\fancyhead[L]{${head}}`,
      "\\fancyhead[R]{\\thepage}",
    ].join("\n"),
    "\\begin{document}",
    [
      "% Title page",
      "\\begin{center}",
      "\\vspace*{1.5in}",
      `{\\bfseries ${data.title}\\par}`,
      "\\vspace{1em}",
      authorLines,
      "\\end{center}",
      "\\newpage",
    ].join("\n"),
    [
      "\\begin{center}\\textbf{Abstract}\\end{center}",
      `\\noindent ${data.abstract.trim()}`,
      kw ? `\\par\\textit{Keywords:} ${kw}` : "",
      "\\newpage",
    ]
      .filter(Boolean)
      .join("\n\n"),
    `\\begin{center}\\textbf{${data.title}}\\end{center}`,
    data.body.trim(),
    acknowledgments(ctx, "Author Note"),
    "\\newpage",
    bibliographyBlock(ctx, rb.latex.bibStyle),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── MLA 9 ─────────────────────────────

function renderMla(ctx: Ctx): string {
  const { rb, data } = ctx;
  const first = ctx.authors[0]?.name ?? "";
  const surname = ctx.blind ? "" : escapeLatex(first.trim().split(/\s+/).pop() ?? "");
  const nameLines = ctx.blind ? [] : ctx.authors.map((a) => escapeLatex(a.name));
  const headingBlock = [...nameLines, "Instructor Name", "Course", "\\today"].join("\\\\\n");
  const preserved = [
    data.abstract.trim() ? `% Abstract (not part of MLA format; preserved so no content is lost):\n${commentOut(data.abstract.trim())}` : "",
    data.keywords.length ? `% Keywords: ${data.keywords.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return join(
    generatedHeader(rb),
    classLine(ctx),
    [
      geometryLine(rb, ",headheight=15pt,headsep=0.25in"),
      pkgLine(ctx, "fontenc", "T1"),
      "\\usepackage{mathptmx}",
      pkgLine(ctx, "babel", "american"),
      pkgLine(ctx, "csquotes"),
      biblatexPreamble(ctx),
      "\\usepackage{setspace}",
      pkgLine(ctx, "fancyhdr"),
      pkgLine(ctx, "graphicx"),
    ]
      .filter(Boolean)
      .join("\n"),
    preambleWithHyperref(ctx, pkgLine(ctx, "hyperref")),
    [
      spacingCommand(rb) || "\\doublespacing",
      "\\setcounter{secnumdepth}{0}",
      "\\pagestyle{fancy}",
      "\\fancyhf{}",
      "\\renewcommand{\\headrulewidth}{0pt}",
      `\\fancyhead[R]{${surname ? `${surname}~` : ""}\\thepage}`,
    ].join("\n"),
    "\\begin{document}",
    `\\noindent ${headingBlock}`,
    `\\begin{center}\n${data.title}\n\\end{center}`,
    preserved,
    data.body.trim(),
    acknowledgments(ctx),
    "\\newpage",
    bibliographyBlock(ctx, rb.latex.bibStyle, "Works Cited"),
    appendixBlock(ctx),
    "\\end{document}",
  );
}

// ───────────────────────────── Generic article-based ─────────────────────────────

function fontPackages(rb: Rulebook): string {
  const family = rb.font.families[0];
  if (rb.latex.engine !== "pdflatex") {
    const map: Record<string, string> = {
      times: "TeX Gyre Termes",
      "latin modern": "Latin Modern Roman",
      "computer modern": "Latin Modern Roman",
      palatino: "TeX Gyre Pagella",
      helvetica: "TeX Gyre Heros",
      arial: "TeX Gyre Heros",
      libertine: "Linux Libertine O",
      libertinus: "Libertinus Serif",
      calibri: "Carlito",
      georgia: "Gelasio",
      charter: "XCharter",
    };
    return `\\usepackage{fontspec}\n\\setmainfont{${map[family] ?? "TeX Gyre Termes"}}`;
  }
  switch (family) {
    case "times":
      return rb.family === "ml" ? "\\usepackage{times}" : "\\usepackage{mathptmx}";
    case "latin modern":
      return "\\usepackage{lmodern}";
    case "palatino":
      return "\\usepackage{mathpazo}";
    case "charter":
      return "\\usepackage{charter}";
    case "libertine":
    case "libertinus":
      return "\\usepackage{libertine}";
    case "helvetica":
    case "arial":
    case "calibri":
      return "\\usepackage{helvet}\n\\renewcommand{\\familydefault}{\\sfdefault}";
    default:
      return "";
  }
}

const NUMERIC_STYLES = new Set(["ieee", "acm", "lncs", "nature", "elsevier-num", "natbib-numeric"]);

function citationPreamble(ctx: Ctx): { pre: string; bst: string } {
  const { rb, data } = ctx;
  switch (rb.latex.citationPackage) {
    case "biblatex":
      return {
        pre: [pkgLine(ctx, "csquotes"), biblatexPreamble(ctx)].filter(Boolean).join("\n"),
        bst: rb.latex.bibStyle,
      };
    case "natbib": {
      let opts: string;
      if (rb.citationStyle === "nature") opts = "super,sort&compress";
      else if (NUMERIC_STYLES.has(rb.citationStyle)) opts = "numbers,sort&compress";
      else if (rb.family === "ml") opts = "";
      else opts = "authoryear,round";
      return { pre: `\\usepackage${opts ? `[${opts}]` : ""}{natbib}`, bst: rb.latex.bibStyle };
    }
    case "cite":
      return data.usesAuthorYearCites
        ? { pre: "\\usepackage[numbers,sort&compress]{natbib}", bst: rb.latex.bibStyle }
        : { pre: pkgLine(ctx, "cite"), bst: rb.latex.bibStyle };
    default:
      return { pre: "", bst: rb.latex.bibStyle };
  }
}

function articleAuthors(ctx: Ctx): string {
  return ctx.authors
    .map((a) => {
      const lines = [escapeLatex(a.name)];
      if (!ctx.blind && a.affiliation) lines.push(escapeLatex(a.affiliation));
      if (!ctx.blind && a.email) lines.push(`\\texttt{${escapeLatex(a.email)}}`);
      return lines.join(" \\\\\n");
    })
    .join("\n\\and\n");
}

function renderArticle(ctx: Ctx): string {
  const { rb, data } = ctx;
  const extraClassOpts: string[] = [];
  if (rb.page.columns === 2 && !rb.latex.classOptions.includes("twocolumn")) extraClassOpts.push("twocolumn");
  if (rb.family === "thesis") extraClassOpts.push("titlepage");
  const geometry =
    rb.family === "ml"
      ? "% NeurIPS layout emulation (5.5in x 9in text block). Replace with the official neurips_20XX.sty for submission.\n\\usepackage[letterpaper,textwidth=5.5in,textheight=9in,top=1in,headheight=12pt,headsep=25pt,footskip=30pt]{geometry}"
      : geometryLine(rb);
  const { pre: citePre, bst } = citationPreamble(ctx);
  const spacing = spacingCommand(rb);
  const hyperOpts = rb.family === "arxiv" ? "colorlinks=true,linkcolor=blue!60!black,citecolor=blue!60!black,urlcolor=blue!60!black" : undefined;
  const hyperref = pkgLine(ctx, "hyperref", hyperOpts);
  const kw = keywordList(ctx);
  const keywordsLine =
    rb.family === "ml"
      ? kw
        ? `% Keywords (not displayed in this format): ${kw}`
        : ""
      : kw
        ? `\\noindent\\textbf{Keywords:} ${kw}`
        : "";
  const checklistNote =
    rb.extras.checklistRequired === true
      ? "% The venue requires its paper checklist after the references/appendix, e.g. \\section*{NeurIPS Paper Checklist}."
      : "";
  return join(
    generatedHeader(rb),
    classLine(ctx, extraClassOpts),
    [
      geometry,
      rb.latex.engine === "pdflatex" ? pkgLine(ctx, "fontenc", "T1") : "",
      fontPackages(rb),
      rb.latex.engine === "pdflatex" ? pkgLine(ctx, "microtype") : "",
      citePre,
      pkgLine(ctx, ["amsmath", "amssymb"]),
      pkgLine(ctx, "graphicx"),
      pkgLine(ctx, "booktabs"),
      pkgLine(ctx, "xcolor"),
      spacing ? pkgLine(ctx, "setspace") || "% setspace loaded in user preamble" : "",
    ]
      .filter(Boolean)
      .join("\n"),
    preambleWithHyperref(ctx, hyperref),
    spacing,
    `\\title{${data.title}}`,
    `\\author{${articleAuthors(ctx)}}`,
    "\\date{}",
    "\\begin{document}",
    "\\maketitle",
    `\\begin{abstract}\n${data.abstract.trim()}\n\\end{abstract}`,
    keywordsLine,
    rb.family === "thesis" ? "\\tableofcontents\n\\newpage" : "",
    data.body.trim(),
    acknowledgments(ctx),
    bibliographyBlock(ctx, bst),
    appendixBlock(ctx),
    checklistNote,
    "\\end{document}",
  );
}

// ───────────────────────────── entry point ─────────────────────────────

export function renderLatex(rulebook: Rulebook, data: TemplateData): RenderedProject {
  const ctx = makeCtx(rulebook, data);
  let tex: string;
  switch (rulebook.latex.documentclass) {
    case "IEEEtran":
      tex = renderIeee(ctx);
      break;
    case "acmart":
      tex = renderAcm(ctx);
      break;
    case "llncs":
      tex = renderLncs(ctx);
      break;
    case "elsarticle":
      tex = renderElsevier(ctx);
      break;
    default:
      if (rulebook.family === "apa") tex = renderApa(ctx);
      else if (rulebook.family === "mla") tex = renderMla(ctx);
      else tex = renderArticle(ctx);
  }
  return { main: "main.tex", files: { "main.tex": tex } };
}
