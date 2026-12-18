import { ChevronDownIcon } from "lucide-react";
import { APP_NAME } from "@/components/logo";

export interface FaqItem {
  q: string;
  a: React.ReactNode;
}

export const LANDING_FAQ: FaqItem[] = [
  {
    q: "OpenAI Prism shuts down on January 1, 2027. How do I move my papers?",
    a: (
      <>
        Download each Prism project as a source .zip, then drop it on the <strong>Import</strong> page. {APP_NAME} finds the main file, the
        bibliography and every figure, flags anything it had to skip, and opens the paper in the editor. Overleaf and arXiv source archives work
        the same way. Your original zip is never modified.
      </>
    ),
  },
  {
    q: "Can the AI invent citations?",
    a: (
      <>
        No. New references come from real records returned by OpenAlex, arXiv, Semantic Scholar or Crossref, and each one keeps its DOI or arXiv
        ID. If an AI edit cites anything that isn’t in your verified library, the citation is removed and replaced with a visible{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">[CITATION NEEDED]</code> marker before you even see the diff. Imported .bib
        entries can be checked against the same sources in one click.
      </>
    ),
  },
  {
    q: "Who owns my manuscripts?",
    a: (
      <>
        You do. Export the complete LaTeX or Typst source as a .zip at any time, with or without a paid plan. {APP_NAME} doesn’t use your
        manuscripts to train models, and every AI edit is kept in a per-project audit log that you can export for an AI-use disclosure.
      </>
    ),
  },
  {
    q: "Can I use my own Anthropic or OpenAI API key?",
    a: (
      <>
        Yes. Add a key under <strong>Settings → AI provider keys</strong>. It’s encrypted at rest, used only for your own requests, and AI
        actions made with it don’t use {APP_NAME} credits.
      </>
    ),
  },
  {
    q: "How accurate is the compliance check?",
    a: (
      <>
        Checks run against both your source and the compiled PDF: real page count, paper size, embedded fonts, where the references start, and
        anonymity leaks such as author names, emails, PDF metadata and code links. Rulebooks follow each venue’s published author guidelines.
        Calls for papers change every year, so each rulebook links to its source. Check the current CFP before you submit.
      </>
    ),
  },
  {
    q: "Is it safe to compile untrusted LaTeX?",
    a: (
      <>
        LaTeX compiles run in a separate TeX Live service. Shell escape is disabled, every job gets a fresh private directory, and CPU time,
        memory and output size are capped. Project build scripts such as latexmkrc are never executed. Typst documents compile in an isolated
        virtual workspace.
      </>
    ),
  },
];

export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <div className="divide-y divide-border rounded-2xl border border-border bg-card">
      {items.map((item) => (
        <details key={item.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left font-medium">
            {item.q}
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="pt-3 text-sm leading-relaxed text-muted-foreground">{item.a}</div>
        </details>
      ))}
    </div>
  );
}
