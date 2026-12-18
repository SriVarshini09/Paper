import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { checkCompliance } from "@/lib/compliance";
import type { CompileSummary } from "@/lib/compliance/model";
import { applyHunks, computeHunks, StaleHunkError } from "@/lib/diff/hunks";
import { buildCertificate } from "@/lib/export/certificate";
import { latexManuscript } from "@/lib/export/docmodel";
import { buildDocx } from "@/lib/export/docx";
import { ImportError, importZip } from "@/lib/importer/zip";
import { disclosureMarkup, generateDisclosure, summarizeAudit, type AuditEntry } from "@/lib/tools/disclosure";
import { chartToPgfplots, chartToSvg, ensureLatexPackages, parseData, tableToLatex, tableToTypst } from "@/lib/tools/tables";
import { requireVenue } from "@/lib/venues";
import { autoFormatLatex, convertCitations } from "@/lib/venues/autoformat";
import { extractRulesFromText } from "@/lib/venues/custom";
import { sampleFiles, sampleZip, TINY_PNG } from "./fixtures/sample";

function compileStats(pages: number, opts: Partial<NonNullable<CompileSummary["stats"]>> = {}): CompileSummary {
  return {
    ok: true,
    at: new Date().toISOString(),
    engine: "pdflatex",
    diagnostics: [],
    stats: { pages, pageWidth: 612, pageHeight: 792, fonts: ["Times-Roman"], type3Fonts: 0, ...opts },
  };
}

function statusOf(result: { checks: { id: string; status: string }[] }, id: string) {
  return result.checks.find((c) => c.id === id)?.status;
}

// ─────────────────────────── AI diff hunks ───────────────────────────

describe("diff hunks", () => {
  const original = ["\\section{Intro}", "Teh results is good.", "", "Unchanged line.", "", "We has shown X."].join("\n") + "\n";
  const proposed = ["\\section{Intro}", "The results are good.", "", "Unchanged line.", "", "We have shown X."].join("\n") + "\n";

  it("splits a proposal into independent hunks", () => {
    const hunks = computeHunks(original, proposed);
    expect(hunks).toHaveLength(2);
    expect(hunks[0].oldLines).toEqual(["Teh results is good."]);
    expect(hunks[0].newLines).toEqual(["The results are good."]);
    expect(hunks[0].oldStart).toBe(1);
  });

  it("applies only the accepted hunks (accept/reject per hunk)", () => {
    const hunks = computeHunks(original, proposed);
    const partial = applyHunks(original, hunks, [hunks[1].id]);
    expect(partial).toContain("Teh results is good.");
    expect(partial).toContain("We have shown X.");
    expect(applyHunks(original, hunks, hunks.map((h) => h.id))).toBe(proposed);
    expect(applyHunks(original, hunks, [])).toBe(original);
  });

  it("refuses to apply a hunk when the file changed underneath it", () => {
    const hunks = computeHunks(original, proposed);
    const edited = original.replace("Teh results is good.", "Something else entirely.");
    expect(() => applyHunks(edited, hunks, [hunks[0].id])).toThrow(StaleHunkError);
  });
});

// ─────────────────────────── 1-click import ───────────────────────────

describe("Prism / Overleaf ZIP importer", () => {
  it("detects the main file, bibliography and assets and keeps the folder structure", async () => {
    const result = await importZip(await sampleZip());
    expect(result.engine).toBe("latex");
    expect(result.mainFile).toBe("main.tex");
    expect(result.bibFiles).toEqual(["references.bib"]);
    const paths = result.files.map((f) => f.path).sort();
    expect(paths).toEqual(["figures/overview.png", "main.tex", "references.bib", "sections/method.tex"]);
    expect(result.files.find((f) => f.path === "figures/overview.png")?.data).toBeInstanceOf(Uint8Array);
    expect(result.title).toMatch(/Sparse Routing/);
    // macOS junk and build artefacts are dropped
    expect(paths.some((p) => p.includes("__MACOSX") || p.endsWith(".DS_Store") || p.endsWith(".aux"))).toBe(false);
  });

  it("rejects archives without any LaTeX or Typst source", async () => {
    const zip = new JSZip();
    zip.file("notes.txt", "hello");
    await expect(importZip(await zip.generateAsync({ type: "uint8array" }))).rejects.toThrow(ImportError);
  });

  it("rejects path traversal entries", async () => {
    const zip = new JSZip();
    zip.file("main.tex", "\\documentclass{article}\\begin{document}x\\end{document}");
    zip.file("../evil.tex", "x");
    const res = await importZip(await zip.generateAsync({ type: "uint8array" })).catch((e: Error) => e);
    if (res instanceof Error) expect(res).toBeInstanceOf(ImportError);
    else expect(res.files.every((f) => !f.path.includes(".."))).toBe(true);
  });
});

// ─────────────────────── venue switch + compliance ───────────────────────

