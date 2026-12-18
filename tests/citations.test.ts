import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fetchArxiv, parseArxivAtom, buildArxivQuery } from "@/lib/citations/arxiv";
import {
  bibEntryAuthors,
  bibEntryToCitation,
  bibEntryToHints,
  cleanBibValue,
  escapeBibValue,
  formatAuthorsShort,
  generateCiteKey,
  parseBibtex,
  toBibtex,
} from "@/lib/citations/bibtex";
import { parseCrossrefWork, searchCrossref } from "@/lib/citations/crossref";
import {
  enforceCitationGuardrail,
  extractLatexCitations,
  extractTypstCitations,
  findUncitedAuthorYearClaims,
  LATEX_MARKER,
  TYPST_MARKER,
} from "@/lib/citations/guardrail";
import { findIdentifiersInText, normalizeArxivId, normalizeDoi, parseIdentifier } from "@/lib/citations/identifiers";
import { mergeAndDedupe, preferredIdentifier, resolveIdentifier, searchLiterature, verifyRecordAgainstSource } from "@/lib/citations";
import { splitName, titleSimilarity } from "@/lib/citations/normalize";
import { parseOpenAlexWork, reconstructAbstract, searchOpenAlex } from "@/lib/citations/openalex";
import { extractIdentifiersFromPdf } from "@/lib/citations/pdf-import";
import { parseS2Paper } from "@/lib/citations/semanticscholar";
import type { PaperRecord } from "@/lib/citations/types";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/citations/${name}`, import.meta.url)), "utf8");
const LIVE = process.env.LIVE_API_TESTS === "1";

describe("arXiv parser", () => {
  it("parses a single entry with version, category and authors", () => {
    const [rec] = parseArxivAtom(fixture("arxiv-1706.03762.xml"));
    expect(rec.title).toBe("Attention Is All You Need");
    expect(rec.arxivId).toBe("1706.03762");
    expect(rec.url).toBe("https://arxiv.org/abs/1706.03762v7");
    expect(rec.year).toBe(2017);
    expect(rec.venue).toBe("arXiv");
    expect(rec.entryType).toBe("misc");
    expect(rec.arxivPrimaryClass).toBe("cs.CL");
    expect(rec.authors[0]).toEqual({ given: "Ashish", family: "Vaswani" });
    expect(rec.authors).toHaveLength(4);
    expect(rec.abstract).toMatch(/^The dominant sequence transduction/);
    expect(rec.abstract).not.toMatch(/\n/);
  });

  it("parses multiple entries, DOIs, journal refs and old-style ids", () => {
    const recs = parseArxivAtom(fixture("arxiv-search.xml"));
    expect(recs).toHaveLength(2);
    expect(recs[0].doi).toBe("10.48550/arxiv.2106.09685");
    expect(recs[0].authors[0]).toEqual({ given: "Edward J.", family: "Hu" });
    expect(recs[1].arxivId).toBe("hep-th/9901001");
    expect(recs[1].venue).toBe("Phys. Lett. B 450 (1999) 1-10");
    expect(recs[1].entryType).toBe("article");
    expect(recs[1].title).toBe("An Old-Style Identifier Paper about Strings & Branes");
    expect(recs[1].authors[0]).toEqual({ given: "Juan", family: "van der Berg" });
  });

  it("skips API error entries", () => {
    expect(parseArxivAtom(fixture("arxiv-error.xml"))).toEqual([]);
  });

  it("builds AND-ed queries with phrases and year windows", () => {
    expect(buildArxivQuery('low rank "large language models"')).toBe('all:"large language models" AND all:low AND all:rank');
    expect(buildArxivQuery("lora", { yearFrom: 2020, yearTo: 2021 })).toBe("all:lora AND submittedDate:[202001010000 TO 202112312359]");
    expect(buildArxivQuery("Low-rank adaptation of large language models")).toBe(
      "all:Low AND all:rank AND all:adaptation AND all:large AND all:language AND all:models",
    );
  });
});

describe("OpenAlex parser", () => {
  it("reconstructs abstracts and maps ids", () => {
    const rec = parseOpenAlexWork(JSON.parse(fixture("openalex-work.json")));
    expect(rec.openalexId).toBe("W2963403868");
    expect(rec.doi).toBe("10.48550/arxiv.1706.03762");
    expect(rec.arxivId).toBe("1706.03762");
    expect(rec.abstract).toBe("The dominant sequence transduction models are based on complex recurrent networks.");
    expect(rec.venue).toBe("arXiv (Cornell University)");
    expect(rec.entryType).toBe("misc");
    expect(rec.authors.map((a) => a.family)).toEqual(["Vaswani", "Shazeer", "Polosukhin"]);
    expect(rec.citationCount).toBe(120000);
  });

  it("handles missing inverted index", () => {
    expect(reconstructAbstract(null)).toBeUndefined();
  });
});

describe("Crossref parser", () => {
  it("maps proceedings articles", () => {
    const rec = parseCrossrefWork(JSON.parse(fixture("crossref-work.json")).message);
    expect(rec.doi).toBe("10.1145/3292500.3330701");
    expect(rec.entryType).toBe("inproceedings");
    expect(rec.year).toBe(2019);
    expect(rec.pages).toBe("2623--2631");
    expect(rec.venue).toBe("Proceedings of the 25th ACM SIGKDD International Conference on Knowledge Discovery & Data Mining");
    expect(rec.abstract).toBe("The purpose of this study is to introduce new design-criteria for next-generation hyperparameter optimization software.");
    expect(rec.authors[0]).toEqual({ given: "Takuya", family: "Akiba" });
    expect(rec.publisher).toBe("ACM");
  });
});

describe("Semantic Scholar parser", () => {
  it("maps external ids and publication types", () => {
    const rec = parseS2Paper(JSON.parse(fixture("s2-paper.json")));
    expect(rec.s2Id).toBe("204e3073870fae3d05bcbc2f6a8e263d9b72e776");
    expect(rec.arxivId).toBe("1706.03762");
    expect(rec.doi).toBeUndefined();
    expect(rec.entryType).toBe("inproceedings");
    expect(rec.venue).toBe("Neural Information Processing Systems");
    expect(rec.pages).toBe("5998--6008");
    expect(rec.authors[1]).toEqual({ given: "Noam M.", family: "Shazeer" });
    expect(rec.url).toBe("https://arxiv.org/abs/1706.03762");
  });
});

describe("identifiers", () => {
  it.each([
    ["10.1145/3292500.3330701", { kind: "doi", value: "10.1145/3292500.3330701" }],
    ["doi:10.1145/3292500.3330701.", { kind: "doi", value: "10.1145/3292500.3330701" }],
    ["https://doi.org/10.1038/S41586-021-03819-2", { kind: "doi", value: "10.1038/s41586-021-03819-2" }],
    ["1706.03762", { kind: "arxiv", value: "1706.03762" }],
    ["2106.09685v2", { kind: "arxiv", value: "2106.09685" }],
    ["arXiv:2106.09685", { kind: "arxiv", value: "2106.09685" }],
    ["hep-th/9901001", { kind: "arxiv", value: "hep-th/9901001" }],
    ["https://arxiv.org/abs/1706.03762v7", { kind: "arxiv", value: "1706.03762" }],
    ["https://arxiv.org/pdf/1706.03762v7.pdf", { kind: "arxiv", value: "1706.03762" }],
    ["W2963403868", { kind: "openalex", value: "W2963403868" }],
    ["https://openalex.org/W2963403868", { kind: "openalex", value: "W2963403868" }],
    ["204e3073870fae3d05bcbc2f6a8e263d9b72e776", { kind: "s2", value: "204e3073870fae3d05bcbc2f6a8e263d9b72e776" }],
    [
      "https://www.semanticscholar.org/paper/Attention-is-All-you-Need-Vaswani/204e3073870fae3d05bcbc2f6a8e263d9b72e776",
      { kind: "s2", value: "204e3073870fae3d05bcbc2f6a8e263d9b72e776" },
    ],
  ])("parses %s", (input, expected) => {
    expect(parseIdentifier(input)).toEqual(expected);
  });

  it("returns null for free text", () => {
    expect(parseIdentifier("attention is all you need")).toBeNull();
    expect(parseIdentifier("")).toBeNull();
  });

  it("normalises DOIs and arXiv ids", () => {
    expect(normalizeDoi("https://dx.doi.org/10.1000/ABC%2F1);")).toBe("10.1000/abc/1");
    expect(normalizeArxivId("arXiv:1706.03762v7")).toBe("1706.03762");
  });

  it("finds identifiers in running text", () => {
    const ids = findIdentifiersInText("See doi:10.1145/3292500.3330701, and arXiv: 2106.09685v2 or https://arxiv.org/abs/hep-th/9901001.");
    expect(ids).toEqual([
      { kind: "doi", value: "10.1145/3292500.3330701" },
      { kind: "arxiv", value: "2106.09685" },
      { kind: "arxiv", value: "hep-th/9901001" },
    ]);
  });
});

const optuna: PaperRecord = {
  source: "crossref",
  sourceId: "10.1145/3292500.3330701",
  doi: "10.1145/3292500.3330701",
  title: "Optuna: A Next-generation Hyperparameter Optimization Framework",
  authors: [
    { given: "Takuya", family: "Akiba" },
    { given: "Shotaro", family: "Sano" },
  ],
  year: 2019,
  venue: "Proceedings of the 25th ACM SIGKDD International Conference on Knowledge Discovery & Data Mining",
  entryType: "inproceedings",
  pages: "2623--2631",
  publisher: "ACM",
  url: "https://doi.org/10.1145/3292500.3330701",
};

describe("BibTeX", () => {
  it("generates readable cite keys and dedupes", () => {
    const existing = new Set<string>();
    const k1 = generateCiteKey(optuna, existing);
    expect(k1).toBe("akiba2019optuna");
    existing.add(k1);
    expect(generateCiteKey(optuna, existing)).toBe("akiba2019optunaa");
    existing.add("akiba2019optunaa");
    expect(generateCiteKey(optuna, existing)).toBe("akiba2019optunab");
    expect(generateCiteKey({ authors: [{ family: "Müller-Šťastný" }], year: undefined, title: "On the of a Study" }, new Set())).toBe(
      "mullerstastnyndstudy",
    );
  });

  it("serialises with escaping and round-trips through the parser", () => {
    const bib = toBibtex(optuna, "akiba2019optuna");
    expect(bib).toMatch(/^@inproceedings\{akiba2019optuna,/);
    expect(bib).toContain("title     = {{Optuna: A Next-generation Hyperparameter Optimization Framework}}");
    expect(bib).toContain("Knowledge Discovery \\& Data Mining");
    const [entry] = parseBibtex(bib);
    expect(entry.key).toBe("akiba2019optuna");
    expect(entry.type).toBe("inproceedings");
    expect(cleanBibValue(entry.fields.title)).toBe(optuna.title);
    expect(cleanBibValue(entry.fields.booktitle)).toBe(optuna.venue);
    expect(entry.fields.doi).toBe("10.1145/3292500.3330701");
    expect(bibEntryAuthors(entry.fields)).toEqual(["Akiba, Takuya", "Sano, Shotaro"]);
  });

  it("writes arXiv eprint fields", () => {
    const [rec] = parseArxivAtom(fixture("arxiv-1706.03762.xml"));
    const bib = toBibtex(rec, "vaswani2017attention");
    expect(bib).toMatch(/^@misc\{vaswani2017attention,/);
    expect(bib).toContain("eprint        = {1706.03762}");
    expect(bib).toContain("archivePrefix = {arXiv}");
    expect(bib).toContain("primaryClass  = {cs.CL}");
    expect(bib).toContain("howpublished  = {arXiv preprint arXiv:1706.03762}");
    const [entry] = parseBibtex(bib);
    expect(bibEntryToHints(entry)).toMatchObject({ arxivId: "1706.03762", year: 2017, title: "Attention Is All You Need" });
  });

  it("escapes specials but keeps math and unicode", () => {
    expect(escapeBibValue("50% of C# & R_2 cost $5")).toBe("50\\% of C\\# \\& R\\_2 cost \\$5");
    expect(escapeBibValue("Fast $k$-means for Müller")).toBe("Fast $k$-means for Müller");
    expect(escapeBibValue("Unbalanced } brace")).toBe("Unbalanced \\} brace");
  });

  it("parses tricky real-world files", () => {
    const text = [
      "% A comment line with @misc{fake, title={no}}",
      '@string{ neurips = "Advances in Neural Information Processing Systems" }',
      "@String(acm = {ACM})",
      "@comment{ this is ignored @article{alsofake, title={x}} }",
      "@preamble{ \"\\newcommand{\\noop}[1]{}\" }",
      "@inproceedings{vaswani2017attention,\r",
      "  title = {Attention is {All} you Need},\r",
      '  author = "Vaswani, Ashish and Shazeer, Noam and {Google Brain}",\r',
      "  booktitle = neurips # { 30},\r",
      "  year = 2017,\r",
      "  month = dec,\r",
      "  publisher = acm,\r",
      "}\r",
      "",
      "@article{broken, title = {missing close brace, year = 2020",
      "",
      "@article{knuth1984,",
      "  author = {Donald E. Knuth and Ludwig van Beethoven and M{\\\"u}ller, J{\\\"o}rg},",
      '  title = "The {\\TeX}book: {"}quoted{"} things",',
      "  journal = {Comput. J.},",
      "  year = {1984},",
      "  note = {Some % not a comment inside braces},",
      "}",
    ].join("\n");
    const entries = parseBibtex(text);
    const keys = entries.map((e) => e.key);
    expect(keys).toContain("vaswani2017attention");
    expect(keys).toContain("knuth1984");
    expect(keys).not.toContain("fake");
    expect(keys).not.toContain("alsofake");
    const v = entries.find((e) => e.key === "vaswani2017attention")!;
    expect(v.fields.booktitle).toBe("Advances in Neural Information Processing Systems 30");
    expect(v.fields.title).toBe("Attention is {All} you Need");
    expect(v.fields.month).toBe("December");
    expect(v.fields.publisher).toBe("ACM");
    expect(v.fields.year).toBe("2017");
    expect(v.startLine).toBe(6);
    expect(bibEntryAuthors(v.fields)).toEqual(["Vaswani, Ashish", "Shazeer, Noam", "Google Brain"]);
    const k = entries.find((e) => e.key === "knuth1984")!;
    expect(bibEntryAuthors(k.fields)).toEqual(["Knuth, Donald E.", "van Beethoven, Ludwig", "Müller, Jörg"]);
    expect(cleanBibValue(k.fields.title)).toBe('The TeXbook: "quoted" things');
    expect(formatAuthorsShort(bibEntryAuthors(k.fields))).toBe("Knuth et al.");
    expect(formatAuthorsShort(["Smith, J", "Doe, A"])).toBe("Smith and Doe");
  });

  it("extracts verification hints from journal/url fields", () => {
    const [e] = parseBibtex("@article{x, title={T}, journal={arXiv preprint arXiv:2106.09685}, url={https://doi.org/10.1000/ABC}}");
    expect(bibEntryToHints(e)).toMatchObject({ arxivId: "2106.09685", doi: "10.1000/abc" });
    const c = bibEntryToCitation(e);
    expect(c.citeKey).toBe("x");
    expect(c.bibtex.startsWith("@article{x")).toBe(true);
  });
});

describe("search merging", () => {
  it("dedupes across sources by DOI/arXiv/title and merges metadata", () => {
    const [arxivRec] = parseArxivAtom(fixture("arxiv-1706.03762.xml"));
    const oa = parseOpenAlexWork(JSON.parse(fixture("openalex-work.json")));
    const s2 = parseS2Paper(JSON.parse(fixture("s2-paper.json")));
    const cr = parseCrossrefWork(JSON.parse(fixture("crossref-work.json")).message);
    const merged = mergeAndDedupe([[oa], [arxivRec, cr], [s2]]);
    expect(merged).toHaveLength(2);
    const attention = merged.find((r) => r.arxivId === "1706.03762")!;
    expect(attention.openalexId).toBe("W2963403868");
    expect(attention.s2Id).toBe("204e3073870fae3d05bcbc2f6a8e263d9b72e776");
    expect(attention.citationCount).toBe(130000);
    expect(preferredIdentifier(attention)).toEqual({ kind: "arxiv", value: "1706.03762" });
    expect(preferredIdentifier(cr)).toEqual({ kind: "doi", value: "10.1145/3292500.3330701" });
  });

  it("title similarity tolerates case/punctuation", () => {
    expect(titleSimilarity("Attention is All you Need", "Attention Is All You Need.")).toBe(1);
    expect(titleSimilarity("Attention Is All You Need", "Deep Residual Learning for Image Recognition")).toBeLessThan(0.5);
  });

  it("splits names with particles", () => {
    expect(splitName("Ludwig van Beethoven")).toEqual({ given: "Ludwig", family: "van Beethoven" });
    expect(splitName("Plato")).toEqual({ family: "Plato" });
  });
});

describe("citation guardrail", () => {
  it("extracts LaTeX citations across commands, options, stars and comments", () => {
    const text = [
      "As shown \\cite{a,b} and \\citep[see][p.~3]{c}.",
      "% \\cite{commented}",
      "\\citet*{d} \\parencite{ e , f } \\textcite{g} \\autocite[12]{h}",
      "\\nocite{*} \\nocite{i} 100\\% sure \\cite{j}",
    ].join("\n");
    const keys = extractLatexCitations(text);
    expect(keys.map((k) => k.key)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    expect(keys.find((k) => k.key === "d")!.line).toBe(3);
    expect(text.slice(keys[4].index, keys[4].index + 1)).toBe("e");
  });

  it("strips unknown LaTeX keys and inserts a visible marker", () => {
    const allowed = new Set(["vaswani2017attention", "akiba2019optuna"]);
    const input = "Transformers \\cite{vaswani2017attention, fake2023} beat RNNs \\citep{made2024up}. Optuna \\cite{Akiba2019optuna}. \\nocite{ghost}";
    const res = enforceCitationGuardrail({ text: input, engine: "latex", allowedKeys: allowed });
    expect(res.text).toBe(
      `Transformers \\cite{vaswani2017attention} ${LATEX_MARKER} beat RNNs ${LATEX_MARKER}. Optuna \\cite{akiba2019optuna}. `,
    );
    expect(res.removedKeys).toEqual(["fake2023", "made2024up", "ghost"]);
    expect(res.keptKeys).toEqual(["vaswani2017attention", "akiba2019optuna"]);
    expect(extractLatexCitations(res.text).every((c) => allowed.has(c.key))).toBe(true);
  });

  it("leaves valid text untouched", () => {
    const input = "Fine \\cite{a}. \\nocite{*}";
    expect(enforceCitationGuardrail({ text: input, engine: "latex", allowedKeys: new Set(["a"]) })).toEqual({
      text: input,
      removedKeys: [],
      keptKeys: ["a"],
    });
  });

  it("distinguishes Typst citations from labels, emails and comments", () => {
    const text = [
      "See @fig:arch and @vaswani2017attention[p. 4]. Mail me at jane@example.org.",
      "// @commented",
      "Also #cite(<akiba2019optuna>) and #cite(label(\"hu2021lora\")). Raw `@notacite` here.",
      "#figure(image(\"a.png\"), caption: [Arch]) <fig:arch>",
      "Ends with @smith2020.",
    ].join("\n");
    const keys = extractTypstCitations(text, new Set()).map((k) => k.key);
    expect(keys.sort()).toEqual(["akiba2019optuna", "hu2021lora", "smith2020", "vaswani2017attention"]);
  });

  it("strips unknown Typst keys", () => {
    const text = "Known @vaswani2017attention, fake @ghost2024[p. 2] and #cite(<nobody>) but @fig:a stays. <fig:a>";
    const res = enforceCitationGuardrail({ text, engine: "typst", allowedKeys: new Set(["vaswani2017attention"]) });
    expect(res.text).toBe(`Known @vaswani2017attention, fake ${TYPST_MARKER} and ${TYPST_MARKER} but @fig:a stays. <fig:a>`);
    expect(res.removedKeys).toEqual(["ghost2024", "nobody"]);
    expect(res.keptKeys).toEqual(["vaswani2017attention"]);
  });

  it("flags uncited author-year claims", () => {
    const text =
      "Smith et al. (2020) showed X, while (Doe and Roe, 2019) disagree. Table (2020) is not a name. Cited properly \\citet{lee2021}. Brown (2018) too.";
    expect(findUncitedAuthorYearClaims(text)).toEqual(["Smith et al. (2020)", "Brown (2018)", "(Doe and Roe, 2019)"]);
  });
});

describe("PDF identifier extraction", () => {
  it("finds DOIs and arXiv ids in an uploaded PDF", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText("Attention Is All You Need", { x: 72, y: 700, size: 22, font });
    page.drawText("Ashish Vaswani, Noam Shazeer", { x: 72, y: 670, size: 11, font });
    page.drawText("doi:10.48550/arXiv.1706.03762", { x: 72, y: 640, size: 9, font });
    page.drawText("arXiv:1706.03762v7 [cs.CL] 2 Aug 2023", { x: 72, y: 620, size: 9, font });
    const bytes = await pdf.save();
    const res = await extractIdentifiersFromPdf(bytes);
    expect(res.identifiers).toContainEqual({ kind: "doi", value: "10.48550/arxiv.1706.03762" });
    expect(res.identifiers).toContainEqual({ kind: "arxiv", value: "1706.03762" });
    expect(res.titleGuess).toBe("Attention Is All You Need");
  });
});

describe.skipIf(!LIVE)("live APIs (LIVE_API_TESTS=1)", () => {
  it("fetches arXiv 1706.03762", async () => {
    const rec = await fetchArxiv("1706.03762");
    expect(rec?.title).toContain("Attention Is All You Need");
    expect(rec?.arxivId).toBe("1706.03762");
  });

  it("resolves a Crossref DOI", async () => {
    const rec = await resolveIdentifier({ kind: "doi", value: "10.1145/3292500.3330701" });
    expect(rec?.title).toMatch(/Optuna/);
    expect(rec?.year).toBe(2019);
  });

  it("returns null for a DOI that does not exist", async () => {
    expect(await resolveIdentifier({ kind: "doi", value: "10.1145/this-does-not-exist-999" })).toBeNull();
  });

  it("searches Crossref and OpenAlex", async () => {
    const [cr, oa] = await Promise.all([searchCrossref("optuna hyperparameter optimization framework", { limit: 5 }), searchOpenAlex("attention is all you need", { limit: 5 })]);
    expect(cr.some((r) => /optuna/i.test(r.title))).toBe(true);
    expect(oa.some((r) => /attention is all you need/i.test(r.title))).toBe(true);
  });

  it("aggregates sources without failing on one", async () => {
    const res = await searchLiterature("low-rank adaptation of large language models", undefined, { limit: 5 });
    expect(res.results.length).toBeGreaterThan(0);
    expect(res.bySource).toHaveLength(4);
    console.log(
      "live search:",
      res.bySource.map((s) => `${s.source}=${s.records.length}${s.error ? ` (error: ${s.error})` : ""}`).join(", "),
    );
  });

  it("verifies an imported .bib entry", async () => {
    const [entry] = parseBibtex("@misc{v, title={Attention Is All You Need}, year={2017}, eprint={1706.03762}, archivePrefix={arXiv}}");
    const res = await verifyRecordAgainstSource(entry);
    expect(res.status).toBe("verified");
    const [bad] = parseBibtex("@misc{v, title={A Totally Different Title About Cats}, year={2017}, eprint={1706.03762}, archivePrefix={arXiv}}");
    expect((await verifyRecordAgainstSource(bad)).status).toBe("mismatch");
  });
});
