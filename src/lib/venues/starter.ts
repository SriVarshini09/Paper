/**
 * Starter content for brand-new projects. Contains guidance text only – never citations:
 * references are added exclusively through the verified Literature panel.
 */
import { resolveRulebook } from "./index";
import { escapeLatex, renderLatex } from "./latex-templates";
import { renderTypst } from "./typst-templates";
import type { Author } from "./types";

export type EngineKind = "latex" | "typst";

const SECTIONS: { title: string; label: string; guidance: string }[] = [
  {
    title: "Introduction",
    label: "intro",
    guidance:
      "State the problem, why it matters, and the gap in existing work. End with a concise list of your contributions. Insert supporting references from the Literature panel; every citation must come from your verified library.",
  },
  {
    title: "Related Work",
    label: "related",
    guidance:
      "Group prior work by theme and explain how your approach differs from each line of work. Only cite papers you have added through the Literature panel.",
  },
  {
    title: "Methodology",
    label: "method",
    guidance:
      "Describe your approach precisely enough for others to reproduce it: problem formulation, model or system design, assumptions, and implementation details.",
  },
  {
    title: "Experiments",
    label: "experiments",
    guidance:
      "Describe datasets, baselines, metrics, and the experimental protocol. Import CSV or JSON results with the AI Co-Author to generate formatted tables.",
  },
  {
    title: "Results",
    label: "results",
    guidance: "Report the main findings with tables and figures, and analyse what they show, including ablations and failure cases.",
  },
  {
    title: "Limitations",
    label: "limitations",
    guidance: "Discuss the assumptions, scope, and known weaknesses of your work, and their potential impact.",
  },
  {
    title: "Conclusion",
    label: "conclusion",
    guidance: "Summarise the contributions and key results, and outline directions for future work.",
  },
];

export const STARTER_ABSTRACT =
  "Summarise the problem, your approach, the key results, and why they matter in a single paragraph.";

export const STARTER_BIB = "% Add verified references from the Literature panel\n";

export function starterBody(engine: EngineKind): string {
  if (engine === "typst") {
    return SECTIONS.map((s) => `= ${s.title} <sec:${s.label}>\n${s.guidance}`).join("\n\n");
  }
  return SECTIONS.map((s) => `\\section{${s.title}}\n\\label{sec:${s.label}}\n${s.guidance}`).join("\n\n");
}

export interface NewProjectInput {
  venueId: string;
  engine: EngineKind;
  title: string;
  authors: Author[];
  blind: boolean;
  /** Rulebook JSON for venueId === "custom". */
  customRulebook?: unknown;
}

export function newProjectFiles(input: NewProjectInput): { main: string; files: Record<string, string> } {
  const rulebook = resolveRulebook(input.venueId, input.customRulebook);
  const title = input.title.trim() || "Untitled Paper";
  if (input.engine === "typst") {
    const rendered = renderTypst(rulebook, {
      title,
      authors: input.authors,
      abstract: STARTER_ABSTRACT,
      keywords: [],
      body: starterBody("typst"),
      bibFile: "references.bib",
      blind: input.blind,
    });
    return { main: rendered.main, files: { ...rendered.files, "references.bib": STARTER_BIB } };
  }
  const rendered = renderLatex(rulebook, {
    // The project title is plain text; templates expect LaTeX markup.
    title: escapeLatex(title),
    authors: input.authors,
    abstract: STARTER_ABSTRACT,
    keywords: [],
    body: starterBody("latex"),
    bibFile: "references",
    blind: input.blind,
  });
  return { main: rendered.main, files: { ...rendered.files, "references.bib": STARTER_BIB } };
}
