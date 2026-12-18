/**
 * Custom rule builder: extracts formatting rules from a call-for-papers / author-guidelines text
 * (pasted or extracted from a PDF) into a validated Rulebook, starting from a base venue.
 * Every extracted rule carries the sentence it came from so the author can check it.
 */
import { requireVenue } from "./index";
import { RulebookSchema, type Rulebook, type SectionRule } from "./types";

export interface ExtractedRule {
  field: string;
  value: string;
  evidence: string;
}

export interface CustomRulebookResult {
  rulebook: Rulebook;
  rules: ExtractedRule[];
  warnings: string[];
}

function sentences(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .split(/(?<=[.!?;])\s+|\n{1,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

function num(s: string): number {
  return Number(s.replace(/,/g, ""));
}

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
function normalizeNumbers(s: string): string {
  return s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b(?=\s*(?:\(\d+\)\s*)?(?:pages?|figures?|tables?|keywords?|columns?))/gi, (m) => String(WORD_NUMBERS[m.toLowerCase()]));
}

const SECTION_HINTS: { re: RegExp; rule: SectionRule }[] = [
  { re: /limitations?\s+section|section\s+(?:on|discussing)\s+limitations/i, rule: { id: "limitations", label: "Limitations", aliases: ["limitation"], level: "required" } },
  { re: /ethic(?:s|al)\s+(?:statement|considerations|section)/i, rule: { id: "ethics", label: "Ethics Statement", aliases: ["ethic"], level: "required" } },
  { re: /broader\s+impacts?/i, rule: { id: "broader-impact", label: "Broader Impact", aliases: ["broader impact", "societal impact"], level: "required" } },
  { re: /data\s+availability/i, rule: { id: "data-availability", label: "Data Availability", aliases: ["data availability"], level: "required" } },
  { re: /code\s+availability/i, rule: { id: "code-availability", label: "Code Availability", aliases: ["code availability"], level: "required" } },
  { re: /conflicts?\s+of\s+interest|competing\s+interests?/i, rule: { id: "conflict", label: "Conflict of Interest", aliases: ["conflict of interest", "competing interest"], level: "required" } },
  { re: /reproducibility\s+(?:statement|checklist)/i, rule: { id: "reproducibility", label: "Reproducibility Statement", aliases: ["reproducibility"], level: "required" } },
  { re: /author\s+contributions?/i, rule: { id: "contributions", label: "Author Contributions", aliases: ["author contribution", "credit"], level: "required" } },
  { re: /funding\s+(?:statement|information|section)/i, rule: { id: "funding", label: "Funding", aliases: ["funding"], level: "required" } },
];

export function extractRulesFromText(text: string, opts: { baseVenueId?: string; name?: string } = {}): CustomRulebookResult {
  const base = structuredClone(requireVenue(opts.baseVenueId ?? "arxiv"));
  const rules: ExtractedRule[] = [];
  const warnings: string[] = [];
  const add = (field: string, value: string | number, evidence: string) => rules.push({ field, value: String(value), evidence: evidence.slice(0, 300) });
  const sents = sentences(normalizeNumbers(text));
  const all = sents.join(" ");

  const rb: Rulebook = {
    ...base,
    id: "custom",
    family: "custom",
    name: opts.name?.trim() || "Custom venue",
    shortName: (opts.name?.trim() || "Custom").slice(0, 24),
    description: `Custom rulebook built from pasted guidelines (base: ${base.shortName}).`,
    notes: ["Extracted automatically from your guidelines — review every rule before relying on it."],
    limits: { excludeReferences: base.limits.excludeReferences, excludeAppendix: base.limits.excludeAppendix },
    guidelinesUrl: undefined,
  };

  for (const s of sents) {
    const low = s.toLowerCase();
    // Paper size
    if (/\ba4\b/i.test(s) && /paper|page|format|size/i.test(s)) {
      rb.page.size = "a4";
      add("page.size", "a4", s);
    } else if (/\b(us\s+)?letter\b|8\.5\s*(?:x|×|by)\s*11/i.test(s) && /paper|page|format|size/i.test(s)) {
      rb.page.size = "letter";
      add("page.size", "letter", s);
    }
    // Columns
    if (/\b(two|2|double)[- ]column/i.test(s)) {
      rb.page.columns = 2;
      add("page.columns", 2, s);
    } else if (/\b(single|one|1)[- ]column/i.test(s)) {
      rb.page.columns = 1;
      add("page.columns", 1, s);
    }
    // Font size
    const fs = /(?:font|type|text)[^.]{0,40}?(\d{1,2}(?:\.\d)?)\s*-?\s*(?:pt|point)/i.exec(s) ?? /(\d{1,2}(?:\.\d)?)\s*-?\s*(?:pt|point)[^.]{0,30}(?:font|type)/i.exec(s);
    if (fs && num(fs[1]) >= 8 && num(fs[1]) <= 14) {
      rb.font.sizePt = num(fs[1]);
      rb.font.sizeTolerancePt = /at least|minimum|no smaller|not smaller/i.test(s) ? 2 : 0.5;
      add("font.sizePt", fs[1], s);
    }
    // Font family
    const fam = /\b(times new roman|times|arial|helvetica|calibri|georgia|computer modern|latin modern|palatino|libertine)\b/i.exec(s);
    if (fam && /font|typeface|type/i.test(s)) {
      const f = fam[1].toLowerCase().replace("times new roman", "times");
      rb.font.families = [f, ...rb.font.families.filter((x) => x !== f)].slice(0, 4);
      add("font.families", f, s);
    }
    // Line spacing
    if (/double[- ]spac/i.test(s)) {
      rb.font.lineSpacing = 2;
      add("font.lineSpacing", 2, s);
    } else if (/1\.5[- ]?(?:line )?spac|one and a half/i.test(s)) {
      rb.font.lineSpacing = 1.5;
      add("font.lineSpacing", 1.5, s);
    }
    // Margins
    const mg = /margins?[^.]{0,40}?(\d(?:\.\d+)?)\s*(inch(?:es)?|in\b|"|cm|mm)/i.exec(s) ?? /(\d(?:\.\d+)?)\s*(inch(?:es)?|in\b|"|cm|mm)\s*margins?/i.exec(s);
    if (mg) {
      const unit = mg[2].toLowerCase();
      const v = num(mg[1]) / (unit.startsWith("cm") ? 2.54 : unit.startsWith("mm") ? 25.4 : 1);
      if (v > 0.3 && v < 2.5) {
        rb.page.marginsIn = { top: v, bottom: v, left: v, right: v };
        rb.page.marginToleranceIn = 0.1;
        add("page.marginsIn", `${v.toFixed(2)} in`, s);
      }
    }
    // Abstract length
    const ab = /abstract[^.]{0,80}?(\d{2,4})\s*words/i.exec(s) ?? /(\d{2,4})[- ]words?\s*abstract/i.exec(s);
    if (ab) {
      rb.limits.abstractWordsMax = num(ab[1]);
      add("limits.abstractWordsMax", ab[1], s);
    } else {
      // Main word limit
      const wl = /(?:not exceed|maximum(?: of)?|limit(?:ed)? (?:of|to)|up to|at most|no more than)\s*(\d{1,2},\d{3}|\d{3,5})\s*words/i.exec(s) ?? /(\d{1,2},\d{3}|\d{3,5})[- ]word (?:limit|maximum)/i.exec(s);
      if (wl && !/abstract|title|summary|bio/i.test(low)) {
        rb.limits.mainWordsMax = num(wl[1]);
        add("limits.mainWordsMax", wl[1], s);
      }
    }
    // Page limits
    const pl =
      /(?:not exceed|maximum(?: of)?|limit(?:ed)? (?:of|to)|up to|at most|no more than|must be within|length of)\s*(\d{1,2})\s*(?:\(\d+\)\s*)?pages?/i.exec(s) ??
      /(\d{1,2})[- ]pages?\s*(?:limit|maximum|max)/i.exec(s) ??
      /page limit (?:is|of)\s*(\d{1,2})/i.exec(s);
    if (pl) {
      const pages = num(pl[1]);
      const excl = /excluding|not including|exclusive of|plus|additional|unlimited (?:pages )?(?:for )?references|references (?:do not|don't) count|references are not/i.test(s);
      const incl = /including|inclusive of|includes/i.test(s) && /reference|bibliograph/i.test(s);
      if (incl && !excl) {
        rb.limits.totalPagesMax = pages;
        rb.limits.excludeReferences = false;
        add("limits.totalPagesMax", pages, s);
      } else {
        rb.limits.mainPagesMax = pages;
        rb.limits.excludeReferences = true;
        add("limits.mainPagesMax", pages, s);
      }
    }
    // Figures / tables
    const figs = /(?:no more than|maximum(?: of)?|up to|at most)\s*(\d{1,2})\s*figures/i.exec(s);
    if (figs) {
      rb.limits.figuresMax = num(figs[1]);
      add("limits.figuresMax", figs[1], s);
    }
    const tabs = /(?:no more than|maximum(?: of)?|up to|at most)\s*(\d{1,2})\s*tables/i.exec(s);
    if (tabs) {
      rb.limits.tablesMax = num(tabs[1]);
      add("limits.tablesMax", tabs[1], s);
    }
    const disp = /(?:no more than|maximum(?: of)?|up to|at most)\s*(\d{1,2})\s*(?:display items|figures and tables|figures\/tables)/i.exec(s);
    if (disp) {
      rb.limits.displayItemsMax = num(disp[1]);
      add("limits.displayItemsMax", disp[1], s);
    }
    const refs = /(?:no more than|maximum(?: of)?|up to|at most|limited to)\s*(\d{1,3})\s*references/i.exec(s);
    if (refs) {
      rb.limits.referencesMax = num(refs[1]);
      add("limits.referencesMax", refs[1], s);
    }
    // Keywords
    const kw = /(\d)\s*(?:-|–|to)\s*(\d{1,2})\s*keywords/i.exec(s);
    if (kw) {
      rb.limits.keywordsMin = num(kw[1]);
      rb.limits.keywordsMax = num(kw[2]);
      rb.extras = { ...rb.extras, keywordsRequired: true };
      add("limits.keywords", `${kw[1]}–${kw[2]}`, s);
    } else if (/keywords?/i.test(s) && /must|required|provide|include/i.test(s)) {
      rb.extras = { ...rb.extras, keywordsRequired: true };
      add("extras.keywordsRequired", "yes", s);
    }
    // Review mode
    if (/double[- ]blind|anonymi[sz]ed|anonymous submission|remove (?:all )?author/i.test(s)) {
      rb.blindReview = "double";
      add("blindReview", "double", s);
    } else if (/single[- ]blind/i.test(s) && rb.blindReview !== "double") {
      rb.blindReview = "single";
      add("blindReview", "single", s);
    }
    // Citation style
    const cs = /\b(IEEE|APA|ACM|MLA|Harvard|Vancouver|Chicago|numbered|numeric|author[- ]year)\b[^.]{0,40}(?:style|format|citation|reference)/i.exec(s) ?? /(?:style|format|citations?|references?)[^.]{0,40}\b(IEEE|APA|ACM|MLA|Harvard|Vancouver|numbered|numeric|author[- ]year)\b/i.exec(s);
    if (cs) {
      const k = cs[1].toLowerCase();
      const map: Record<string, Rulebook["citationStyle"]> = {
        ieee: "ieee",
        apa: "apa",
        acm: "acm",
        mla: "mla",
        harvard: "natbib-author-year",
        chicago: "natbib-author-year",
        "author-year": "natbib-author-year",
        "author year": "natbib-author-year",
        vancouver: "natbib-numeric",
        numbered: "natbib-numeric",
        numeric: "natbib-numeric",
      };
      if (map[k]) {
        rb.citationStyle = map[k];
        const authorYear = ["apa", "mla", "natbib-author-year"].includes(map[k]);
        rb.latex = { ...rb.latex, citationPackage: "natbib", authorYear: true, bibStyle: authorYear ? "plainnat" : k === "ieee" ? "IEEEtranN" : "unsrtnat" };
        rb.typst = { bibStyle: k === "apa" ? "apa" : k === "mla" ? "modern-language-association" : k === "acm" ? "association-for-computing-machinery" : authorYear ? "chicago-author-date" : "ieee" };
        add("citationStyle", map[k], s);
      }
    }
    // AI policy
    if (/generative ai|large language model|\bllms?\b|chatgpt|ai[- ]assisted|ai tools/i.test(s)) {
      rb.aiDisclosure = { ...rb.aiDisclosure, publisher: "generic", required: /must|required|disclose|declare|acknowledge|state/i.test(s), placement: s.slice(0, 280) };
      add("aiDisclosure", rb.aiDisclosure.required ? "required" : "mentioned", s);
    }
  }

  // Required sections
  for (const h of SECTION_HINTS) {
    const s = sents.find((x) => h.re.test(x) && /must|required|should|include|mandatory/i.test(x));
    if (s && !rb.requiredSections.some((r) => r.id === h.rule.id)) {
      rb.requiredSections = [...rb.requiredSections, h.rule];
      add("requiredSections", h.rule.label, s);
      if (h.rule.id === "data-availability") rb.extras = { ...rb.extras, dataAvailabilityRequired: true };
    }
  }

  // LaTeX class options follow page/font/columns.
  rb.latex = {
    ...rb.latex,
    documentclass: "article",
    classOptions: [`${Math.round(Math.min(12, Math.max(10, rb.font.sizePt)))}pt`, rb.page.size === "a4" ? "a4paper" : "letterpaper", ...(rb.page.columns === 2 ? ["twocolumn"] : [])],
    conflictingPackages: [...new Set([...rb.latex.conflictingPackages, "geometry", "natbib", "biblatex", "cite"])],
  };
  if (!rb.page.marginsIn) rb.page.marginsIn = { top: 1, bottom: 1, left: 1, right: 1 };
  rb.wordsPerPage = rb.page.columns === 2 ? 850 : rb.font.lineSpacing === 2 ? 300 : 550;

  if (!rules.length) warnings.push("No formatting rules were recognised. Paste the 'Submission format' / 'Author guidelines' section of the call for papers.");
  if (/supplementary|appendix/i.test(all) && rb.limits.mainPagesMax) warnings.push("The guidelines mention supplementary material — check whether appendices count toward the page limit.");
  const parsed = RulebookSchema.parse(rb);
  return { rulebook: parsed, rules, warnings };
}
