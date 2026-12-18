import path from "node:path";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_VENUE_ID,
  getVenue,
  requireVenue,
  resolveRulebook,
  RulebookSchema,
  VENUE_IDS,
  VENUES,
  type Rulebook,
  type TemplateData,
} from "@/lib/venues";
import { escapeLatex, latexClassDefaults, migratePreamble, renderLatex, runningHead } from "@/lib/venues/latex-templates";
import { newProjectFiles, starterBody, STARTER_BIB } from "@/lib/venues/starter";
import { escapeTypstMarkup, renderTypst, typstTemplateFor } from "@/lib/venues/typst-templates";

const EXPECTED_IDS = ["ieee", "acm-sigconf", "neurips", "springer-lncs", "elsevier", "nature", "apa7", "mla9", "arxiv", "thesis"];

const BIB = `@inproceedings{vaswani2017,
  title     = {Attention Is All You Need},
  author    = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob and Jones, Llion and Gomez, Aidan N. and Kaiser, Lukasz and Polosukhin, Illia},
  booktitle = {Advances in Neural Information Processing Systems},
  volume    = {30},
  year      = {2017}
}
`;

const AUTHORS = [
  { name: "Ada Lovelace", affiliation: "Analytical Engine Lab, University of London", email: "ada@example.org" },
  { name: "Alan Turing", affiliation: "Bletchley Research", email: "alan@example.org" },
];

function latexData(blind: boolean): TemplateData {
  return {
    title: "Sparse Attention for Long Documents",
    authors: AUTHORS,
    abstract: "We study attention mechanisms for long documents.",
    keywords: ["attention", "transformers", "long documents"],
    body: "\\section{Introduction}\nTransformers~\\cite{vaswani2017} changed NLP.\n\n\\section{Conclusion}\nDone.",
    acknowledgments: "We thank the Example Foundation.",
    appendix: "\\section{Extra Proofs}\nDetails.",
    preamble: ["\\usepackage{amsmath}", "\\usepackage{geometry}", "\\newcommand{\\R}{\\mathbb{R}}", "\\newtheorem{theorem}{Theorem}"],
    bibFile: "references",
    blind,
  };
}

function typstData(blind: boolean): TemplateData {
  return {
    title: "Sparse Attention for Long Documents: A #1 Study [v2] with $5 budget",
    authors: AUTHORS,
    abstract: "We study attention for long documents (e.g. 100k tokens) using a *simple* method_name and https://example.org/path.",
    keywords: ["attention", "transformers"],
    body: "= Introduction <sec:intro>\nTransformers @vaswani2017 changed NLP.\n\n= Method\n$ x^2 + y^2 = z^2 $\n\n= Conclusion\nDone.",
    acknowledgments: "We thank the Example Foundation.",
    appendix: "= Extra Proofs\nDetails.",
    bibFile: "references.bib",
    blind,
  };
}

function compileTypst(files: Record<string, string>, main = "main.typ") {
  const ws = path.resolve("/paperforge-venue-tests");
  const compiler = NodeCompiler.create({ workspace: ws });
  for (const [p, content] of Object.entries(files)) compiler.mapShadow(path.join(ws, p), Buffer.from(content));
  const result = compiler.compile({ mainFilePath: path.join(ws, main) });
  const diag = result.takeDiagnostics();
  const diagnostics = diag ? (compiler.fetchDiagnostics(diag) as { severity: number; message: string }[]) : [];
  const pages = result.result?.numOfPages ?? 0;
  const pdf = result.result ? compiler.pdf(result.result) : null;
  return { hasError: result.hasError(), diagnostics, pages, pdf };
}

