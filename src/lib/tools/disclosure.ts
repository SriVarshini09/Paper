/**
 * Publisher-specific AI-use disclosure statements, generated from the project's AI audit log
 * (only accepted edits count as AI-assisted text). Deterministic — no model call.
 */
import type { DisclosurePublisher, Rulebook } from "@/lib/venues/types";

export interface AuditEntry {
  actionType: string;
  section?: string | null;
  provider: string;
  model: string;
  accepted: boolean;
  hunksAccepted: number;
  createdAt: Date | string;
}

export interface DisclosureSummary {
  tools: string[];
  acceptedEdits: number;
  reviewedOnly: number;
  categories: { label: string; count: number }[];
  sections: string[];
  first?: string;
  last?: string;
}

const CATEGORY: Record<string, string> = {
  grammar: "grammar and spelling correction",
  rewrite: "rephrasing for clarity and style",
  shorten: "condensing text",
  draft: "drafting text from the authors' notes",
  wizard: "drafting an initial outline and text from the authors' notes",
  outline: "outlining",
  fix_error: "fixing LaTeX/Typst compilation errors",
  equation: "transcribing equations from images",
  caption: "drafting figure/table captions",
  review: "simulated peer-review feedback (no text was generated)",
  table: "formatting data into tables (deterministic, no generative model)",
  chart: "plotting data (deterministic, no generative model)",
  literature_search: "literature search",
};

const PROVIDER_NAME: Record<string, string> = {
  anthropic: "Anthropic Claude",
  openai: "OpenAI GPT",
  mock: "a test model",
};

function toolName(provider: string, model: string) {
  const base = PROVIDER_NAME[provider] ?? provider;
  return `${base} (${model})`;
}

