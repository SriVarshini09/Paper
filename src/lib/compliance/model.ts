/** Engine-neutral description of a manuscript, produced by the LaTeX and Typst analyzers. */

export interface Loc {
  file: string;
  line: number;
}

export interface Located<T> extends Loc {
  value: T;
}

export interface SectionInfo extends Loc {
  title: string;
  level: number;
  starred: boolean;
}

export interface LabelInfo extends Loc {
  key: string;
  kind: "figure" | "table" | "section" | "equation" | "algorithm" | "other";
}

export interface FloatInfo extends Loc {
  kind: "figure" | "table";
  label?: string;
  hasCaption: boolean;
}

export interface CitationUse extends Loc {
  key: string;
  command: string;
}

export interface LayoutInfo {
  documentClass?: string;
  classOptions: string[];
  paper?: "letter" | "a4" | "other";
  paperSource?: string;
  fontFamily?: string;
  fontSource?: string;
  fontSizePt?: number;
  columns?: 1 | 2;
  /** inches */
  margins?: { top?: number; bottom?: number; left?: number; right?: number };
  marginSource?: string;
  lineSpacing?: number;
  /** The class/style anonymises authors itself (e.g. acmart `anonymous`, NeurIPS submission mode). */
  classAnonymizes: boolean;
}

export interface DocModel {
  engine: "latex" | "typst";
  mainFile: string;
  title?: string;
  authors: { name: string; affiliation?: string; email?: string }[];
  authorBlock?: Located<string>;
  abstract?: Located<string> & { words: number };
  keywords: string[];
  sections: SectionInfo[];
  /** Body word count excluding abstract, references, appendix and acknowledgments. */
  mainWords: number;
  totalWords: number;
  appendix?: Loc;
  references?: Loc;
  acknowledgments?: Located<string>;
  citations: CitationUse[];
  /** Keys defined in bibliography files / \bibitem. */
  bibKeys: Set<string>;
  bibFilesReferenced: string[];
  bibFilesMissing: string[];
  labels: LabelInfo[];
  refs: (Loc & { key: string })[];
  floats: FloatInfo[];
  layout: LayoutInfo;
  emails: Located<string>[];
  urls: Located<string>[];
  pdfMetadataAuthor?: Located<string>;
  selfIdentifying: Located<string>[];
  hasChecklist: boolean;
  hasHighlights: boolean;
  hasGraphicalAbstract: boolean;
  runningHead?: string;
  hasAiDisclosure: boolean;
  hasDataAvailability: boolean;
  missingInputs: { name: string; from: Loc }[];
}

/** Facts extracted from a compiled PDF. */
export interface PdfStats {
  pages: number;
  /** points */
  pageWidth: number;
  pageHeight: number;
  fonts: string[];
  type3Fonts: number;
  /** 1-based page where the reference list starts, if found. */
  referencesStartPage?: number;
  /** 0..1: share of the reference page's text block that precedes the References heading. */
  referencesStartFraction?: number;
  appendixStartPage?: number;
  appendixStartFraction?: number;
}

export interface CompileSummary {
  ok: boolean;
  at: string;
  engine: string;
  durationMs?: number;
  pdfKey?: string;
  stats?: PdfStats;
  diagnostics: { severity: "error" | "warning" | "info"; message: string; file?: string | null; line?: number | null }[];
}

/** Self-identification phrases that break double-blind review. */
export const SELF_ID_PATTERNS: RegExp[] = [
  /\bour (?:previous|prior|earlier|recent) (?:work|paper|study|studies|publication|results?|system)\b/gi,
  /\bin our (?:previous|prior|earlier) (?:work|paper)\b/gi,
  /\bwe (?:previously|have previously|earlier) (?:showed|shown|proposed|introduced|presented|demonstrated|reported)\b/gi,
  /\bas (?:we|I) (?:showed|reported|demonstrated) in\b/gi,
  /\b(?:this|the) work (?:was|is) (?:supported|funded) by\b/gi,
  /\bgrant (?:no\.?|number|#)\s*[A-Z0-9-]{3,}/gi,
];

export const CODE_HOST_RE =
  /\bhttps?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|huggingface\.co|osf\.io|sourceforge\.net|zenodo\.org\/(?:records?|communities)\/)[^\s}{)"'<>\]]*/gi;
export const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
export const ANON_SAFE_HOST_RE = /anonymous\.4open\.science|anonymous\.4open|openreview\.net\/anonymous/i;

export const AI_DISCLOSURE_RE =
  /(?:declaration of (?:generative )?ai|generative ai (?:and ai-assisted technologies )?(?:use|usage|statement|disclosure)|use of (?:generative )?ai|ai(?:-| )(?:usage|use|assistance) (?:statement|disclosure|declaration)|large language models? (?:were|was) used|llm usage)/i;