describe("venue rulebooks", () => {
  it("ships exactly the 10 spec venues in order with unique ids", () => {
    expect(VENUES.map((v) => v.id)).toEqual(EXPECTED_IDS);
    expect(new Set(VENUE_IDS).size).toBe(10);
  });

  it("every rulebook validates against the schema", () => {
    for (const v of VENUES) expect(() => RulebookSchema.parse(v)).not.toThrow();
  });

  it("encodes the headline rules from the product spec", () => {
    const ieee = requireVenue("ieee");
    expect([ieee.page.size, ieee.page.columns, ieee.font.sizePt, ieee.font.families[0], ieee.citationStyle]).toEqual([
      "letter",
      2,
      10,
      "times",
      "ieee",
    ]);
    const neurips = requireVenue("neurips");
    expect(neurips.page.columns).toBe(1);
    expect(neurips.limits.mainPagesMax).toBe(9);
    expect(neurips.extras.checklistRequired).toBe(true);
    expect(neurips.blindReview).toBe("double");
    expect(requireVenue("springer-lncs").page.size).toBe("a4");
    expect(requireVenue("elsevier").page.allowedColumns).toEqual([1, 2]);
    expect(requireVenue("elsevier").extras.highlightsRequired).toBe(true);
    const apa = requireVenue("apa7");
    expect(apa.font.lineSpacing).toBe(2);
    expect(apa.page.marginsIn).toEqual({ top: 1, bottom: 1, left: 1, right: 1 });
    expect(apa.extras.runningHeadRequired).toBe(true);
    expect(requireVenue("nature").limits.mainWordsMax).toBeGreaterThanOrEqual(3000);
    expect(requireVenue("arxiv").blindReview).toBe("none");
  });

  it("uses canonical lower-case font names and lower-case section aliases", () => {
    const allowed = new Set(["times", "libertine", "libertinus", "computer modern", "latin modern", "calibri", "arial", "helvetica", "georgia", "palatino", "charter"]);
    for (const v of VENUES) {
      for (const f of v.font.families) expect(allowed.has(f), `${v.id}: ${f}`).toBe(true);
      for (const s of v.requiredSections) for (const a of s.aliases) expect(a).toBe(a.toLowerCase());
    }
  });

  it("resolves venues, custom rulebooks and falls back to arXiv", () => {
    expect(DEFAULT_VENUE_ID).toBe("arxiv");
    expect(getVenue("nope")).toBeUndefined();
    expect(() => requireVenue("nope")).toThrow();
    expect(resolveRulebook("nope").id).toBe("arxiv");
    expect(resolveRulebook("ieee").id).toBe("ieee");
    const custom = { ...requireVenue("ieee"), id: "my-workshop", name: "My Workshop", family: "custom" };
    expect(resolveRulebook("custom", custom).name).toBe("My Workshop");
    expect(() => resolveRulebook("custom", { id: "bad" })).toThrow();
    expect(() => resolveRulebook("custom")).toThrow();
  });

  it("exposes LaTeX class defaults for the analyzer", () => {
    expect(latexClassDefaults.IEEEtran).toMatchObject({ paper: "letter", columns: 2, fontPt: 10, font: "times" });
    expect(latexClassDefaults.article.columns).toBe(1);
    for (const key of ["article", "report", "IEEEtran", "acmart", "llncs", "elsarticle", "revtex4-2", "amsart", "memoir", "book"]) {
      expect(latexClassDefaults[key], key).toBeDefined();
    }
  });
});

