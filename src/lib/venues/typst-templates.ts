/**
 * Typst venue templates. Every venue's template.typ exposes the same function:
 *
 *   #let paper(title: [], authors: (), abstract: none, keywords: (), blind: false,
 *              running-head: none, body) = { ... }
 *
 * so re-targeting a Typst project only swaps template.typ and the bibliography style.
 */
import type { Author, Rulebook, RenderedProject, TemplateData } from "./types";

type Layout = "ieee" | "acm" | "ml" | "lncs" | "elsevier" | "nature" | "apa" | "mla" | "thesis" | "arxiv";

function layoutOf(rb: Rulebook): Layout {
  switch (rb.family) {
    case "ieee":
    case "acm":
    case "ml":
    case "elsevier":
    case "nature":
    case "apa":
    case "mla":
    case "thesis":
    case "arxiv":
      return rb.family;
    case "springer":
      return "lncs";
    default: {
      // custom rulebooks: infer from the LaTeX class, else a clean article layout
      const cls = rb.latex.documentclass;
      if (cls === "IEEEtran") return "ieee";
      if (cls === "acmart") return "acm";
      if (cls === "llncs") return "lncs";
      if (cls === "elsarticle") return "elsevier";
      return "arxiv";
    }
  }
}

const FONT_STACKS: Record<string, string[]> = {
  times: ["Times New Roman", "TeX Gyre Termes", "Nimbus Roman", "Liberation Serif"],
  libertine: ["Linux Libertine O", "Libertinus Serif"],
  libertinus: ["Libertinus Serif", "Linux Libertine O"],
  "computer modern": ["New Computer Modern", "CMU Serif", "Latin Modern Roman"],
  "latin modern": ["Latin Modern Roman", "New Computer Modern"],
  calibri: ["Calibri", "Carlito", "Liberation Sans", "DejaVu Sans"],
  arial: ["Arial", "Liberation Sans", "TeX Gyre Heros", "DejaVu Sans"],
  helvetica: ["Helvetica", "TeX Gyre Heros", "Liberation Sans", "DejaVu Sans"],
  georgia: ["Georgia", "Gelasio"],
  palatino: ["Palatino Linotype", "TeX Gyre Pagella", "Palatino"],
  charter: ["XCharter", "Charter", "Bitstream Charter"],
};
/** Fonts bundled with every Typst build, so something always renders. */
const BUNDLED_FALLBACK = ["Libertinus Serif", "New Computer Modern"];

/** Escape a value for a Typst string literal ("..."). */
export function escapeTypstString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

/**
 * Escape plain text for Typst markup (content blocks). Escapes every character with markup
 * meaning, plus list/heading markers at the start of a line.
 */
