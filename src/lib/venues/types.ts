import { z } from "zod";

/**
 * Venue Rulebook – the machine-readable contract a manuscript must satisfy.
 * Rulebooks ship as JSON in ./rulebooks and are validated with this schema at load time.
 * Custom rulebooks (built from a CFP / guideline document) use the same schema.
 */

export const SectionRuleSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Lower-case heading aliases that satisfy this requirement (matched as substrings). */
  aliases: z.array(z.string()).min(1),
  level: z.enum(["required", "recommended"]),
});
export type SectionRule = z.infer<typeof SectionRuleSchema>;

export const CitationStyleSchema = z.enum([
  "ieee",
  "acm",
  "apa",
  "mla",
  "lncs",
  "nature",
  "elsevier-num",
  "elsevier-harvard",
  "natbib-author-year",
  "natbib-numeric",
]);
export type CitationStyle = z.infer<typeof CitationStyleSchema>;

export const DisclosurePublisherSchema = z.enum([
  "ieee",
  "acm",
  "springer-nature",
  "elsevier",
  "neurips",
  "icml",
  "apa",
  "mla",
  "arxiv",
  "generic",
]);
export type DisclosurePublisher = z.infer<typeof DisclosurePublisherSchema>;

export const RulebookSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  shortName: z.string(),
  family: z.enum(["ieee", "acm", "ml", "springer", "elsevier", "nature", "apa", "mla", "arxiv", "thesis", "custom"]),
  description: z.string(),
  guidelinesUrl: z.string().url().optional(),
  /** Free-text caveats shown in the UI ("verify against the current CFP", ...). */
  notes: z.array(z.string()).default([]),
  page: z.object({
    size: z.enum(["letter", "a4"]),
    /** Expected margins in inches (omit when the class file controls them exactly). */
    marginsIn: z
      .object({ top: z.number(), bottom: z.number(), left: z.number(), right: z.number() })
      .optional(),
    marginToleranceIn: z.number().default(0.125),
    columns: z.union([z.literal(1), z.literal(2)]),
    /** Venues that accept either layout (e.g. Elsevier) list both. */
    allowedColumns: z.array(z.union([z.literal(1), z.literal(2)])).optional(),
  }),
  font: z.object({
    /** Accepted families, lower-case canonical names: "times", "libertine", "computer modern", "calibri", ... */
    families: z.array(z.string()).min(1),
    sizePt: z.number(),
    sizeTolerancePt: z.number().default(0),
    /** 1 = single, 2 = double spacing. */
    lineSpacing: z.number().optional(),
  }),
  limits: z.object({
    abstractWordsMax: z.number().int().positive().optional(),
    mainPagesMax: z.number().positive().optional(),
    totalPagesMax: z.number().positive().optional(),
    mainWordsMax: z.number().int().positive().optional(),
    figuresMax: z.number().int().nonnegative().optional(),
    tablesMax: z.number().int().nonnegative().optional(),
    displayItemsMax: z.number().int().nonnegative().optional(),
    referencesMax: z.number().int().positive().optional(),
    keywordsMin: z.number().int().nonnegative().optional(),
    keywordsMax: z.number().int().positive().optional(),
    excludeReferences: z.boolean().default(true),
    excludeAppendix: z.boolean().default(true),
  }),
  citationStyle: CitationStyleSchema,
  requiredSections: z.array(SectionRuleSchema),
  blindReview: z.enum(["double", "single", "none"]),
  aiDisclosure: z.object({
    publisher: DisclosurePublisherSchema,
    required: z.boolean(),
    /** Where the statement must go, human readable. */
    placement: z.string(),
    policyUrl: z.string().url().optional(),
  }),
  extras: z
    .object({
      checklistRequired: z.boolean().optional(),
      highlightsRequired: z.boolean().optional(),
      graphicalAbstractRecommended: z.boolean().optional(),
      runningHeadRequired: z.boolean().optional(),
      keywordsRequired: z.boolean().optional(),
      broaderImpactRecommended: z.boolean().optional(),
      dataAvailabilityRequired: z.boolean().optional(),
    })
    .default({}),
  /** Approximate words of body text per page, used when no compiled PDF is available. */
  wordsPerPage: z.number().positive(),
  latex: z.object({
    documentclass: z.string(),
    classOptions: z.array(z.string()),
    /** Options added when blind mode is on (e.g. acmart "anonymous,review"). */
    blindClassOptions: z.array(z.string()).default([]),
    engine: z.enum(["pdflatex", "xelatex", "lualatex"]),
    citationPackage: z.enum(["natbib", "biblatex", "cite", "none"]),
    /** Supports \citet / \citep (natbib or biblatex textcite/parencite). */
    authorYear: z.boolean(),
    bibStyle: z.string(),
    /** Packages the class already loads or that conflict with it; dropped when migrating a preamble. */
    conflictingPackages: z.array(z.string()).default([]),
    /** Theorem-like environments the class predefines (\newtheorem for them must be dropped). */
    predefinedEnvironments: z.array(z.string()).default([]),
  }),
  typst: z.object({
    /** Built-in Typst CSL style name passed to #bibliography(style: ...). */
    bibStyle: z.string(),
  }),
});

export type Rulebook = z.infer<typeof RulebookSchema>;
export type RulebookInput = z.input<typeof RulebookSchema>;

export interface Author {
  name: string;
  affiliation?: string;
  email?: string;
}

/** Everything a venue template needs to emit a complete manuscript. */
export interface TemplateData {
  title: string;
  authors: Author[];
  abstract: string;
  keywords: string[];
  /** Body markup in the target engine's syntax (sections onward, no front matter, no bibliography command). */
  body: string;
  /** Appendix markup (optional; emitted after the bibliography where the venue allows). */
  appendix?: string;
  /** Acknowledgments text (suppressed automatically in blind mode). */
  acknowledgments?: string;
  /** Extra preamble lines migrated from the source (user packages, macros, theorem definitions). */
  preamble?: string[];
  /** Bibliography file name without extension (LaTeX) / with extension (Typst). */
  bibFile: string;
  blind: boolean;
  /** Uses author-year citation commands (\citet/\citep) in the body. */
  usesAuthorYearCites?: boolean;
}

export interface RenderedProject {
  /** Entry file path. */
  main: string;
  /** All generated text files keyed by path (main + templates/style helpers). */
  files: Record<string, string>;
}