describe("LaTeX templates", () => {
  for (const id of EXPECTED_IDS) {
    for (const blind of [false, true]) {
      it(`${id} renders a complete document (blind=${blind})`, () => {
        const rb = requireVenue(id);
        const { main, files } = renderLatex(rb, latexData(blind));
        const tex = files[main];
        expect(main).toBe("main.tex");
        expect(tex).toContain(`\\documentclass`);
        expect(tex).toContain(`{${rb.latex.documentclass}}`);
        expect(tex).toContain("\\begin{document}");
        expect(tex.trim().endsWith("\\end{document}")).toBe(true);
        expect(tex).toContain("Sparse Attention for Long Documents");
        expect(tex).toContain("Transformers~\\cite{vaswani2017}");
        if (rb.latex.citationPackage === "biblatex") {
          expect(tex).toContain("\\addbibresource{references.bib}");
          expect(tex).toContain("\\printbibliography");
        } else {
          expect(tex).toContain(`\\bibliographystyle{`);
          expect(tex).toContain("\\bibliography{references}");
        }
        // Appendix comes after the bibliography.
        const bibIdx = Math.max(tex.indexOf("\\bibliography{"), tex.indexOf("\\printbibliography"));
        expect(tex.indexOf("\\appendix")).toBeGreaterThan(bibIdx);
        // geometry is never carried over from a foreign preamble when the venue conflicts with it.
        if (rb.latex.conflictingPackages.includes("geometry")) {
          expect(tex).not.toMatch(/\\usepackage\{geometry\}/);
        }
        expect(tex).toContain("\\newcommand{\\R}{\\mathbb{R}}");
        if (blind) {
          expect(tex).not.toContain("ada@example.org");
          expect(tex).not.toContain("Ada Lovelace");
          expect(tex).not.toContain("Analytical Engine Lab");
          expect(tex).not.toContain("Example Foundation");
          if (rb.family !== "mla") expect(tex).toContain("Anonymous Author(s)");
          for (const opt of rb.latex.blindClassOptions) expect(tex).toContain(opt);
        } else {
          expect(tex).toContain("Ada Lovelace");
          expect(tex).toContain("Example Foundation");
        }
      });
    }
  }

  it("drops theorem environments the target class predefines", () => {
    const lncs = renderLatex(requireVenue("springer-lncs"), latexData(false)).files["main.tex"];
    expect(lncs).not.toContain("\\newtheorem{theorem}");
    const arxiv = renderLatex(requireVenue("arxiv"), latexData(false)).files["main.tex"];
    expect(arxiv).toContain("\\newtheorem{theorem}{Theorem}");
  });

  it("switches IEEE to natbib + IEEEtranN when author-year commands are used", () => {
    const tex = renderLatex(requireVenue("ieee"), { ...latexData(false), usesAuthorYearCites: true }).files["main.tex"];
    expect(tex).toContain("\\usepackage[numbers,sort&compress]{natbib}");
    expect(tex).toContain("\\bibliographystyle{IEEEtranN}");
  });

  it("emits venue-specific front matter", () => {
    const ieee = renderLatex(requireVenue("ieee"), latexData(false)).files["main.tex"];
    expect(ieee).toContain("\\IEEEauthorblockN{Ada Lovelace}");
    expect(ieee).toContain("\\begin{IEEEkeywords}");
    const acm = renderLatex(requireVenue("acm-sigconf"), latexData(false)).files["main.tex"];
    expect(acm.indexOf("\\begin{abstract}")).toBeLessThan(acm.indexOf("\\maketitle"));
    expect(acm).toContain("\\affiliation{\\institution{");
    expect(acm).toContain("\\begin{acks}");
    const acmBlind = renderLatex(requireVenue("acm-sigconf"), latexData(true)).files["main.tex"];
    expect(acmBlind).toContain("\\documentclass[sigconf,anonymous,review]{acmart}");
    const lncs = renderLatex(requireVenue("springer-lncs"), latexData(false)).files["main.tex"];
    expect(lncs).toContain("\\inst{1}");
    expect(lncs).toContain("\\keywords{attention \\and transformers \\and long documents}");
    const els = renderLatex(requireVenue("elsevier"), latexData(false)).files["main.tex"];
    expect(els).toContain("\\begin{frontmatter}");
    expect(els).toContain("attention \\sep transformers");
    const apa = renderLatex(requireVenue("apa7"), latexData(false)).files["main.tex"];
    expect(apa).toContain("\\usepackage[style=apa,backend=biber,natbib=true]{biblatex}");
    expect(apa).toContain("\\fancyhead[L]{SPARSE ATTENTION FOR LONG DOCUMENTS}");
    expect(apa).toContain("\\doublespacing");
    const mla = renderLatex(requireVenue("mla9"), latexData(false)).files["main.tex"];
    expect(mla).toContain("\\printbibliography[title={Works Cited}]");
    expect(mla).toContain("\\fancyhead[R]{Lovelace~\\thepage}");
    expect(mla).toContain("% We study attention mechanisms for long documents.");
    const neurips = renderLatex(requireVenue("neurips"), latexData(false)).files["main.tex"];
    expect(neurips).toContain("textwidth=5.5in,textheight=9in");
  });

  it("escapes LaTeX specials in plain-text fields", () => {
    expect(escapeLatex("R&D 100% $x_1$ #1 {a} ~ ^ \\")).toBe(
      "R\\&D 100\\% \\$x\\_1\\$ \\#1 \\{a\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}",
    );
    const tex = renderLatex(requireVenue("arxiv"), {
      ...latexData(false),
      authors: [{ name: "Jo O'Neil & Co", affiliation: "Lab_42", email: "jo_n@x.org" }],
    }).files["main.tex"];
    expect(tex).toContain("Jo O'Neil \\& Co");
    expect(tex).toContain("Lab\\_42");
    expect(tex).toContain("jo\\_n@x.org");
  });

  it("migrates preambles: drops conflicting and class-specific lines, keeps macros", () => {
    const out = migratePreamble(
      [
        "\\usepackage[margin=1in]{geometry}",
        "\\usepackage{amsmath,natbib}",
        "\\usepackage{neurips_2024}",
        "\\acmConference[X]{Y}{Z}{W}",
        "\\newcommand{\\vect}[1]{\\mathbf{#1}}",
      ],
      requireVenue("acm-sigconf"),
    );
    expect(out.lines).toEqual(["\\usepackage{amsmath}", "\\newcommand{\\vect}[1]{\\mathbf{#1}}"]);
    expect(out.packages.has("amsmath")).toBe(true);
  });

  it("derives APA running heads of at most 50 characters", () => {
    const head = runningHead("A \\textbf{Very} Long Title About Attention Mechanisms in Extremely Long Documents");
    expect(head.length).toBeLessThanOrEqual(50);
    expect(head).toBe(head.toUpperCase());
    expect(head).not.toContain("\\");
  });
});