export function escapeTypstMarkup(text: string): string {
  return text
    .replace(/[\\#[\]$*_`<>@~/]/g, (c) => `\\${c}`)
    .replace(/^(\s*)([=+-])/gm, "$1\\$2");
}

function str(s: string): string {
  return `"${escapeTypstString(s)}"`;
}

function fontList(rb: Rulebook): string {
  const fonts: string[] = [];
  for (const fam of rb.font.families) for (const f of FONT_STACKS[fam] ?? []) if (!fonts.includes(f)) fonts.push(f);
  for (const f of BUNDLED_FALLBACK) if (!fonts.includes(f)) fonts.push(f);
  return `(${fonts.map(str).join(", ")})`;
}

function marginSpec(rb: Rulebook, layout: Layout): string {
  const m = rb.page.marginsIn;
  if (m) return `(top: ${m.top}in, bottom: ${m.bottom}in, left: ${m.left}in, right: ${m.right}in)`;
  switch (layout) {
    case "lncs":
      return "(x: 4.4cm, y: 5.2cm)"; // 12.2 x 19.3 cm text block on A4
    case "acm":
      return "(x: 0.75in, top: 0.9in, bottom: 1in)";
    case "ieee":
      return "(top: 0.75in, bottom: 1in, x: 0.625in)";
    default:
      return "(x: 1in, y: 1in)";
  }
}

function parSettings(rb: Rulebook, layout: Layout): string {
  const ls = rb.font.lineSpacing ?? 1;
  const leading = ls >= 1.9 ? "1.6em" : ls >= 1.4 ? "1.1em" : layout === "ieee" || layout === "acm" ? "0.5em" : "0.6em";
  const spacing = ls >= 1.9 ? "1.6em" : ls >= 1.4 ? "1.1em" : "0.65em";
  const justify = layout === "apa" || layout === "mla" ? "false" : "true";
  const indent = layout === "acm" || layout === "nature" ? "0em" : "1em";
  return `set par(justify: ${justify}, leading: ${leading}, spacing: ${spacing}, first-line-indent: ${indent})`;
}

function headingRules(layout: Layout): string {
  switch (layout) {
    case "ieee":
      return [
        `set heading(numbering: "I.A.1.")`,
        `show heading.where(level: 1): it => block(above: 1em, below: 0.6em, width: 100%, align(center, text(size: 1em, weight: "regular", smallcaps(it))))`,
        `show heading.where(level: 2): it => block(above: 0.8em, below: 0.5em, text(size: 1em, weight: "regular", emph(it)))`,
      ].join("\n  ");
    case "acm":
      return [
        `set heading(numbering: "1.1")`,
        `show heading.where(level: 1): it => block(above: 1.1em, below: 0.6em, text(size: 1.05em, weight: "bold", upper(it)))`,
        `show heading.where(level: 2): it => block(above: 0.9em, below: 0.5em, text(size: 1em, weight: "bold", it))`,
      ].join("\n  ");
    case "apa":
      return [
        `set heading(numbering: none)`,
        `show heading.where(level: 1): it => block(above: 1.2em, below: 0.8em, width: 100%, align(center, text(size: 1em, weight: "bold", it.body)))`,
        `show heading.where(level: 2): it => block(above: 1em, below: 0.6em, text(size: 1em, weight: "bold", it.body))`,
        `show heading.where(level: 3): it => block(above: 1em, below: 0.6em, text(size: 1em, weight: "bold", style: "italic", it.body))`,
      ].join("\n  ");
    case "mla":
      return [
        `set heading(numbering: none)`,
        `show heading: it => block(above: 1.2em, below: 0.8em, text(size: 1em, weight: "bold", it.body))`,
      ].join("\n  ");
    case "nature":
      return [
        `set heading(numbering: none)`,
        `show heading.where(level: 1): set text(size: 1.1em)`,
        `show heading: set block(above: 1.2em, below: 0.6em)`,
      ].join("\n  ");
    default:
      return [
        `set heading(numbering: "1.1")`,
        `show heading.where(level: 1): set text(size: 1.2em)`,
        `show heading.where(level: 2): set text(size: 1.05em)`,
        `show heading: set block(above: 1.3em, below: 0.7em)`,
      ].join("\n  ");
  }
}

function pageHeader(layout: Layout): string {
  if (layout === "apa") {
    return `,\n    header: context { grid(columns: (1fr, auto), upper(if running-head != none { running-head } else { title }), counter(page).display()) }`;
  }
  if (layout === "mla") {
    return `,\n    header: context { align(right, { if not blind and authors.len() > 0 { authors.at(0).at("name", default: "").split(" ").last() + " " }; counter(page).display() }) }`;
  }
  return "";
}

const AUTHOR_HELPERS = `let shown = if blind { ((name: "Anonymous Author(s)"),) } else { authors }
  let author-cell(a) = {
    text(weight: "bold", a.at("name", default: ""))
    if not blind and a.at("affiliation", default: none) != none { linebreak(); emph(a.at("affiliation")) }
    if not blind and a.at("email", default: none) != none { linebreak(); text(size: 0.85em, a.at("email")) }
  }
  let author-grid = if shown.len() == 0 { none } else {
    grid(columns: (1fr,) * calc.min(shown.len(), 3), row-gutter: 1em, column-gutter: 1em, align: center, ..shown.map(author-cell))
  }`;

function frontMatter(layout: Layout): string {
  switch (layout) {
    case "ieee":
      return `place(top + center, scope: "parent", float: true, clearance: 1.6em, {
    align(center, text(size: 2.2em, title))
    v(1em)
    author-grid
  })
  if abstract != none {
    set text(size: 0.9em, weight: "bold")
    set par(first-line-indent: 0em)
    [_Abstract_---#abstract]
    parbreak()
  }
  if keywords.len() > 0 {
    set text(size: 0.9em, weight: "bold")
    set par(first-line-indent: 0em)
    [_Index Terms_---#keywords.join(", ")]
    parbreak()
  }`;
    case "acm":
      return `place(top, scope: "parent", float: true, clearance: 1.6em, {
    align(center, text(size: 1.8em, weight: "bold", title))
    v(1em)
    author-grid
    if abstract != none {
      v(1em)
      text(weight: "bold", [ABSTRACT])
      parbreak()
      abstract
    }
    if keywords.len() > 0 {
      parbreak()
      [*Keywords:* #keywords.join(", ")]
    }
  })`;
    case "ml":
      return `{
    line(length: 100%, stroke: 3pt)
    v(0.4em)
    align(center, text(size: 1.7em, weight: "bold", title))
    v(0.2em)
    line(length: 100%, stroke: 1pt)
    v(1em)
    author-grid
    v(1.5em)
  }
  if abstract != none {
    align(center, text(size: 1.2em, weight: "bold", [Abstract]))
    pad(x: 0.5in, { set par(first-line-indent: 0em); abstract })
    v(1em)
  }`;
    case "lncs":
      return `align(center, {
    text(size: 1.4em, weight: "bold", title)
    v(1.2em)
    shown.map(a => a.at("name", default: "")).join(", ", last: " and ")
    if not blind {
      let affs = authors.map(a => a.at("affiliation", default: none)).filter(x => x != none).dedup()
      if affs.len() > 0 { v(0.6em); text(size: 0.9em, affs.join(linebreak())) }
      let emails = authors.map(a => a.at("email", default: none)).filter(x => x != none)
      if emails.len() > 0 { linebreak(); text(size: 0.85em, emails.join(", ")) }
    }
  })
  v(1.5em)
  if abstract != none or keywords.len() > 0 {
    pad(x: 0.4in, {
      set text(size: 0.9em)
      set par(first-line-indent: 0em)
      if abstract != none { [*Abstract.* #abstract] }
      if keywords.len() > 0 { parbreak(); [*Keywords:* #keywords.join(" · ")] }
    })
    v(1em)
  }`;
    case "apa":
      return `{
    set par(first-line-indent: 0em)
    v(1.5in)
    align(center, {
      text(weight: "bold", title)
      v(2em)
      for a in shown {
        a.at("name", default: "")
        linebreak()
        if not blind and a.at("affiliation", default: none) != none { a.at("affiliation"); linebreak() }
      }
    })
    pagebreak()
    if abstract != none {
      align(center, text(weight: "bold", [Abstract]))
      abstract
      if keywords.len() > 0 { parbreak(); h(0.5in); emph[Keywords: ]; keywords.join(", ") }
      pagebreak()
    }
    align(center, text(weight: "bold", title))
  }`;
    case "mla":
      return `{
    set par(first-line-indent: 0em)
    if not blind { for a in authors { a.at("name", default: ""); linebreak() } }
    [Instructor Name]
    linebreak()
    [Course]
    linebreak()
    [Date]
    align(center, title)
  }`;
    case "nature":
      return `align(center, {
    text(size: 1.6em, weight: "bold", title)
    v(1em)
    author-grid
  })
  v(1.2em)
  if abstract != none {
    set par(first-line-indent: 0em)
    text(weight: "bold", abstract)
    parbreak()
  }
  if keywords.len() > 0 {
    set par(first-line-indent: 0em)
    [*Keywords:* #keywords.join(", ")]
    parbreak()
  }`;
    case "thesis":
      return `{
    set par(first-line-indent: 0em)
    v(1fr)
    align(center, {
      text(size: 1.8em, weight: "bold", title)
      v(2em)
      for a in shown {
        text(size: 1.1em, a.at("name", default: ""))
        linebreak()
        if not blind and a.at("affiliation", default: none) != none { emph(a.at("affiliation")); linebreak() }
      }
    })
    v(1fr)
    pagebreak()
    if abstract != none {
      heading(numbering: none, outlined: false, [Abstract])
      abstract
      if keywords.len() > 0 { parbreak(); [*Keywords:* #keywords.join(", ")] }
      pagebreak()
    }
    outline()
    pagebreak()
  }`;
    case "elsevier":
    case "arxiv":
    default:
      return `align(center, {
    text(size: 1.6em, weight: "bold", title)
    v(1em)
    author-grid
  })
  v(1.5em)
  if abstract != none {
    align(center, text(weight: "bold", [Abstract]))
    pad(x: 0.5in, { set par(first-line-indent: 0em); abstract })
  }
  if keywords.len() > 0 {
    pad(x: 0.5in, { set par(first-line-indent: 0em); [*Keywords:* #keywords.join(${layout === "elsevier" ? '"; "' : '", "'})] })
  }
  v(1em)`;
  }
}

function bibliographyTitle(layout: Layout): string {
  return layout === "mla" ? "[Works Cited]" : "[References]";
}

/** template.typ for a rulebook. */
export function typstTemplateFor(rulebook: Rulebook): string {
  const layout = layoutOf(rulebook);
  const paper = rulebook.page.size === "a4" ? "a4" : "us-letter";
  const columns = rulebook.page.columns;
  return `// PaperForge template for ${rulebook.name} (${rulebook.id}).
// Page: ${paper}, ${columns} column(s), ${rulebook.font.sizePt}pt ${rulebook.font.families[0]}.
// Re-targeting a paper swaps this file; main.typ keeps its content.

#let paper(
  title: [],
  authors: (),
  abstract: none,
  keywords: (),
  blind: false,
  running-head: none,
  body,
) = {
  ${AUTHOR_HELPERS}

  set document(title: title, author: if blind { () } else { authors.map(a => a.at("name", default: "")) })
  set page(
    paper: "${paper}",
    margin: ${marginSpec(rulebook, layout)},
    columns: ${columns},
    numbering: "1"${pageHeader(layout)},
  )
  set columns(gutter: ${columns === 2 ? "0.25in" : "1em"})
  set text(font: ${fontList(rulebook)}, size: ${rulebook.font.sizePt}pt, lang: "en")
  ${parSettings(rulebook, layout)}
  ${headingRules(layout)}
  set bibliography(title: ${bibliographyTitle(layout)})
  show bibliography: set heading(numbering: none)
  show figure.caption: set text(size: 0.9em)

  ${frontMatter(layout)}

  body
}
`;
}

function authorsTuple(authors: Author[], blind: boolean): string {
  if (blind || authors.length === 0) return "()";
  const items = authors
    .filter((a) => a.name.trim())
    .map((a) => {
      const fields = [`name: ${str(a.name)}`];
      if (a.affiliation?.trim()) fields.push(`affiliation: ${str(a.affiliation)}`);
      if (a.email?.trim()) fields.push(`email: ${str(a.email)}`);
      return `    (${fields.join(", ")}),`;
    });
  return items.length ? `(\n${items.join("\n")}\n  )` : "()";
}

/** Plain-text running head for APA (<= 50 chars, upper-case). */
function typstRunningHead(title: string): string {
  const plain = title.replace(/\s+/g, " ").trim().toUpperCase();
  if (plain.length <= 50) return plain;
  const cut = plain.slice(0, 51);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : plain.slice(0, 50)).trim();
}

export function renderTypst(rulebook: Rulebook, data: TemplateData): RenderedProject {
  const layout = layoutOf(rulebook);
  const abstract = data.abstract.trim();
  const keywords = data.keywords.map((k) => k.trim()).filter(Boolean);
  const args = [
    `  title: [${escapeTypstMarkup(data.title.trim())}],`,
    `  authors: ${authorsTuple(data.authors, data.blind)},`,
    `  abstract: ${abstract ? `[\n${escapeTypstMarkup(abstract)}\n  ]` : "none"},`,
    `  keywords: ${keywords.length ? `(${keywords.map(str).join(", ")},)` : "()"},`,
    `  blind: ${data.blind ? "true" : "false"},`,
  ];
  if (layout === "apa") args.push(`  running-head: ${str(typstRunningHead(data.title))},`);
  const acks =
    !data.blind && data.acknowledgments?.trim()
      ? `#heading(numbering: none)[Acknowledgments]\n${data.acknowledgments.trim()}`
      : "";
  const appendix = data.appendix?.trim()
    ? `#pagebreak(weak: true)\n#counter(heading).update(0)\n#set heading(numbering: "A.1")\n\n${data.appendix.trim()}`
    : "";
  const main = [
    `#import "template.typ": paper`,
    `#show: paper.with(\n${args.join("\n")}\n)`,
    data.body.trim(),
    acks,
    `#bibliography(${str(data.bibFile)}, style: ${str(rulebook.typst.bibStyle)})`,
    appendix,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    main: "main.typ",
    files: {
      "main.typ": `${main}\n`,
      "template.typ": typstTemplateFor(rulebook),
    },
  };
}