describe("auto-format arXiv → IEEE two-column", () => {
  const files = sampleFiles();
  const ieee = requireVenue("ieee");

  it("rebuilds the preamble with IEEEtran while keeping the paper's content", () => {
    const out = autoFormatLatex(files.get("main.tex")!, ieee, false);
    expect(out.main).toMatch(/\\documentclass\[conference\]\{IEEEtran\}/);
    expect(out.main).not.toMatch(/\\usepackage\[margin=1in\]\{geometry\}/);
    expect(out.main).toContain("Sparse Routing Improves Long-Context Retrieval");
    expect(out.main).toContain("Ada Lovelace");
    expect(out.main).toContain("\\input{sections/method}");
    expect(out.main).toContain("Table~\\ref{tab:results}");
    expect(out.main).toMatch(/\\bibliographystyle\{IEEEtranN?\}/);
    // multi-line \author{...\and ...} blocks must not leak into the new preamble
    expect(out.main.split("\\begin{document}")[0]).not.toMatch(/\\and|Alan Turing/);
    // numeric venue: natbib is not needed once \citet/\citep are converted
    expect(out.main).not.toMatch(/\\usepackage(\[[^\]]*\])?\{natbib\}/);
    // natbib commands are converted for IEEE's numeric \cite
    expect(out.main).toContain("\\cite{vaswani2017attention}");
    expect(out.main).not.toMatch(/\\citep\{/);
  });

  it("passes IEEE layout checks after formatting", () => {
    const out = autoFormatLatex(files.get("main.tex")!, ieee, false);
    const formatted = new Map(files);
    formatted.set("main.tex", out.main);
    for (const [path, content] of Object.entries(out.extraFiles)) formatted.set(path, content);
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files: formatted }, ieee, { blindMode: false, compile: compileStats(5) });
    expect(statusOf(result, "layout.columns")).not.toBe("fail");
    expect(statusOf(result, "length.total-pages")).toBe("pass");
    expect(result.checks.filter((c) => c.status === "fail").map((c) => c.id)).toEqual([]);
  });

  it("converts author-year citations for numeric venues", () => {
    const { text, converted } = convertCitations("as shown by \\citet{a} and \\citep[p.~3]{b,c}", ieee);
    expect(converted).toBe(2);
    expect(text).not.toMatch(/\\cite[tp]/);
  });
});

describe("compliance checker catches desk-reject violations", () => {
  const files = sampleFiles();

  it("flags an IEEE paper that exceeds the 8-page limit", () => {
    const ieee = requireVenue("ieee");
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files }, ieee, { blindMode: false, compile: compileStats(11) });
    expect(statusOf(result, "length.total-pages")).toBe("fail");
    expect(result.verdict).toBe("fail");
  });

  it("flags author names, acknowledgments and self-references under double-blind review", () => {
    const neurips = requireVenue("neurips");
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files }, neurips, { blindMode: true, compile: compileStats(6) });
    expect(statusOf(result, "anonymity.authors")).toBe("fail");
    expect(["fail", "warning"]).toContain(statusOf(result, "anonymity.acknowledgments"));
    expect(["fail", "warning"]).toContain(statusOf(result, "anonymity.self-reference"));
    expect(["fail", "warning"]).toContain(statusOf(result, "anonymity.emails"));
    const authors = result.checks.find((c) => c.id === "anonymity.authors")!;
    expect(authors.locations?.[0]).toMatchObject({ file: "main.tex" });
  });

  it("anonymized auto-format clears the author violation", () => {
    const neurips = requireVenue("neurips");
    const out = autoFormatLatex(files.get("main.tex")!, neurips, true);
    const formatted = new Map(files);
    formatted.set("main.tex", out.main);
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files: formatted }, neurips, { blindMode: true });
    expect(statusOf(result, "anonymity.authors")).not.toBe("fail");
    expect(out.main).not.toContain("Ada Lovelace");
  });

  it("flags citations that are not in the bibliography", () => {
    const arxiv = requireVenue("arxiv");
    const broken = new Map(files);
    broken.set("sections/method.tex", files.get("sections/method.tex")! + "\nSee \\citep{madeup2025ghost}.\n");
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files: broken }, arxiv, { blindMode: false });
    const missing = result.checks.find((c) => c.id === "references.missing-citations")!;
    expect(missing.status).toBe("fail");
    expect(missing.message).toContain("madeup2025ghost");
  });
});

// ─────────────────────────── data tools ───────────────────────────

