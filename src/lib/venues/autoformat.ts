/**
 * 1-click "Auto-Format to Venue": re-targets an existing manuscript to a venue template without
 * touching its scientific content. Deterministic (no AI) — the result is shown as a reviewable diff.
 */
import { findCommands, findEnvironments, latexInlineToText, splitCsv, splitDocument, stripComments } from "@/lib/tex/latex";
import { findTypstCalls, stripTypstComments } from "@/lib/typst/parse";
import { renderLatex } from "./latex-templates";
import { renderTypst, typstTemplateFor } from "./typst-templates";
import type { Author, Rulebook, TemplateData } from "./types";

export interface AutoFormatResult {
  /** New content for the project's main file (path unchanged). */
  main: string;
  /** Additional files to create/overwrite (e.g. Typst template.typ). */
  extraFiles: Record<string, string>;
  warnings: string[];
  extracted: Pick<TemplateData, "title" | "authors" | "keywords" | "bibFile"> & { abstractWords: number; bodyChars: number };
}

// ───────────────────────────── LaTeX extraction ─────────────────────────────

const FRONT_MATTER_ENVS = ["abstract", "IEEEkeywords", "keywords", "keyword", "CCSXML", "frontmatter", "highlights", "graphicalabstract", "teaserfigure"];
const SECTION_RE = /\\(part|chapter|section|subsection)\*?\s*[{[]/;

function firstMatchIndex(src: string, re: RegExp, from = 0): number {
  const r = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  r.lastIndex = from;
  const m = r.exec(src);
  return m ? m.index : -1;
}

function plain(s: string): string {
  return latexInlineToText(s).replace(/\s+/g, " ").trim();
}

/** Parses author blocks from the common class conventions (article/llncs/IEEE/acmart/elsarticle). */
export function extractLatexAuthors(front: string): Author[] {
  const authors: Author[] = [];
  // IEEEtran: \IEEEauthorblockN{Name}\IEEEauthorblockA{Affil \\ email}
  const ieeeN = findCommands(front, "IEEEauthorblockN", 1);
  if (ieeeN.length) {
    const ieeeA = findCommands(front, "IEEEauthorblockA", 1);
    ieeeN.forEach((n, i) => {
      const affilRaw = ieeeA.find((a) => a.index > n.index && (i + 1 >= ieeeN.length || a.index < ieeeN[i + 1].index));
      const affilLines = affilRaw ? affilRaw.args[0].split(/\\\\/).map(plain).filter(Boolean) : [];
      const email = affilLines.find((l) => /@/.test(l))?.replace(/^e-?mail:\s*/i, "");
      authors.push({ name: plain(n.args[0]), affiliation: affilLines.filter((l) => !/@/.test(l)).join(", ") || undefined, email });
    });
    return authors.filter((a) => a.name);
  }
  const cmds = findCommands(front, "author", 1);
  // acmart / elsarticle: one \author per person followed by \affiliation{..}/\email{..}/\ead{..}
  if (cmds.length > 1 || /\\(affiliation|institution|ead)\b/.test(front)) {
    cmds.forEach((c, i) => {
      const nextStart = i + 1 < cmds.length ? cmds[i + 1].index : front.length;
      const segment = front.slice(c.end, nextStart);
      const inst = findCommands(segment, "institution", 1)[0]?.args[0];
      const aff = inst ?? findCommands(segment, /affiliation|address/, 1)[0]?.args[0];
      const email = findCommands(segment, /email|ead/, 1)[0]?.args[0];
      for (const name of c.args[0].split(/\\and\b/)) {
        const n = plain(name.replace(/\\(thanks|footnote|orcid|inst)\s*\{[^}]*\}/g, ""));
        if (n) authors.push({ name: n, affiliation: aff ? plain(aff.replace(/\\\\/g, ", ")) : undefined, email: email ? plain(email) : undefined });
      }
    });
    return authors;
  }
  // article / llncs: \author{A \\ Affil \\ email \and B ...}; llncs uses \institute{..} separately.
  if (cmds.length === 1) {
    const institutes = findCommands(front, "institute", 1)[0]?.args[0]?.split(/\\and\b/).map((s) => plain(s.replace(/\\email\{([^}]*)\}/g, "")));
    for (const block of cmds[0].args[0].split(/\\and\b/)) {
      const cleaned = block.replace(/\\(thanks|footnote|orcidID)\s*\{[^}]*\}/g, "");
      const instIdx = /\\inst\{(\d+)\}/.exec(block)?.[1];
      const lines = cleaned.split(/\\\\/).map(plain).filter(Boolean);
      if (!lines.length) continue;
      const email = lines.find((l) => /@/.test(l)) ?? (/\\email\{([^}]*)\}/.exec(block)?.[1]);
      const affil = lines.slice(1).filter((l) => !/@/.test(l)).join(", ") || (instIdx && institutes ? institutes[Number(instIdx) - 1] : institutes?.[0]);
      authors.push({ name: lines[0].replace(/\s*\d+$/, ""), affiliation: affil || undefined, email: email?.replace(/^e-?mail:\s*/i, "") });
    }
  }
  return authors;
}

