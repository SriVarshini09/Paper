import type { Rulebook } from "@/lib/venues/types";
import { ANON_SAFE_HOST_RE, type CompileSummary, type DocModel, type Loc, type PdfStats } from "./model";

export type CheckStatus = "pass" | "warning" | "fail" | "info";
export type CheckCategory = "layout" | "length" | "structure" | "anonymity" | "references" | "compile" | "venue" | "ai";

export interface CheckResult {
  id: string;
  category: CheckCategory;
  label: string;
  status: CheckStatus;
  message: string;
  /** 3 = desk-reject risk, 2 = important, 1 = minor */
  weight: 1 | 2 | 3;
  locations?: Loc[];
  measured?: string | number;
  expected?: string | number;
  /** Suggested remedy surfaced as a 1-click action in the UI. */
  fix?: "auto-format" | "enable-blind" | "ai-fix" | "literature" | "add-section" | "disclosure" | "manual";
  estimated?: boolean;
}

export interface ComplianceResult {
  venueId: string;
  venueName: string;
  score: number;
  verdict: "pass" | "warning" | "fail";
  counts: Record<CheckStatus, number>;
  checks: CheckResult[];
  generatedAt: string;
  basedOnCompile: boolean;
}

export interface ComplianceInput {
  model: DocModel;
  rulebook: Rulebook;
  blindMode: boolean;
  compile?: CompileSummary | null;
  /** Number of accepted AI edits recorded in the audit log. */
  acceptedAiEdits?: number;
}

const PAGE_SIZES_PT = { letter: [612, 792], a4: [595.28, 841.89] } as const;

function pdfPaper(stats: PdfStats): "letter" | "a4" | "other" {
  const w = Math.min(stats.pageWidth, stats.pageHeight);
  const h = Math.max(stats.pageWidth, stats.pageHeight);
  for (const [name, [pw, ph]] of Object.entries(PAGE_SIZES_PT)) {
    if (Math.abs(w - pw) < 4 && Math.abs(h - ph) < 4) return name as "letter" | "a4";
  }
  return "other";
}

const NON_TEXT_FONT = /^(CMMI|CMSY|CMEX|MSBM|MSAM|CMBSY|Symbol|ZapfDingbats|txsy|txex|NewTXMI|NewTXSY|NewTXBMI|STIXMath|LibertinusMath|LibertineMathMI|LMMath|Latin ?Modern ?Math|rsfs|EUFM|EUSM|wasy|stmary|Dingbat|Wingdings|Font ?Awesome|MnSymbol|esint|Asana|TeXGyre\w*Math|CambriaMath|Cambria Math)/i;
const MONO_FONT = /(Courier|Mono|CMTT|SFTT|Inconsolata|Consolas|Menlo|zi4|LMMono|SourceCodePro|txtt|NewTXTT|BeraSansMono|lmtt)/i;

export function canonicalPdfFont(base: string): string | undefined {
  const name = base.replace(/^[A-Z]{6}\+/, "");
  if (NON_TEXT_FONT.test(name) || MONO_FONT.test(name)) return undefined;
  if (/Times|NimbusRom|Termes|TeXGyreTermes|STIXTwoText|STIX-|NewTX|TXR|ptmr|utm/i.test(name)) return "times";
  if (/Libertinus/i.test(name)) return "libertinus";
  if (/LinLibertine|Libertine/i.test(name)) return "libertine";
  if (/^LMRoman|LMSans|lmr/i.test(name)) return "latin modern";
  if (/^(CMR|CMBX|CMTI|CMSL|CMCSC|CMSS|SFRM|SFBX|SFTI|SFSL|SFCC|SFSS|CMU)/i.test(name) || /NewCM|NewComputerModern/i.test(name)) return "computer modern";
  if (/Calibri|Carlito/i.test(name)) return "calibri";
  if (/Arial|LiberationSans|Arimo/i.test(name)) return "arial";
  if (/Helvetica|NimbusSan|TeXGyreHeros|phvr/i.test(name)) return "helvetica";
  if (/Georgia|Gelasio/i.test(name)) return "georgia";
  if (/Palatino|Palladio|Pagella|ppl|URWPalladio/i.test(name)) return "palatino";
  if (/Charter|XCharter|bch/i.test(name)) return "charter";
  if (/DejaVuSerif/i.test(name)) return "dejavu serif";
  return name.split(/[-,]/)[0].toLowerCase();
}