describe("CSV/JSON → tables and charts", () => {
  const csv = "model,accuracy,f1\nBaseline,0.84,0.80\nOurs,0.91,0.88\nAblation,0.87,0.85\n";

  it("parses CSV and JSON", () => {
    expect(parseData(csv).rows).toHaveLength(3);
    const json = parseData(JSON.stringify([{ model: "A", acc: 1 }, { model: "B", acc: 2 }]));
    expect(json.columns).toEqual(["model", "acc"]);
  });

  it("builds a booktabs LaTeX table that bolds the best value", () => {
    const tex = tableToLatex(parseData(csv), { caption: "Results", label: "tab:res", highlight: "max" });
    expect(tex).toContain("\\toprule");
    expect(tex).toContain("\\textbf{0.91}");
    expect(tex).toContain("\\label{tab:res}");
  });

  it("builds a Typst table", () => {
    expect(tableToTypst(parseData(csv), { caption: "Results" })).toMatch(/#figure\(/);
  });

  it("builds pgfplots and self-contained SVG charts", () => {
    const t = parseData(csv);
    expect(chartToPgfplots(t, { kind: "bar" })).toContain("\\begin{axis}");
    const svg = chartToSvg(t, { kind: "line" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/<script/i);
  });

  it("adds missing packages to the preamble exactly once", () => {
    const main = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nx\n\\end{document}\n";
    const res = ensureLatexPackages(main, [{ name: "booktabs" }, { name: "amsmath" }]);
    expect(res?.added).toEqual(["booktabs"]);
    expect(ensureLatexPackages(res!.text, [{ name: "booktabs" }])?.added ?? []).toEqual([]);
  });
});

// ─────────────────────────── AI disclosure ───────────────────────────

describe("AI disclosure statement", () => {
  const entries: AuditEntry[] = [
    { actionType: "grammar", section: "Introduction", provider: "anthropic", model: "claude-opus-5-5", accepted: true, hunksAccepted: 3, createdAt: new Date() },
    { actionType: "draft", section: "Related Work", provider: "anthropic", model: "claude-opus-5-5", accepted: false, hunksAccepted: 0, createdAt: new Date() },
    { actionType: "review", provider: "anthropic", model: "claude-opus-5-5", accepted: true, hunksAccepted: 0, createdAt: new Date() },
    { actionType: "autoformat", provider: "paperforge", model: "deterministic", accepted: true, hunksAccepted: 4, createdAt: new Date() },
  ];

  it("counts only accepted generative edits", () => {
    const s = summarizeAudit(entries);
    expect(s.acceptedEdits).toBe(1);
    expect(s.reviewedOnly).toBe(1);
    expect(s.tools.join(" ")).toMatch(/claude-opus-5-5|Claude|anthropic/i);
  });

  it("writes publisher-specific wording", () => {
    const elsevier = generateDisclosure(requireVenue("elsevier"), entries);
    expect(elsevier.aiUsed).toBe(true);
    expect(elsevier.heading).toMatch(/generative AI/i);
    const ieee = generateDisclosure(requireVenue("ieee"), entries);
    expect(ieee.publisher).toBe("ieee");
    expect(disclosureMarkup(ieee, "latex")).toMatch(/\\section\*|\\subsection\*/);
  });

  it("states that no AI was used when the log is empty", () => {
    expect(generateDisclosure(requireVenue("acm-sigconf"), []).aiUsed).toBe(false);
  });
});

// ─────────────────────────── custom rule builder ───────────────────────────

describe("custom rulebook from a call for papers", () => {
  const cfp = `Submissions must be in PDF, formatted in A4 two-column format using 10-point Times font.
  Papers must not exceed 8 pages, excluding references. The abstract should be at most 200 words.
  Reviewing is double-blind: submissions must be anonymized. Papers must include a Limitations section.
  Authors must disclose any use of generative AI tools in the acknowledgments.`;

  it("extracts limits, layout and anonymity with evidence", () => {
    const { rulebook, rules } = extractRulesFromText(cfp, { baseVenueId: "acm-sigconf", name: "Workshop 2027" });
    expect(rulebook.name).toBe("Workshop 2027");
    expect(rulebook.limits.mainPagesMax ?? rulebook.limits.totalPagesMax).toBe(8);
    expect(rulebook.limits.excludeReferences).toBe(true);
    expect(rulebook.limits.abstractWordsMax).toBe(200);
    expect(rulebook.blindReview).toBe("double");
    expect(rulebook.page.size).toBe("a4");
    expect(rulebook.page.columns).toBe(2);
    expect(rulebook.font.sizePt).toBe(10);
    expect(rulebook.requiredSections.some((s) => s.id === "limitations")).toBe(true);
    expect(rules.every((r) => r.evidence.length > 0)).toBe(true);
  });
});

// ─────────────────────────── exports ───────────────────────────

describe("exports", () => {
  it("builds a valid .docx from the LaTeX source", async () => {
    const doc = latexManuscript(sampleFiles(), "main.tex", false);
    expect(doc.title).toMatch(/Sparse Routing/);
    expect(doc.bib.size).toBe(3);
    const bytes = await buildDocx(doc, { rulebook: requireVenue("ieee"), images: new Map([["figures/overview.png", TINY_PNG]]) });
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Sparse Routing");
    expect(xml).toContain("Deep Residual Learning");
  });

  it("builds a Compliance Certificate PDF", async () => {
    const files = sampleFiles();
    const { result } = checkCompliance({ engine: "latex", main: "main.tex", files }, requireVenue("arxiv"), { blindMode: false, compile: compileStats(4) });
    const pdf = await buildCertificate({
      appName: "PaperForge",
      appUrl: "http://localhost:3000",
      reportId: "test-report",
      projectTitle: "Sparse Routing — “quoted” title",
      result,
      sourceSha256: "a".repeat(64),
      ai: { acceptedEdits: 2, tools: ["grammar"], disclosurePresent: false },
    });
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
  });
});
