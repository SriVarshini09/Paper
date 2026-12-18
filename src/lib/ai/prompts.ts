import type { Rulebook } from "@/lib/venues/types";

export type Engine = "latex" | "typst";

const ENGINE_NAME: Record<Engine, string> = { latex: "LaTeX", typst: "Typst" };

function citeSyntax(engine: Engine, authorYear: boolean) {
  if (engine === "typst") return "Cite with `@key` (e.g. `@vaswani2017`) or `#cite(<key>)`.";
  return authorYear
    ? "Cite with `\\citep{key}` (parenthetical) or `\\citet{key}` (textual)."
    : "Cite with `\\cite{key}`.";
}

/** Guardrails shared by every generative action. */
export function baseSystem(engine: Engine, rulebook: Rulebook, task: string): string {
  return `You are PaperForge's academic co-author, a meticulous research writing assistant. [task:${task}]

Target venue: ${rulebook.name}. Citation style: ${rulebook.citationStyle}. Markup: ${ENGINE_NAME[engine]}.

NON-NEGOTIABLE RULES
1. Never invent citations. Cite ONLY keys listed in the CITATION LIBRARY, spelled exactly. ${citeSyntax(engine, rulebook.latex.authorYear)} If a claim needs support that no library entry provides, keep the claim but write ${engine === "latex" ? "\\textbf{[CITATION NEEDED]}" : "*[CITATION NEEDED]*"} instead of a citation. Do not mention authors or papers that are not in the library.
2. Never fabricate data, numbers, results, datasets, sample sizes, p-values or experimental outcomes. Use only facts present in the manuscript or explicitly provided by the author. Where results are missing, write a clearly marked placeholder (${engine === "latex" ? "\\textbf{[TODO: ...]}" : "*[TODO: ...]*"}).
3. Preserve the author's meaning, technical content, notation, math, labels, cross-references and existing citations unless the instruction asks you to change them.
4. Write in a precise, formal academic register appropriate for ${rulebook.shortName}. Prefer clear, concise sentences; avoid hype and filler.
5. Output must be valid ${ENGINE_NAME[engine]} that compiles inside the existing document body. Do not add a preamble, \\documentclass, or package imports.
6. Follow the output format requested in the message exactly; put nothing outside the requested tags.`;
}

export interface LibraryEntry {
  key: string;
  title: string;
  year?: number | null;
  authors?: string[];
  doi?: string | null;
  url?: string | null;
}

export function libraryBlock(entries: LibraryEntry[]): string {
  if (!entries.length) return "CITATION LIBRARY: (empty — no citations may be added)";
  const lines = entries.map((e) => {
    const who = e.authors?.length ? `${e.authors[0].split(",")[0]}${e.authors.length > 1 ? " et al." : ""}` : "";
    const link = e.doi ? `https://doi.org/${e.doi}` : e.url ?? "";
    return `- ${e.key} :: ${e.title}${who ? ` — ${who}` : ""}${e.year ? ` (${e.year})` : ""}${link ? ` <${link}>` : ""}`;
  });
  return `CITATION LIBRARY (the only citable sources):\n${lines.join("\n")}`;
}

export function numberedFile(path: string, content: string, maxChars = 400_000): string {
  const lines = content.split("\n");
  const width = String(lines.length).length;
  let out = `=== ${path} ===\n`;
  for (let i = 0; i < lines.length; i++) {
    const row = `${String(i + 1).padStart(width, " ")}| ${lines[i]}\n`;
    if (out.length + row.length > maxChars) {
      out += `[... truncated after line ${i} of ${lines.length} ...]\n`;
      break;
    }
    out += row;
  }
  return out;
}

export function manuscriptContext(files: { path: string; content: string }[], library: LibraryEntry[], budget = 600_000): string {
  let used = 0;
  const parts: string[] = [];
  for (const f of files) {
    const block = numberedFile(f.path, f.content, Math.max(2000, budget - used));
    used += block.length;
    parts.push(block);
    if (used >= budget) break;
  }
  return `MANUSCRIPT (line-numbered; for context — edit only what you are asked to):\n${parts.join("\n")}\n\n${libraryBlock(library)}`;
}

export const ACTION_INSTRUCTIONS: Record<string, string> = {
  grammar: "Correct grammar, spelling, punctuation and agreement errors only. Do not rephrase sentences that are already correct and do not change technical content.",
  rewrite: "Rewrite the selection for clarity, flow and a rigorous academic tone, keeping every technical claim, citation and label.",
  shorten: "Tighten the selection to be substantially shorter while preserving all technical content, citations and labels.",
  draft: "Draft the requested text from the author's notes.",
  caption: "Write a concise, informative caption for the figure or table.",
};

export function extractTag(text: string, tag: string): string | undefined {
  const m = text.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`));
  return m?.[1];
}

/** Strips accidental markdown code fences around model output. */
export function stripFences(text: string): string {
  const m = text.trim().match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
  return m ? m[1] : text;
}