function familyMatches(found: string, accepted: string[]): boolean {
  const alias: Record<string, string[]> = {
    libertine: ["libertinus"],
    libertinus: ["libertine"],
    "computer modern": ["latin modern"],
    "latin modern": ["computer modern"],
    arial: ["helvetica"],
    helvetica: ["arial"],
  };
  return accepted.includes(found) || (alias[found] ?? []).some((a) => accepted.includes(a));
}

function sectionPresent(model: DocModel, aliases: string[], id: string): boolean {
  if (id === "abstract") return Boolean(model.abstract && model.abstract.words > 0);
  if (id === "references") return Boolean(model.references) || model.citations.length > 0 && model.bibKeys.size > 0;
  if (id === "keywords") return model.keywords.length > 0;
  if (id === "acknowledgments") return Boolean(model.acknowledgments);
  const titles = model.sections.map((s) => s.title.toLowerCase());
  return aliases.some((a) => titles.some((t) => t.includes(a.toLowerCase())));
}

function fmt(n: number, digits = 2) {
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

function isAnonymousName(name: string) {
  return /anonymous|anon\.?|blind|redacted|author\s*names?\s*hidden|^\s*$/i.test(name);
}

export function runCompliance({ model, rulebook, blindMode, compile, acceptedAiEdits = 0 }: ComplianceInput): ComplianceResult {
  const checks: CheckResult[] = [];
  const add = (c: CheckResult) => checks.push(c);
  const stats = compile?.ok || compile?.stats ? compile?.stats : undefined;
  const L = model.layout;

  // ── Layout ──
  {
    const expected = rulebook.page.size;
    const measured = stats ? pdfPaper(stats) : L.paper;
    const source = stats ? `compiled PDF (${fmt(stats.pageWidth, 0)}×${fmt(stats.pageHeight, 0)} pt)` : L.paperSource;
    add({
      id: "layout.paper-size",
      category: "layout",
      label: "Paper size",
      weight: 3,
      expected: expected === "letter" ? "US Letter" : "A4",
      measured: measured ? (measured === "letter" ? "US Letter" : measured === "a4" ? "A4" : "non-standard") : "unknown",
      status: !measured ? "warning" : measured === expected ? "pass" : "fail",
      message: !measured
        ? "Could not determine the paper size. Compile the paper to verify."
        : measured === expected
          ? `Paper size is ${expected === "letter" ? "US Letter" : "A4"} (${source}).`
          : `Paper size is ${measured === "letter" ? "US Letter" : measured === "a4" ? "A4" : "non-standard"} (${source}) but ${rulebook.shortName} requires ${expected === "letter" ? "US Letter" : "A4"}.`,
      fix: measured && measured !== expected ? "auto-format" : undefined,
      estimated: !stats,
    });
  }
  if (rulebook.page.marginsIn) {
    const exp = rulebook.page.marginsIn;
    const tol = rulebook.page.marginToleranceIn;
    const m = L.margins;
    if (m && Object.values(m).some((v) => v !== undefined)) {
      const bad = (["top", "bottom", "left", "right"] as const).filter((s) => m[s] !== undefined && Math.abs(m[s]! - exp[s]) > tol);
      add({
        id: "layout.margins",
        category: "layout",
        label: "Margins",
        weight: 2,
        status: bad.length ? "fail" : "pass",
        expected: `${exp.top}/${exp.bottom}/${exp.left}/${exp.right} in (T/B/L/R)`,
        measured: (["top", "bottom", "left", "right"] as const).map((s) => (m[s] !== undefined ? fmt(m[s]!) : "?")).join("/") + " in",
        message: bad.length
          ? `Margins differ from the venue requirement on: ${bad.join(", ")} (set via ${L.marginSource}).`
          : `Margins match ${rulebook.shortName} (${L.marginSource}).`,
        fix: bad.length ? "auto-format" : undefined,
      });
    } else {
      const classControlled = L.documentClass && ["IEEEtran", "acmart", "llncs"].includes(L.documentClass) && rulebook.latex.documentclass === L.documentClass;
      add({
        id: "layout.margins",
        category: "layout",
        label: "Margins",
        weight: 2,
        status: classControlled ? "pass" : "warning",
        message: classControlled
          ? `Margins are controlled by the official ${L.documentClass} class.`
          : "Margins are not set explicitly; the class default may not match the venue. Use Auto-Format or set them with the geometry package.",
        fix: classControlled ? undefined : "auto-format",
      });
    }
  }
  {
    const accepted = rulebook.font.families;
    if (stats && stats.fonts.length) {
      const counts = new Map<string, number>();
      for (const f of stats.fonts) {
        const c = canonicalPdfFont(f);
        if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
      }
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const top = ranked[0]?.[0];
      const anyAccepted = ranked.some(([f]) => familyMatches(f, accepted));
      add({
        id: "layout.font-family",
        category: "layout",
        label: "Body font",
        weight: 2,
        expected: accepted.join(" / "),
        measured: ranked.map(([f]) => f).join(", ") || "none detected",
        status: !top ? "warning" : familyMatches(top, accepted) ? "pass" : anyAccepted ? "warning" : "fail",
        message: !top
          ? "No text fonts detected in the PDF."
          : familyMatches(top, accepted)
            ? `Embedded text fonts use ${top}.`
            : `The dominant embedded font is ${top}; ${rulebook.shortName} expects ${accepted.join(" or ")}.`,
        fix: top && !familyMatches(top, accepted) ? "auto-format" : undefined,
      });
    } else if (L.fontFamily) {
      const ok = familyMatches(L.fontFamily, accepted);
      add({
        id: "layout.font-family",
        category: "layout",
        label: "Body font",
        weight: 2,
        expected: accepted.join(" / "),
        measured: L.fontFamily,
        status: ok ? "pass" : "fail",
        message: ok ? `Font is ${L.fontFamily} (${L.fontSource}).` : `Font is ${L.fontFamily} (${L.fontSource}); ${rulebook.shortName} expects ${accepted.join(" or ")}.`,
        fix: ok ? undefined : "auto-format",
        estimated: true,
      });
    }
  }
  if (L.fontSizePt !== undefined) {
    const diff = Math.abs(L.fontSizePt - rulebook.font.sizePt);
    const ok = diff <= rulebook.font.sizeTolerancePt;
    add({
      id: "layout.font-size",
      category: "layout",
      label: "Font size",
      weight: 2,
      expected: `${rulebook.font.sizePt}pt`,
      measured: `${L.fontSizePt}pt`,
      status: ok ? "pass" : "fail",
      message: ok ? `Body text is ${L.fontSizePt}pt.` : `Body text is ${L.fontSizePt}pt; ${rulebook.shortName} requires ${rulebook.font.sizePt}pt.`,
      fix: ok ? undefined : "auto-format",
    });
  }
  if (L.columns) {
    const allowed = rulebook.page.allowedColumns ?? [rulebook.page.columns];
    const ok = allowed.includes(L.columns);
    add({
      id: "layout.columns",
      category: "layout",
      label: "Column layout",
      weight: 2,
      expected: allowed.map((c) => `${c}-column`).join(" or "),
      measured: `${L.columns}-column`,
      status: ok ? "pass" : "fail",
      message: ok ? `${L.columns}-column layout.` : `Document is ${L.columns}-column; ${rulebook.shortName} uses ${allowed.join(" or ")}-column layout.`,
      fix: ok ? undefined : "auto-format",
    });
  }
  if (rulebook.font.lineSpacing) {
    const exp = rulebook.font.lineSpacing;
    const got = L.lineSpacing ?? 1;
    const ok = Math.abs(got - exp) < 0.26;
    add({
      id: "layout.line-spacing",
      category: "layout",
      label: "Line spacing",
      weight: 2,
      expected: exp === 2 ? "double" : `${exp}×`,
      measured: got === 2 ? "double" : got === 1 ? "single" : `${got}×`,
      status: ok ? "pass" : "fail",
      message: ok ? "Line spacing matches the style guide." : `Line spacing is ${got === 1 ? "single" : got + "×"}; ${rulebook.shortName} requires ${exp === 2 ? "double" : exp + "×"} spacing.`,
      fix: ok ? undefined : "auto-format",
    });
  }

  // ── Length ──
  const lim = rulebook.limits;
  if (lim.abstractWordsMax) {
    const words = model.abstract?.words ?? 0;
    add({
      id: "length.abstract",
      category: "length",
      label: "Abstract length",
      weight: 2,
      expected: `≤ ${lim.abstractWordsMax} words`,
      measured: `${words} words`,
      status: !model.abstract ? "warning" : words <= lim.abstractWordsMax ? "pass" : "fail",
      message: !model.abstract
        ? "No abstract found."
        : words <= lim.abstractWordsMax
          ? `Abstract has ${words} of ${lim.abstractWordsMax} allowed words.`
          : `Abstract has ${words} words — ${words - lim.abstractWordsMax} over the ${lim.abstractWordsMax}-word limit.`,
      locations: model.abstract ? [{ file: model.abstract.file, line: model.abstract.line }] : undefined,
      fix: words > (lim.abstractWordsMax ?? Infinity) ? "ai-fix" : undefined,
    });
  }
  if (lim.mainPagesMax || lim.totalPagesMax) {
    let mainPages: number;
    let totalPages: number;
    let estimated = false;
    if (stats) {
      totalPages = stats.pages;
      // Content before a cut = full pages before it + the fraction of the cut page above the heading.
      const cuts: number[] = [];
      if (lim.excludeReferences && stats.referencesStartPage) cuts.push(stats.referencesStartPage - 1 + (stats.referencesStartFraction ?? 1));
      if (lim.excludeAppendix && stats.appendixStartPage) cuts.push(stats.appendixStartPage - 1 + (stats.appendixStartFraction ?? 1));
      mainPages = cuts.length ? Math.min(...cuts) : totalPages;
    } else {
      estimated = true;
      const floatsPages = model.floats.length * (rulebook.page.columns === 2 ? 0.15 : 0.3);
      mainPages = model.mainWords / rulebook.wordsPerPage + floatsPages + 0.3;
      totalPages = mainPages + (model.citations.length ? Math.max(0.5, new Set(model.citations.map((c) => c.key)).size / 25) : 0);
    }
    if (lim.mainPagesMax) {
      const over = mainPages - lim.mainPagesMax;
      add({
        id: "length.main-pages",
        category: "length",
        label: "Main-body page limit",
        weight: 3,
        expected: `≤ ${lim.mainPagesMax} pages${lim.excludeReferences ? " (excl. references" + (lim.excludeAppendix ? " & appendix)" : ")") : ""}`,
        measured: `${fmt(mainPages, 1)} pages${estimated ? " (estimated)" : ""}`,
        status: over > 0.02 ? "fail" : over > -0.25 && estimated ? "warning" : "pass",
        message:
          over > 0.02
            ? `Main body runs ${fmt(mainPages, 1)} pages — over the ${lim.mainPagesMax}-page limit${estimated ? " (estimate; compile for an exact count)" : ""}.`
            : `Main body is ${fmt(mainPages, 1)} of ${lim.mainPagesMax} pages${estimated ? " (estimated from word count)" : ""}.`,
        estimated,
        fix: over > 0.02 ? "ai-fix" : undefined,
      });
    }
    if (lim.totalPagesMax) {
      const ok = totalPages <= lim.totalPagesMax + 0.02;
      add({
        id: "length.total-pages",
        category: "length",
        label: "Total page limit",
        weight: 3,
        expected: `≤ ${lim.totalPagesMax} pages`,
        measured: `${fmt(totalPages, 1)} pages${estimated ? " (estimated)" : ""}`,
        status: ok ? "pass" : "fail",
        message: ok ? `${fmt(totalPages, 1)} of ${lim.totalPagesMax} pages used.` : `Paper is ${fmt(totalPages, 1)} pages; the limit is ${lim.totalPagesMax}.`,
        estimated,
      });
    }
  }
  if (lim.mainWordsMax) {
    const ok = model.mainWords <= lim.mainWordsMax;
    add({
      id: "length.main-words",
      category: "length",
      label: "Main-text word limit",
      weight: 3,
      expected: `≤ ${lim.mainWordsMax} words`,
      measured: `${model.mainWords} words`,
      status: ok ? "pass" : "fail",
      message: ok ? `Main text has ${model.mainWords} of ${lim.mainWordsMax} words.` : `Main text has ${model.mainWords} words — ${model.mainWords - lim.mainWordsMax} over the limit.`,
      fix: ok ? undefined : "ai-fix",
    });
  }
  const figs = model.floats.filter((f) => f.kind === "figure").length;
  const tabs = model.floats.filter((f) => f.kind === "table").length;
  if (lim.figuresMax !== undefined) {
    add({ id: "length.figures", category: "length", label: "Figure count", weight: 2, expected: `≤ ${lim.figuresMax}`, measured: figs, status: figs <= lim.figuresMax ? "pass" : "fail", message: `${figs} figure(s); limit ${lim.figuresMax}.` });
  }
  if (lim.tablesMax !== undefined) {
    add({ id: "length.tables", category: "length", label: "Table count", weight: 2, expected: `≤ ${lim.tablesMax}`, measured: tabs, status: tabs <= lim.tablesMax ? "pass" : "fail", message: `${tabs} table(s); limit ${lim.tablesMax}.` });
  }
  if (lim.displayItemsMax !== undefined) {
    const n = figs + tabs;
    add({ id: "length.display-items", category: "length", label: "Display items", weight: 2, expected: `≤ ${lim.displayItemsMax}`, measured: n, status: n <= lim.displayItemsMax ? "pass" : "fail", message: `${n} display item(s) (figures + tables); limit ${lim.displayItemsMax}.` });
  }
  if (lim.referencesMax) {
    const n = new Set(model.citations.filter((c) => c.command !== "nocite").map((c) => c.key)).size;
    add({ id: "length.references", category: "length", label: "Reference count", weight: 1, expected: `≤ ${lim.referencesMax}`, measured: n, status: n <= lim.referencesMax ? "pass" : "fail", message: `${n} cited reference(s); limit ${lim.referencesMax}.` });
  }

  // ── Structure ──
  for (const rule of rulebook.requiredSections) {
    const ok = sectionPresent(model, rule.aliases, rule.id);
    add({
      id: `structure.section.${rule.id}`,
      category: "structure",
      label: `${rule.label} section`,
      weight: rule.level === "required" ? 3 : 1,
      status: ok ? "pass" : rule.level === "required" ? "fail" : "warning",
      message: ok ? `${rule.label} present.` : `${rule.level === "required" ? "Required" : "Recommended"} section “${rule.label}” not found (looked for headings containing: ${rule.aliases.join(", ")}).`,
      fix: ok ? undefined : "add-section",
    });
  }
  if (rulebook.extras.keywordsRequired || lim.keywordsMin || lim.keywordsMax) {
    const n = model.keywords.length;
    const min = lim.keywordsMin ?? (rulebook.extras.keywordsRequired ? 1 : 0);
    const max = lim.keywordsMax ?? Infinity;
    const ok = n >= min && n <= max;
    add({
      id: "structure.keywords",
      category: "structure",
      label: "Keywords",
      weight: 1,
      expected: Number.isFinite(max) ? `${min}–${max}` : `≥ ${min}`,
      measured: n,
      status: ok ? "pass" : "warning",
      message: ok ? `${n} keyword(s).` : `${n} keyword(s) provided; expected ${Number.isFinite(max) ? `${min}–${max}` : `at least ${min}`}.`,
    });
  }

  // ── Anonymity ──
  const venueBlind = rulebook.blindReview === "double";
  if (venueBlind && !blindMode) {
    add({
      id: "anonymity.mode",
      category: "anonymity",
      label: "Double-blind mode",
      weight: 2,
      status: "warning",
      message: `${rulebook.shortName} uses double-blind review. Turn on Blind Mode before exporting the submission version.`,
      fix: "enable-blind",
    });
  }
  if (blindMode) {
    const named = model.authors.filter((a) => !isAnonymousName(a.name));
    const anonByClass = L.classAnonymizes;
    add({
      id: "anonymity.authors",
      category: "anonymity",
      label: "Author names hidden",
      weight: 3,
      status: named.length === 0 || anonByClass ? "pass" : "fail",
      message:
        named.length === 0
          ? "No identifying author names in the manuscript."
          : anonByClass
            ? "Author names are present in the source but hidden by the class/style in review mode."
            : `Author names are visible: ${named.map((a) => a.name).slice(0, 4).join(", ")}${named.length > 4 ? "…" : ""}.`,
      locations: named.length && !anonByClass && model.authorBlock ? [{ file: model.authorBlock.file, line: model.authorBlock.line }] : undefined,
      fix: named.length && !anonByClass ? "auto-format" : undefined,
    });
    const emails = model.emails.filter((e) => !/anonymous|example\.(com|org)/i.test(e.value));
    add({
      id: "anonymity.emails",
      category: "anonymity",
      label: "No author emails",
      weight: 3,
      status: emails.length && !(anonByClass && emails.every((e) => model.authorBlock && e.line <= model.authorBlock.line + 20)) ? "fail" : "pass",
      message: emails.length ? `Found ${emails.length} email address(es): ${emails.slice(0, 3).map((e) => e.value).join(", ")}.` : "No email addresses found.",
      locations: emails.map(({ file, line }) => ({ file, line })),
      fix: emails.length ? "manual" : undefined,
    });
    const urls = model.urls.filter((u) => !ANON_SAFE_HOST_RE.test(u.value));
    add({
      id: "anonymity.links",
      category: "anonymity",
      label: "No identifying code links",
      weight: 3,
      status: urls.length ? "fail" : "pass",
      message: urls.length
        ? `Links may reveal your identity: ${urls.slice(0, 3).map((u) => u.value).join(", ")}. Use an anonymised mirror (e.g. anonymous.4open.science) for review.`
        : "No GitHub/GitLab/Hugging Face links that reveal authorship.",
      locations: urls.map(({ file, line }) => ({ file, line })),
      fix: urls.length ? "manual" : undefined,
    });
    const ack = model.acknowledgments;
    add({
      id: "anonymity.acknowledgments",
      category: "anonymity",
      label: "Acknowledgments removed",
      weight: 2,
      status: ack && ack.value.length > 3 ? "fail" : "pass",
      message: ack && ack.value.length > 3 ? "Acknowledgments (funding, colleagues, institutions) can identify you — remove them for review." : "No acknowledgments in the review version.",
      locations: ack ? [{ file: ack.file, line: ack.line }] : undefined,
      fix: ack ? "auto-format" : undefined,
    });
    if (model.pdfMetadataAuthor) {
      add({
        id: "anonymity.pdf-metadata",
        category: "anonymity",
        label: "PDF metadata anonymised",
        weight: 2,
        status: isAnonymousName(model.pdfMetadataAuthor.value) ? "pass" : "fail",
        message: `PDF author metadata is set to “${model.pdfMetadataAuthor.value}”.`,
        locations: [{ file: model.pdfMetadataAuthor.file, line: model.pdfMetadataAuthor.line }],
        fix: "manual",
      });
    }
    add({
      id: "anonymity.self-reference",
      category: "anonymity",
      label: "No self-identifying phrasing",
      weight: 2,
      status: model.selfIdentifying.length ? "warning" : "pass",
      message: model.selfIdentifying.length
        ? `Phrases like “${model.selfIdentifying[0].value}” can de-anonymise you. Refer to your prior work in the third person.`
        : "No first-person references to prior work detected.",
      locations: model.selfIdentifying.map(({ file, line }) => ({ file, line })),
      fix: model.selfIdentifying.length ? "ai-fix" : undefined,
    });
  }

  // ── References & cross-references ──
  const undefinedCites = model.citations.filter((c) => !model.bibKeys.has(c.key));
  add({
    id: "references.missing-citations",
    category: "references",
    label: "All citations resolve",
    weight: 3,
    status: undefinedCites.length || model.bibFilesMissing.length ? "fail" : "pass",
    message: model.bibFilesMissing.length
      ? `Bibliography file(s) not found: ${model.bibFilesMissing.join(", ")}.`
      : undefinedCites.length
        ? `${new Set(undefinedCites.map((c) => c.key)).size} cited key(s) are not in the bibliography: ${[...new Set(undefinedCites.map((c) => c.key))].slice(0, 6).join(", ")}.`
        : `${new Set(model.citations.map((c) => c.key)).size} citation key(s), all defined.`,
    locations: undefinedCites.map(({ file, line }) => ({ file, line })),
    fix: undefinedCites.length ? "literature" : undefined,
  });
  if (model.citations.length === 0) {
    add({ id: "references.none", category: "references", label: "Cites prior work", weight: 2, status: "warning", message: "The manuscript does not cite any references yet." , fix: "literature" });
  }
  const labelKeys = new Set(model.labels.map((l) => l.key));
  const brokenRefs = model.refs.filter((r) => !labelKeys.has(r.key));
  add({
    id: "references.cross-refs",
    category: "references",
    label: "Cross-references resolve",
    weight: 2,
    status: brokenRefs.length ? "fail" : "pass",
    message: brokenRefs.length ? `${brokenRefs.length} reference(s) point to undefined labels: ${[...new Set(brokenRefs.map((r) => r.key))].slice(0, 6).join(", ")}.` : "All \\ref / @label cross-references resolve.",
    locations: brokenRefs.map(({ file, line }) => ({ file, line })),
  });
  const referenced = new Set(model.refs.map((r) => r.key));
  const unreferenced = model.floats.filter((f) => !f.label || !referenced.has(f.label));
  add({
    id: "references.unreferenced-floats",
    category: "references",
    label: "Figures & tables referenced in text",
    weight: 1,
    status: unreferenced.length ? "warning" : "pass",
    message: unreferenced.length
      ? `${unreferenced.length} figure/table(s) are never referenced in the text${unreferenced.some((f) => !f.label) ? " (some have no label)" : ""}.`
      : model.floats.length
        ? "Every figure and table is referenced in the text."
        : "No figures or tables.",
    locations: unreferenced.map(({ file, line }) => ({ file, line })),
  });
  const uncaptioned = model.floats.filter((f) => !f.hasCaption);
  if (uncaptioned.length) {
    add({ id: "references.captions", category: "references", label: "Floats have captions", weight: 1, status: "warning", message: `${uncaptioned.length} figure/table(s) have no caption.`, locations: uncaptioned.map(({ file, line }) => ({ file, line })) });
  }
  if (model.missingInputs.length) {
    add({ id: "references.missing-inputs", category: "references", label: "Included files exist", weight: 3, status: "fail", message: `Missing \\input/\\include file(s): ${model.missingInputs.map((m) => m.name).join(", ")}.`, locations: model.missingInputs.map((m) => m.from) });
  }

  // ── Compile ──
  if (!compile) {
    add({ id: "compile.status", category: "compile", label: "Compiles cleanly", weight: 3, status: "info", message: "Not compiled yet — compile to verify page count, fonts and warnings." });
  } else {
    const errors = compile.diagnostics.filter((d) => d.severity === "error");
    const warnings = compile.diagnostics.filter((d) => d.severity === "warning");
    add({
      id: "compile.status",
      category: "compile",
      label: "Compiles cleanly",
      weight: 3,
      status: !compile.ok || errors.length ? "fail" : warnings.length ? "warning" : "pass",
      message: !compile.ok || errors.length
        ? `Compilation reported ${errors.length || 1} error(s): ${errors[0]?.message ?? "no PDF produced"}.`
        : warnings.length
          ? `Compiled with ${warnings.length} warning(s), e.g. “${warnings[0].message}”.`
          : `Compiled without warnings (${compile.engine}).`,
      locations: [...errors, ...warnings].filter((d) => d.line).slice(0, 20).map((d) => ({ file: d.file ?? model.mainFile, line: d.line! })),
      fix: errors.length || !compile.ok ? "ai-fix" : undefined,
    });
    if (stats && stats.type3Fonts > 0) {
      add({ id: "compile.type3-fonts", category: "compile", label: "No Type 3 fonts", weight: 1, status: rulebook.family === "ieee" || rulebook.family === "acm" ? "fail" : "warning", message: `${stats.type3Fonts} Type 3 (bitmap) font(s) embedded. Many publishers (e.g. IEEE PDF eXpress) reject them — use vector fonts and re-export figures.` });
    }
  }

  // ── Venue-specific extras ──
  const ex = rulebook.extras;
  if (ex.checklistRequired) add({ id: "venue.checklist", category: "venue", label: "Paper checklist", weight: 3, status: model.hasChecklist ? "pass" : "fail", message: model.hasChecklist ? "Checklist section present." : `${rulebook.shortName} desk-rejects submissions without the paper checklist.`, fix: model.hasChecklist ? undefined : "add-section" });
  if (ex.highlightsRequired) add({ id: "venue.highlights", category: "venue", label: "Highlights", weight: 2, status: model.hasHighlights ? "pass" : "fail", message: model.hasHighlights ? "Highlights provided." : "Highlights (3–5 bullet points, ≤85 characters each) are required.", fix: model.hasHighlights ? undefined : "add-section" });
  if (ex.graphicalAbstractRecommended) add({ id: "venue.graphical-abstract", category: "venue", label: "Graphical abstract", weight: 1, status: model.hasGraphicalAbstract ? "pass" : "warning", message: model.hasGraphicalAbstract ? "Graphical abstract provided." : "A graphical abstract is encouraged for this journal." });
  if (ex.runningHeadRequired) add({ id: "venue.running-head", category: "venue", label: "Running head", weight: 1, status: model.runningHead ? "pass" : "warning", message: model.runningHead ? "Running head defined." : "Add a running head (short title in the page header)." });
  if (ex.dataAvailabilityRequired) add({ id: "venue.data-availability", category: "venue", label: "Data availability statement", weight: 2, status: model.hasDataAvailability ? "pass" : "fail", message: model.hasDataAvailability ? "Data availability statement present." : "A Data Availability statement is required.", fix: model.hasDataAvailability ? undefined : "add-section" });

  // ── AI disclosure ──
  if (acceptedAiEdits > 0) {
    const required = rulebook.aiDisclosure.required;
    add({
      id: "ai.disclosure",
      category: "ai",
      label: "AI-use disclosure",
      weight: required ? 2 : 1,
      status: model.hasAiDisclosure ? "pass" : required ? "fail" : "warning",
      message: model.hasAiDisclosure
        ? "AI-use disclosure statement present."
        : `${acceptedAiEdits} accepted AI edit(s) are logged but the manuscript has no AI-use statement. ${rulebook.aiDisclosure.placement}`,
      fix: model.hasAiDisclosure ? undefined : "disclosure",
    });
  }

  // ── Score ──
  const scored = checks.filter((c) => c.status !== "info");
  const total = scored.reduce((s, c) => s + c.weight, 0);
  const earned = scored.reduce((s, c) => s + c.weight * (c.status === "pass" ? 1 : c.status === "warning" ? 0.5 : 0), 0);
  const counts: Record<CheckStatus, number> = { pass: 0, warning: 0, fail: 0, info: 0 };
  for (const c of checks) counts[c.status]++;
  return {
    venueId: rulebook.id,
    venueName: rulebook.name,
    score: total ? Math.round((100 * earned) / total) : 100,
    verdict: counts.fail ? "fail" : counts.warning ? "warning" : "pass",
    counts,
    checks,
    generatedAt: new Date().toISOString(),
    basedOnCompile: Boolean(stats),
  };
}