describe("Typst templates", () => {
  for (const id of EXPECTED_IDS) {
    for (const blind of [false, true]) {
      it(`${id} compiles without errors (blind=${blind})`, () => {
        const rb = requireVenue(id);
        const { main, files } = renderTypst(rb, typstData(blind));
        expect(main).toBe("main.typ");
        expect(files["template.typ"]).toContain("#let paper(");
        expect(files["main.typ"]).toContain(`style: "${rb.typst.bibStyle}"`);
        const out = compileTypst({ ...files, "references.bib": BIB });
        const errors = out.diagnostics.filter((d) => d.severity === 1);
        expect(errors, JSON.stringify(errors)).toEqual([]);
        expect(out.hasError).toBe(false);
        expect(out.pages).toBeGreaterThanOrEqual(1);
        expect(out.pdf && out.pdf.subarray(0, 4).toString()).toBe("%PDF");
        if (blind) {
          expect(files["main.typ"]).not.toContain("ada@example.org");
          expect(files["main.typ"]).not.toContain("Ada Lovelace");
          expect(files["main.typ"]).not.toContain("Example Foundation");
        }
      });
    }
  }

  it("all templates share the same paper() signature so they can be swapped", () => {
    for (const rb of VENUES) {
      const t = typstTemplateFor(rb);
      expect(t).toMatch(/#let paper\(\s*title: \[\],\s*authors: \(\),\s*abstract: none,\s*keywords: \(\),\s*blind: false,\s*running-head: none,\s*body,\s*\)/);
    }
  });

  it("re-targets a Typst paper by swapping only template.typ", () => {
    const ieeeFiles = renderTypst(requireVenue("ieee"), typstData(false)).files;
    for (const target of VENUES) {
      const swapped = { ...ieeeFiles, "template.typ": typstTemplateFor(target), "references.bib": BIB };
      const out = compileTypst(swapped);
      expect(out.hasError, target.id).toBe(false);
    }
  });

  it("uses the venue's page geometry", () => {
    const ieee = typstTemplateFor(requireVenue("ieee"));
    expect(ieee).toContain('paper: "us-letter"');
    expect(ieee).toContain("columns: 2");
    expect(ieee).toContain("size: 10pt");
    const lncs = typstTemplateFor(requireVenue("springer-lncs"));
    expect(lncs).toContain('paper: "a4"');
    expect(lncs).toContain("columns: 1");
  });

  it("escapes Typst markup in plain-text fields", () => {
    expect(escapeTypstMarkup("a #b [c] $d *e* _f_ @g <h> ~ / `i` \\")).toBe(
      "a \\#b \\[c\\] \\$d \\*e\\* \\_f\\_ \\@g \\<h\\> \\~ \\/ \\`i\\` \\\\",
    );
    expect(escapeTypstMarkup("= not a heading\n- not a list")).toBe("\\= not a heading\n\\- not a list");
  });
});

describe("starter projects", () => {
  it("starter bodies contain the core sections and no citations", () => {
    for (const engine of ["latex", "typst"] as const) {
      const body = starterBody(engine);
      for (const s of ["Introduction", "Related Work", "Methodology", "Experiments", "Results", "Limitations", "Conclusion"]) {
        expect(body).toContain(s);
      }
      expect(body).not.toMatch(/\\cite|@[a-z]+\d{4}/);
    }
  });

  for (const rb of VENUES) {
    it(`creates LaTeX and Typst starter projects for ${rb.id}`, () => {
      const latex = newProjectFiles({ venueId: rb.id, engine: "latex", title: "R&D at 100%", authors: AUTHORS, blind: false });
      expect(latex.main).toBe("main.tex");
      expect(latex.files["references.bib"]).toBe(STARTER_BIB);
      expect(latex.files["main.tex"]).toContain("R\\&D at 100\\%");

      const typst = newProjectFiles({ venueId: rb.id, engine: "typst", title: "R&D at 100%", authors: AUTHORS, blind: rb.blindReview === "double" });
      expect(typst.main).toBe("main.typ");
      expect(Object.keys(typst.files).sort()).toEqual(["main.typ", "references.bib", "template.typ"]);
      const out = compileTypst(typst.files);
      expect(out.hasError, JSON.stringify(out.diagnostics)).toBe(false);
    });
  }

  it("supports custom rulebooks", () => {
    const custom: Rulebook = { ...requireVenue("ieee"), id: "uni-thesis", name: "Uni Thesis", family: "custom" };
    const files = newProjectFiles({ venueId: "custom", customRulebook: custom, engine: "typst", title: "T", authors: [], blind: false });
    expect(compileTypst(files.files).hasError).toBe(false);
  });
});