function extractKeywords(front: string): string[] {
  for (const env of ["IEEEkeywords", "keywords", "keyword"]) {
    const m = findEnvironments(front, env)[0];
    if (m) return m.content.split(/\\sep|,|;/).map(plain).filter(Boolean);
  }
  const cmd = findCommands(front, "keywords", 1)[0];
  if (cmd) return cmd.args[0].split(/\\and|,|;|\\sep/).map(plain).filter(Boolean);
  return [];
}

/** Converts citation commands to what the target venue's citation package understands. */
export function convertCitations(body: string, rb: Rulebook): { text: string; converted: number } {
  let converted = 0;
  const pkg = rb.latex.citationPackage;
  const rep = (re: RegExp, to: string) => {
    body = body.replace(re, (_m, star: string | undefined, rest: string) => {
      converted++;
      return `\\${to}${star ?? ""}${rest}`;
    });
  };
  const biblatexTextual = /\\(?:textcite|Textcite)(\*?)(\s*[[{])/g;
  const biblatexParen = /\\(?:parencite|Parencite|autocite|Autocite|footcite|supercite)(\*?)(\s*[[{])/g;
  if (pkg === "natbib" || pkg === "biblatex") {
    if (pkg === "natbib") {
      rep(biblatexTextual, "citet");
      rep(biblatexParen, "citep");
    }
    return { text: body, converted };
  }
  // `cite` package or no package: only \cite is safe.
  rep(biblatexTextual, "cite");
  rep(biblatexParen, "cite");
  rep(/\\(?:citet|citep|citealt|citealp|Citet|Citep)(\*?)(\s*[[{])/g, "cite");
  return { text: body, converted };
}

const FRONT_MATTER_COMMANDS =
  /title|author|date|affiliation|institution|email|thanks|address|institute|keywords|acmConference|acmYear|acmDOI|acmISBN|acmPrice|setcopyright|copyrightyear|acmBooktitle|bibliographystyle|addbibresource|ead|journal|documentclass/;

/** Removes front-matter commands (and all their brace arguments, even across lines) from a preamble. */
function stripFrontMatterCommands(preamble: string): string {
  const spans = findCommands(preamble, FRONT_MATTER_COMMANDS, 1).sort((a, b) => b.index - a.index);
  let out = preamble;
  for (const c of spans) {
    // Swallow trailing arguments of multi-argument commands (e.g. \acmConference[..]{..}{..}{..}).
    let end = c.end;
    while (true) {
      const m = /^\s*\{/.exec(out.slice(end));
      if (!m) break;
      let depth = 0;
      let i = end + m[0].length - 1;
      for (; i < out.length; i++) {
        if (out[i] === "\\") {
          i++;
          continue;
        }
        if (out[i] === "{") depth++;
        else if (out[i] === "}" && --depth === 0) break;
      }
      if (depth !== 0) break;
      end = i + 1;
    }
    out = out.slice(0, c.index) + out.slice(end);
  }
  return out;
}

export function extractLatexTemplateData(source: string, blind: boolean): { data: TemplateData; warnings: string[] } {
  const warnings: string[] = [];
  const parts = splitDocument(source);
  if (!parts.hasDocumentEnv) throw new Error("The main file has no \\begin{document}; open the file that contains it and try again.");
  const clean = stripComments(source);
  const bodyStart = parts.bodyOffset;
  const endDoc = clean.lastIndexOf("\\end{document}");
  const docEnd = endDoc > bodyStart ? endDoc : source.length;
  const cleanDoc = clean.slice(bodyStart, docEnd);

  // Front matter: preamble (title/author often live there) + document part up to the first section.
  let firstSection = firstMatchIndex(cleanDoc, SECTION_RE);
  const maketitle = cleanDoc.indexOf("\\maketitle");
  if (firstSection < 0) firstSection = maketitle >= 0 ? maketitle + "\\maketitle".length : 0;
  const frontClean = clean.slice(0, bodyStart) + cleanDoc.slice(0, firstSection);

  const titleCmd = findCommands(frontClean, "title", 1)[0];
  const title = titleCmd?.args[0]?.replace(/\\thanks\s*\{[^}]*\}/g, "").replace(/\\\\/g, " ").trim() || "Untitled Paper";
  const authors = extractLatexAuthors(frontClean);
  const abstractEnv = findEnvironments(frontClean, "abstract")[0] ?? findEnvironments(cleanDoc, "abstract")[0];
  const abstract = abstractEnv ? abstractEnv.content.trim() : (findCommands(frontClean, "abstract", 1)[0]?.args[0] ?? "").trim();
  if (abstractEnv && abstractEnv.start >= firstSection + clean.slice(0, bodyStart).length) {
    // abstract after first section: unusual; keep as-is in the body too.
    warnings.push("The abstract appears after the first section; please check its position.");
  }
  if (!abstract) warnings.push("No abstract found — the template's abstract is left empty.");
  const keywords = extractKeywords(frontClean);

  // Bibliography / appendix boundaries (in document coordinates).
  const bibRe = /\\(bibliographystyle|bibliography|printbibliography|begin\{thebibliography\})/;
  const bibIdx = firstMatchIndex(cleanDoc, bibRe, firstSection);
  const appendixIdx = firstMatchIndex(cleanDoc, /\\appendix(?![A-Za-z])/, firstSection);
  const bodyEnd = Math.min(...[bibIdx, appendixIdx, cleanDoc.length].filter((i) => i >= 0));
  const docOriginal = source.slice(bodyStart, docEnd);
  let body = docOriginal.slice(firstSection, bodyEnd);
  let appendix: string | undefined;
  if (appendixIdx >= 0) {
    const appEnd = bibIdx > appendixIdx ? bibIdx : cleanDoc.length;
    appendix = docOriginal.slice(appendixIdx + "\\appendix".length, appEnd);
    // Material after the bibliography that is not appendix (e.g. checklists) is appended to the appendix.
    if (bibIdx >= 0 && bibIdx < appendixIdx) appendix = docOriginal.slice(appendixIdx + "\\appendix".length);
    appendix = appendix.replace(/\\(bibliographystyle|bibliography)\s*\{[^}]*\}/g, "").replace(/\\printbibliography(\[[^\]]*\])?/g, "");
  }
  if (findEnvironments(cleanDoc, "thebibliography").length) {
    warnings.push("This paper uses an inline thebibliography list. Move the references into a .bib file (Literature → Import) for the venue's citation style to apply.");
    const env = findEnvironments(docOriginal, "thebibliography")[0];
    if (env) body += `\n${env.content.length ? docOriginal.slice(env.start, env.end) : ""}`;
  }

  // Acknowledgments: acmart `acks` env or a starred section.
  let acknowledgments: string | undefined;
  const acks = findEnvironments(body, "acks")[0];
  if (acks) {
    acknowledgments = acks.content.trim();
    body = body.slice(0, acks.start) + body.slice(acks.end);
  } else {
    const m = /\\section\*\s*\{\s*Acknowledge?ments?\s*\}/i.exec(body);
    if (m) {
      const rest = body.slice(m.index + m[0].length);
      const next = firstMatchIndex(rest, /\\section\*?\s*[{[]/);
      acknowledgments = (next >= 0 ? rest.slice(0, next) : rest).trim();
      body = body.slice(0, m.index) + (next >= 0 ? rest.slice(next) : "");
    }
  }

  // Front-matter environments occasionally placed after the first section are removed from the body.
  for (const env of FRONT_MATTER_ENVS) {
    for (const m of findEnvironments(body, env).reverse()) body = body.slice(0, m.start) + body.slice(m.end);
  }
  body = body.replace(/\\(maketitle|IEEEpeerreviewmaketitle)\b/g, "");

  // Bibliography file.
  const bibCmd = findCommands(clean, "bibliography", 1)[0];
  const addRes = findCommands(clean, "addbibresource", 1)[0];
  const bibFile = (bibCmd ? splitCsv(bibCmd.args[0])[0] : addRes?.args[0] ?? "references").replace(/\.bib$/, "").trim() || "references";

  // Preamble lines to migrate (packages, macros, theorem defs). Front-matter commands are removed as
  // whole commands (their arguments can span several lines), then the remaining lines are kept.
  const preambleLines = stripFrontMatterCommands(stripComments(parts.preamble))
    .split("\n")
    .filter((l) => !/^\s*\\documentclass/.test(l))
    .filter((l) => l.trim() !== "");

  const usesAuthorYearCites = /\\(citet|citep|textcite|parencite|citeauthor)\*?\s*[[{]/.test(stripComments(body));
  const hasWideFloats = /\\begin\{(figure|table)\*\}/.test(body);
  if (hasWideFloats) warnings.push("The paper uses two-column-wide floats (figure*/table*). They render as normal floats in one-column venues.");
  if (/\\begin\{(tabular|tabularx)\}/.test(body)) warnings.push("Check wide tables after switching layouts — consider \\resizebox{\\columnwidth}{!}{...} or table* in two-column venues.");

  return {
    data: {
      title: title.trim(),
      authors,
      abstract,
      keywords,
      body: body.trim(),
      appendix: appendix?.trim() || undefined,
      acknowledgments,
      preamble: preambleLines,
      bibFile,
      blind,
      usesAuthorYearCites,
    },
    warnings,
  };
}

export function autoFormatLatex(source: string, rb: Rulebook, blind: boolean): AutoFormatResult {
  const { data, warnings } = extractLatexTemplateData(source, blind);
  const converted = convertCitations(data.body, rb);
  data.body = converted.text;
  if (data.appendix) data.appendix = convertCitations(data.appendix, rb).text;
  // Re-evaluate after conversion: numeric venues no longer need natbib once \citet/\citep are gone.
  data.usesAuthorYearCites = /\\(citet|citep|textcite|parencite|citeauthor)\*?\s*[[{]/.test(stripComments(`${data.body}\n${data.appendix ?? ""}`));
  if (converted.converted) warnings.push(`Converted ${converted.converted} citation command(s) to the ${rb.latex.citationPackage === "cite" ? "\\cite" : rb.latex.citationPackage} form required by ${rb.shortName}.`);
  if (!data.authors.length && !blind) warnings.push("No authors were detected — add them in the new front matter.");
  if (blind && data.acknowledgments) warnings.push("Acknowledgments were removed for double-blind review; they are kept in the snapshot taken before formatting.");
  const rendered = renderLatex(rb, data);
  if (rb.extras.highlightsRequired) warnings.push("This venue requires Highlights — fill in the commented highlights block.");
  if (rb.extras.checklistRequired) warnings.push("This venue requires a checklist — add it after the references.");
  return {
    main: rendered.files[rendered.main],
    extraFiles: Object.fromEntries(Object.entries(rendered.files).filter(([k]) => k !== rendered.main)),
    warnings,
    extracted: {
      title: data.title,
      authors: data.authors,
      keywords: data.keywords,
      bibFile: data.bibFile,
      abstractWords: data.abstract.split(/\s+/).filter(Boolean).length,
      bodyChars: data.body.length,
    },
  };
}

// ───────────────────────────── Typst ─────────────────────────────

/** For Typst projects: swap the template, update the bibliography style, neutralise conflicting set rules. */
export function autoFormatTypst(main: string, rb: Rulebook, blind: boolean, fallbackTitle: string): AutoFormatResult {
  const warnings: string[] = [];
  const clean = stripTypstComments(main);
  let out = main;
  const usesTemplate = /#import\s+"template\.typ"\s*:\s*paper/.test(clean) && /#show:\s*paper\.with\(/.test(clean);
  if (usesTemplate) {
    // Update blind flag inside paper.with(...)
    out = out.replace(/(#show:\s*paper\.with\([\s\S]*?blind:\s*)(true|false)/, `$1${blind ? "true" : "false"}`);
  } else {
    // Comment out page/text/par set rules that would override the venue template.
    const lines = out.split("\n").map((l) =>
      /^\s*#set\s+(page|text|par|columns)\s*\(/.test(l) ? `// [PaperForge] replaced by ${rb.shortName} template: ${l.trim()}` : l,
    );
    out = lines.join("\n");
    const header = `#import "template.typ": paper\n#show: paper.with(\n  title: [${fallbackTitle.replace(/[\]\\]/g, "\\$&")}],\n  authors: (),\n  abstract: none,\n  keywords: (),\n  blind: ${blind ? "true" : "false"},\n)\n`;
    out = header + out;
    warnings.push("This Typst file did not use a PaperForge template; a venue template was added at the top and conflicting #set rules were commented out. Move your title, authors and abstract into paper.with(...).");
  }
  const bibCalls = findTypstCalls(stripTypstComments(out), "bibliography");
  if (bibCalls.length) {
    out = out.replace(/(#bibliography\([^)]*?)(,\s*style:\s*"[^"]*")?\)/, `$1, style: "${rb.typst.bibStyle}")`);
  } else {
    warnings.push("No #bibliography(...) call found — add one so references render in the venue style.");
  }
  return {
    main: out,
    extraFiles: { "template.typ": typstTemplateFor(rb) },
    warnings,
    extracted: { title: fallbackTitle, authors: [], keywords: [], bibFile: "references.bib", abstractWords: 0, bodyChars: out.length },
  };
}

export { renderTypst };