export function summarizeAudit(entries: AuditEntry[]): DisclosureSummary {
  const generative = entries.filter((e) => e.provider !== "paperforge");
  const accepted = generative.filter((e) => e.accepted && e.actionType !== "review");
  const tools = [...new Set(generative.map((e) => toolName(e.provider, e.model)))];
  const counts = new Map<string, number>();
  for (const e of accepted) counts.set(e.actionType, (counts.get(e.actionType) ?? 0) + 1);
  const reviewedOnly = generative.filter((e) => e.actionType === "review").length;
  if (reviewedOnly) counts.set("review", reviewedOnly);
  const sections = [...new Set(accepted.map((e) => e.section).filter((s): s is string => !!s))];
  const dates = generative.map((e) => new Date(e.createdAt).toISOString().slice(0, 10)).sort();
  return {
    tools,
    acceptedEdits: accepted.length,
    reviewedOnly,
    categories: [...counts.entries()].map(([k, count]) => ({ label: CATEGORY[k] ?? k.replace(/_/g, " "), count })).sort((a, b) => b.count - a.count),
    sections,
    first: dates[0],
    last: dates[dates.length - 1],
  };
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function usageSentence(s: DisclosureSummary): string {
  const uses = s.categories.map((c) => c.label);
  return uses.length ? list(uses) : "language editing";
}

function sectionsClause(s: DisclosureSummary): string {
  return s.sections.length ? ` The affected sections were: ${list(s.sections)}.` : "";
}

const RESPONSIBILITY =
  "All AI-suggested changes were reviewed individually and accepted or rejected by the authors, every citation was checked against bibliographic databases, and the authors take full responsibility for the content of this publication.";

export interface DisclosureStatement {
  heading: string;
  text: string;
  placement: string;
  publisher: DisclosurePublisher;
  policyUrl?: string;
  /** False when no generative AI was used at all (statement then says so, or may be omitted). */
  aiUsed: boolean;
}

export function generateDisclosure(rulebook: Rulebook, entries: AuditEntry[]): DisclosureStatement {
  const s = summarizeAudit(entries);
  const publisher = rulebook.aiDisclosure.publisher;
  const aiUsed = s.tools.length > 0;
  const tools = list(s.tools) || "no generative AI tools";
  const period = s.first && s.last ? (s.first === s.last ? ` on ${s.first}` : ` between ${s.first} and ${s.last}`) : "";
  const base = { placement: rulebook.aiDisclosure.placement, publisher, policyUrl: rulebook.aiDisclosure.policyUrl, aiUsed };

  if (!aiUsed) {
    return {
      ...base,
      heading: publisher === "elsevier" ? "Declaration of generative AI and AI-assisted technologies in the writing process" : "Use of AI tools",
      text: "No generative AI tools were used in the preparation of this manuscript.",
    };
  }

  switch (publisher) {
    case "elsevier":
      return {
        ...base,
        heading: "Declaration of generative AI and AI-assisted technologies in the writing process",
        text: `During the preparation of this work the author(s) used ${tools} via PaperForge in order to assist with ${usageSentence(s)}.${sectionsClause(s)} After using this tool/service, the author(s) reviewed and edited the content as needed and take(s) full responsibility for the content of the published article.`,
      };
    case "ieee":
      return {
        ...base,
        heading: "Acknowledgment of AI-generated content",
        text: `The authors used ${tools}, accessed through PaperForge${period}, for ${usageSentence(s)}.${sectionsClause(s)} The level of use was limited to ${s.acceptedEdits} reviewed edit suggestion${s.acceptedEdits === 1 ? "" : "s"} accepted by the authors; no AI system is listed as an author. ${RESPONSIBILITY}`,
      };
    case "acm":
      return {
        ...base,
        heading: "Use of Generative AI",
        text: `In accordance with the ACM Policy on Authorship, we disclose that ${tools} (via PaperForge) was used for ${usageSentence(s)}.${sectionsClause(s)} ${RESPONSIBILITY}`,
      };
    case "springer-nature":
      return {
        ...base,
        heading: "Use of large language models",
        text: `A large language model (${tools}) was used, through PaperForge, for ${usageSentence(s)}.${sectionsClause(s)} LLMs are not listed as authors. ${RESPONSIBILITY}`,
      };
    case "neurips":
    case "icml":
      return {
        ...base,
        heading: "LLM usage",
        text: `We used ${tools} (via PaperForge) for ${usageSentence(s)}. LLMs were not involved in the research methodology, experiments or analysis.${sectionsClause(s)} ${RESPONSIBILITY}`,
      };
    case "apa":
      return {
        ...base,
        heading: "Use of generative AI",
        text: `The authors used ${tools} through PaperForge${period} for ${usageSentence(s)}.${sectionsClause(s)} Each suggestion was evaluated and edited by the authors before inclusion. (Cite the tool in the reference list, e.g. "Anthropic. (${new Date().getFullYear()}). Claude [Large language model]".)`,
      };
    case "mla":
      return {
        ...base,
        heading: "Note on AI assistance",
        text: `Functional assistance (${usageSentence(s)}) was provided by ${tools} via PaperForge${period}. No AI-generated text is quoted or paraphrased without attribution; any such content is cited in Works Cited.`,
      };
    case "arxiv":
    case "generic":
    default:
      return {
        ...base,
        heading: "Use of AI tools",
        text: `The authors used ${tools} (via PaperForge${period}) for ${usageSentence(s)}.${sectionsClause(s)} ${RESPONSIBILITY}`,
      };
  }
}

/** Renders the statement as a section in the project's markup. */
export function disclosureMarkup(statement: DisclosureStatement, engine: "latex" | "typst"): string {
  if (engine === "typst") {
    const esc = (t: string) => t.replace(/([\\#$*_`<>@\[\]])/g, "\\$1");
    return `#heading(numbering: none)[${esc(statement.heading)}]\n${esc(statement.text)}`;
  }
  const esc = (t: string) => t.replace(/([&%$#_{}])/g, "\\$1").replace(/~/g, "\\textasciitilde{}");
  return `\\section*{${esc(statement.heading)}}\n${esc(statement.text)}`;
}

/** Best place to insert the disclosure: before the bibliography (or acknowledgments). Returns 0-based line index. */
export function disclosureInsertLine(engine: "latex" | "typst", main: string, publisher: DisclosurePublisher): number {
  const lines = main.split("\n");
  const find = (re: RegExp) => lines.findIndex((l) => re.test(l) && !/^\s*(%|\/\/)/.test(l));
  if (publisher === "ieee" || publisher === "acm" || publisher === "arxiv" || publisher === "generic") {
    const ack = engine === "latex" ? find(/\\section\*?\{Acknowledge?ments?\}|\\begin\{acks\}/i) : find(/heading.*Acknowledge?ments?|^=+\s*Acknowledge?ments?/i);
    if (ack >= 0) return ack;
  }
  const bib = engine === "latex" ? find(/\\(bibliographystyle|bibliography|printbibliography)\b|\\begin\{thebibliography\}/) : find(/#bibliography\(/);
  if (bib >= 0) return bib;
  const end = engine === "latex" ? find(/\\end\{document\}/) : -1;
  return end >= 0 ? end : lines.length;
}
