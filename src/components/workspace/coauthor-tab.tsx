"use client";

import {
  ChartColumnIcon,
  ChevronRightIcon,
  FileSignatureIcon,
  ImageIcon,
  KeyRoundIcon,
  Loader2Icon,
  MinimizeIcon,
  PenLineIcon,
  RouteIcon,
  SpellCheckIcon,
  TableIcon,
  TextQuoteIcon,
  WandSparklesIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace, type Proposal } from "./context";

type EditAction = "grammar" | "rewrite" | "shorten" | "draft" | "equation" | "caption";

function Section({ title, icon: Icon, children, defaultOpen = false, badge }: { title: string; icon: typeof PenLineIcon; children: React.ReactNode; defaultOpen?: boolean; badge?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] font-medium hover:bg-muted/50" aria-expanded={open}>
        <Icon className="size-4 text-primary" />
        {title}
        {badge && <span className="rounded bg-muted px-1.5 text-[10px] font-normal text-muted-foreground">{badge}</span>}
        <ChevronRightIcon className={cn("ml-auto size-4 text-muted-foreground transition-transform", open && "rotate-90")} />
      </button>
      {open && <div className="space-y-2 px-3 pb-3">{children}</div>}
    </section>
  );
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function CoAuthorTab() {
  const { project, activePath, canEdit, editor, capabilities, addProposal, refreshMe, flushSaves } = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [targetWords, setTargetWords] = useState("");
  const [draftSection, setDraftSection] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [eqFile, setEqFile] = useState<File | null>(null);
  const [data, setData] = useState("");
  const [dataKind, setDataKind] = useState<"table" | "chart">("table");
  const [chartKind, setChartKind] = useState<"bar" | "line" | "scatter">("bar");
  const [caption, setCaption] = useState("");
  const [topic, setTopic] = useState("");
  const [wizardNotes, setWizardNotes] = useState("");
  const [wizard, setWizard] = useState<{ gapSummary: string; outline: string; papers: { key: string; title: string; year?: number }[] } | null>(null);

  if (!canEdit) return <p className="p-4 text-sm text-muted-foreground">You have comment access. Ask the owner for editor access to use the AI co-author.</p>;

  const isText = /\.(tex|typ|md|bib)$/i.test(activePath);
  const aiOff = !capabilities.ai;

  const run = async (key: string, fn: () => Promise<{ proposal?: Proposal } | void>, success = "Proposal ready — review the diff below the editor") => {
    setBusy(key);
    try {
      await flushSaves();
      const res = await fn();
      if (res && res.proposal) {
        addProposal(res.proposal);
        toast.success(success);
      }
      void refreshMe();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const edit = (action: EditAction, extra: Record<string, unknown> = {}) =>
    run(action, async () => {
      const sel = editor.current?.getSelection();
      const needsSel = action === "grammar" || action === "rewrite" || action === "shorten";
      if (needsSel && (!sel || sel.empty)) throw new Error("Select the text you want to improve in the editor first.");
      const range = sel && !sel.empty ? { startLine: sel.startLine, endLine: sel.endLine } : undefined;
      return api<{ proposal: Proposal }>(`/api/projects/${project.id}/ai/edit`, {
        method: "POST",
        body: {
          action,
          filePath: activePath,
          range: action === "caption" ? (range ?? { startLine: Math.max(1, (sel?.cursorLine ?? 1) - 8), endLine: (sel?.cursorLine ?? 1) + 8 }) : action === "draft" || action === "equation" ? undefined : range,
          insertAfterLine: action === "draft" || action === "equation" ? (sel?.endLine ?? sel?.cursorLine ?? 0) : undefined,
          ...extra,
        },
      });
    });

  const mainIsActive = activePath === project.mainFile;

  return (
    <div data-testid="coauthor">
      {aiOff && (
        <div className="m-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs leading-relaxed">
          <p className="mb-1 flex items-center gap-1.5 font-medium">
            <KeyRoundIcon className="size-3.5" /> AI is not configured
          </p>
          Add your own Anthropic or OpenAI key in{" "}
          <Link href="/settings" className="font-medium text-primary underline">
            Settings
          </Link>{" "}
          to use the co-author. Tables, charts, auto-format, compliance and citations work without AI.
        </div>
      )}
      <div className="border-b px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        Working on <span className="font-mono text-foreground">{activePath}</span>. Every AI edit arrives as a diff you accept or reject hunk by hunk. The AI may only cite references already in
        your library or found by live search.
      </div>

      <Section title="Improve selection" icon={SpellCheckIcon} defaultOpen>
        <div className="grid grid-cols-3 gap-1.5">
          <Button size="sm" variant="outline" disabled={!!busy || aiOff || !isText} onClick={() => edit("grammar")} data-testid="ai-grammar">
            {busy === "grammar" ? <Loader2Icon className="animate-spin" /> : <SpellCheckIcon />} Polish
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy || aiOff || !isText} onClick={() => edit("rewrite", { instruction: instruction || undefined })}>
            {busy === "rewrite" ? <Loader2Icon className="animate-spin" /> : <PenLineIcon />} Rewrite
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy || aiOff || !isText} onClick={() => edit("shorten", { targetWords: Number(targetWords) || undefined, instruction: instruction || undefined })}>
            {busy === "shorten" ? <Loader2Icon className="animate-spin" /> : <MinimizeIcon />} Shorten
          </Button>
        </div>
        <Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Optional instruction, e.g. more formal, active voice" className="text-xs" />
        <div className="flex items-center gap-2">
          <Label htmlFor="target-words" className="text-xs whitespace-nowrap text-muted-foreground">
            Target words
          </Label>
          <Input id="target-words" value={targetWords} onChange={(e) => setTargetWords(e.target.value.replace(/\D/g, ""))} className="h-7 w-20 text-xs" inputMode="numeric" />
          <Button size="sm" variant="ghost" className="ml-auto" disabled={!!busy || aiOff || !isText} onClick={() => edit("caption", { instruction: instruction || undefined })}>
            {busy === "caption" ? <Loader2Icon className="animate-spin" /> : <TextQuoteIcon />} Caption
          </Button>
        </div>
      </Section>

      <Section title="Draft text" icon={PenLineIcon}>
        <Input value={draftSection} onChange={(e) => setDraftSection(e.target.value)} placeholder="Section, e.g. Related Work, Limitations" className="text-xs" />
        <Textarea value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} rows={4} placeholder="Your notes, key points, results to mention…" className="text-xs" />
        <Button size="sm" className="w-full" disabled={!!busy || aiOff || !isText || !draftNotes.trim()} onClick={() => edit("draft", { section: draftSection || undefined, instruction: draftNotes })}>
          {busy === "draft" ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />} Draft after cursor
        </Button>
      </Section>

      <Section title="Equation from photo" icon={ImageIcon}>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setEqFile(e.target.files?.[0] ?? null)} className="w-full text-xs" aria-label="Equation photo" />
        <Button
          size="sm"
          className="w-full"
          disabled={!!busy || aiOff || !eqFile || !isText}
          onClick={async () => {
            if (!eqFile) return;
            if (eqFile.size > 5 * 1024 * 1024) return toast.error("Image must be under 5 MB");
            const base64 = await fileToBase64(eqFile);
            await edit("equation", { image: { mediaType: eqFile.type, base64 } });
          }}
        >
          {busy === "equation" ? <Loader2Icon className="animate-spin" /> : <ImageIcon />} Transcribe into {project.engine === "latex" ? "LaTeX" : "Typst"}
        </Button>
      </Section>

      <Section title="Data → table or chart" icon={TableIcon} badge="no credits">
        <Textarea value={data} onChange={(e) => setData(e.target.value)} rows={5} placeholder={"Paste CSV or JSON\nmodel,accuracy,f1\nOurs,0.91,0.88\nBaseline,0.84,0.80"} className="font-mono text-xs" />
        <div className="flex items-center gap-1.5">
          <input
            type="file"
            accept=".csv,.tsv,.json,text/csv,application/json"
            className="min-w-0 flex-1 text-xs"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setData(await f.text());
            }}
            aria-label="Load CSV or JSON file"
          />
        </div>
        <div className="flex gap-1.5">
          {(["table", "chart"] as const).map((k) => (
            <Button key={k} size="xs" variant={dataKind === k ? "secondary" : "ghost"} onClick={() => setDataKind(k)} aria-pressed={dataKind === k}>
              {k === "table" ? <TableIcon /> : <ChartColumnIcon />} {k === "table" ? "Table" : "Chart"}
            </Button>
          ))}
          {dataKind === "chart" && (
            <select value={chartKind} onChange={(e) => setChartKind(e.target.value as typeof chartKind)} className="ml-auto h-6 rounded border bg-transparent px-1 text-xs" aria-label="Chart type">
              <option value="bar">Bar</option>
              <option value="line">Line</option>
              <option value="scatter">Scatter</option>
            </select>
          )}
        </div>
        <Input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Caption" className="text-xs" />
        <Button
          size="sm"
          className="w-full"
          disabled={!!busy || !data.trim() || !isText}
          onClick={() =>
            run("data", () => {
              const sel = editor.current?.getSelection();
              return api<{ proposal: Proposal }>(`/api/projects/${project.id}/tools/data`, {
                method: "POST",
                body: {
                  filePath: activePath,
                  insertAfterLine: sel?.endLine ?? sel?.cursorLine ?? 0,
                  data,
                  kind: dataKind,
                  table: dataKind === "table" ? { caption: caption || undefined, highlight: "max" } : undefined,
                  chart: dataKind === "chart" ? { kind: chartKind, caption: caption || undefined } : undefined,
                },
              });
            })
          }
        >
          {busy === "data" ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />} Insert {dataKind} after cursor
        </Button>
        {!mainIsActive && dataKind === "table" && project.engine === "latex" && <p className="text-[11px] text-muted-foreground">Add \usepackage{"{booktabs}"} to your preamble if it is missing.</p>}
      </Section>

      <Section title="Paper wizard" icon={RouteIcon}>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Searches real literature for your topic, summarizes the gap, proposes an outline and drafts sections that cite only the papers it found. The draft arrives as a diff.
        </p>
        <Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, e.g. efficient long-context retrieval" className="text-xs" />
        <Textarea value={wizardNotes} onChange={(e) => setWizardNotes(e.target.value)} rows={3} placeholder="Your idea, method and results (optional)" className="text-xs" />
        <Button
          size="sm"
          className="w-full"
          disabled={!!busy || aiOff || topic.trim().length < 4}
          onClick={() =>
            run(
              "wizard",
              async () => {
                const res = await api<{ gapSummary: string; outline: string; papers: { key: string; title: string; year?: number }[]; proposal: Proposal }>(`/api/projects/${project.id}/ai/wizard`, {
                  method: "POST",
                  body: { topic, notes: wizardNotes || undefined },
                });
                setWizard(res);
                return { proposal: res.proposal };
              },
              "Draft ready — new references are added only if you accept it",
            )
          }
        >
          {busy === "wizard" ? <Loader2Icon className="animate-spin" /> : <RouteIcon />} Run wizard
        </Button>
        {wizard && (
          <div className="space-y-2 rounded-lg border bg-background p-2.5 text-xs">
            <p className="font-medium">Research gap</p>
            <p className="leading-relaxed whitespace-pre-wrap text-muted-foreground">{wizard.gapSummary}</p>
            <p className="font-medium">Outline</p>
            <pre className="font-sans leading-relaxed whitespace-pre-wrap text-muted-foreground">{wizard.outline}</pre>
            <p className="font-medium">Sources ({wizard.papers.length})</p>
            <ul className="space-y-0.5">
              {wizard.papers.map((p) => (
                <li key={p.key} className="text-muted-foreground">
                  <span className="font-mono text-foreground">{p.key}</span> — {p.title} ({p.year ?? "n.d."})
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title="AI-use disclosure" icon={FileSignatureIcon} badge="no credits">
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Generates the wording your publisher requires, built from this project&apos;s audit log of accepted AI edits. See History for the full log.
        </p>
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          disabled={!!busy}
          onClick={() => run("disclosure", () => api<{ proposal: Proposal }>(`/api/projects/${project.id}/disclosure`, { method: "POST" }), "Disclosure statement proposed")}
        >
          {busy === "disclosure" ? <Loader2Icon className="animate-spin" /> : <FileSignatureIcon />} Insert disclosure statement
        </Button>
      </Section>
    </div>
  );
}
