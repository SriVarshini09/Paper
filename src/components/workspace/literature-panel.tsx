"use client";

import { BadgeCheckIcon, ExternalLinkIcon, FileUpIcon, Loader2Icon, PlusIcon, SearchIcon, ShieldCheckIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage, upload } from "@/lib/client/api";
import type { PaperRecord } from "@/lib/citations/types";
import { cn } from "@/lib/utils";
import { useWorkspace } from "./context";

interface LibraryItem {
  id: string;
  citeKey: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  doi: string | null;
  arxivId: string | null;
  url: string | null;
  source: string;
  verified: boolean;
}

const SOURCES = [
  { id: "openalex", label: "OpenAlex" },
  { id: "arxiv", label: "arXiv" },
  { id: "semanticscholar", label: "Semantic Scholar" },
  { id: "crossref", label: "Crossref" },
] as const;

export function identifierFor(r: Pick<PaperRecord, "doi" | "arxivId" | "openalexId" | "s2Id">): string | null {
  if (r.arxivId) return `arXiv:${r.arxivId}`;
  if (r.doi) return r.doi;
  if (r.openalexId) return r.openalexId;
  if (r.s2Id) return r.s2Id;
  return null;
}

function authorLine(authors: { given?: string; family: string }[]) {
  if (!authors.length) return "Unknown authors";
  const names = authors.slice(0, 3).map((a) => a.family);
  return names.join(", ") + (authors.length > 3 ? " et al." : "");
}

export function LiteraturePanel() {
  const { project, canEdit, editor, refreshCitations, refreshCompliance } = useWorkspace();
  const [q, setQ] = useState("");
  const [sources, setSources] = useState<string[]>(SOURCES.map((s) => s.id));
  const [results, setResults] = useState<PaperRecord[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [manual, setManual] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyResults, setVerifyResults] = useState<Record<string, { status: string; message?: string }>>({});
  const pdfInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"search" | "library">("search");

  const loadLibrary = async () => {
    const data = await api<{ citations: LibraryItem[] }>(`/api/projects/${project.id}/citations`);
    setLibrary(data.citations);
  };

  useEffect(() => {
    // Data fetch on mount: state is set after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadLibrary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const search = async () => {
    if (q.trim().length < 2) return;
    setSearching(true);
    setErrors([]);
    try {
      const params = new URLSearchParams({ q: q.trim(), sources: sources.join(",") });
      const data = await api<{ results: PaperRecord[]; bySource: { source: string; error?: string }[] }>(`/api/literature/search?${params}`);
      setResults(data.results);
      setErrors(data.bySource.filter((s) => s.error).map((s) => `${s.source}: ${s.error}`));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const add = async (identifier: string, insert: boolean) => {
    setAdding(identifier);
    try {
      const res = await api<{ key: string; insertText: string; alreadyPresent: boolean }>(`/api/projects/${project.id}/citations`, {
        method: "POST",
        body: { identifier },
      });
      if (insert) {
        editor.current?.insertAtCursor(res.insertText);
        toast.success(`Inserted ${res.insertText}`, { description: res.alreadyPresent ? "Already in your library." : "Added to your .bib with verified metadata." });
      } else toast.success(res.alreadyPresent ? `Already in library as ${res.key}` : `Added ${res.key} to your bibliography`);
      await loadLibrary();
      void refreshCitations();
      void refreshCompliance();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAdding(null);
    }
  };

  const verifyAll = async () => {
    setVerifying(true);
    try {
      const data = await api<{ results: { key: string; status: string; message?: string }[] }>(`/api/projects/${project.id}/citations/verify?titles=1`, { method: "POST" });
      setVerifyResults(Object.fromEntries(data.results.map((r) => [r.key, r])));
      const bad = data.results.filter((r) => r.status !== "verified" && r.status !== "already_verified");
      toast[bad.length ? "warning" : "success"](bad.length ? `${bad.length} reference(s) could not be verified — review them` : "Every reference matches an authoritative record");
      await loadLibrary();
      void refreshCitations();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  const removeCitation = async (key: string) => {
    if (!window.confirm(`Remove ${key} from the library? (Its .bib entry stays — delete it there if you want.)`)) return;
    try {
      await api(`/api/projects/${project.id}/citations/${encodeURIComponent(key)}`, { method: "DELETE" });
      await loadLibrary();
      void refreshCitations();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const importPdf = async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    const id = toast.loading(`Reading ${file.name}…`);
    try {
      const data = await upload<{ candidates: PaperRecord[]; titleGuess?: string }>(`/api/projects/${project.id}/citations/pdf`, form);
      if (!data.candidates.length) toast.warning("No DOI, arXiv id or matching title found in that PDF.", { id });
      else {
        toast.success(`Found ${data.candidates.length} match${data.candidates.length === 1 ? "" : "es"} — pick the right one to add`, { id });
        setResults(data.candidates);
        setView("search");
      }
    } catch (err) {
      toast.error(errorMessage(err), { id });
    }
  };

  const libKeys = new Set(library.map((l) => (l.doi ?? "").toLowerCase()).filter(Boolean));
  const libArxiv = new Set(library.map((l) => l.arxivId ?? "").filter(Boolean));

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 border-b p-1.5 text-xs">
        {(["search", "library"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={cn("flex-1 rounded px-2 py-1 font-medium", view === v ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-muted")}
          >
            {v === "search" ? "Search" : `Library (${library.length})`}
          </button>
        ))}
      </div>

      {view === "search" ? (
        <>
          <form
            className="space-y-2 border-b p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search papers, e.g. retrieval-augmented generation" className="pl-8" aria-label="Search literature" />
            </div>
            <div className="flex flex-wrap gap-1">
              {SOURCES.map((s) => {
                const on = sources.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSources((cur) => (on ? cur.filter((x) => x !== s.id) : [...cur, s.id]))}
                    className={cn("rounded-full border px-2 py-0.5 text-[11px]", on ? "border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground")}
                    aria-pressed={on}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-1.5">
              <Button type="submit" size="sm" className="flex-1" disabled={searching || q.trim().length < 2}>
                {searching ? <Loader2Icon className="animate-spin" /> : <SearchIcon />} Search
              </Button>
              {canEdit && (
                <Button type="button" size="sm" variant="outline" onClick={() => pdfInput.current?.click()} title="Import a paper from its PDF">
                  <FileUpIcon /> PDF
                </Button>
              )}
              <input ref={pdfInput} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && void importPdf(e.target.files[0])} />
            </div>
          </form>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin" data-testid="literature-results">
            {errors.length > 0 && (
              <div className="m-2 rounded border border-warning/40 bg-warning/10 p-2 text-[11px]">
                Some sources did not respond: {errors.join("; ")}
              </div>
            )}
            {results === null && (
              <div className="p-4 text-xs leading-relaxed text-muted-foreground">
                <p className="mb-2 font-medium text-foreground">Real papers only.</p>
                Results come live from OpenAlex, arXiv, Semantic Scholar and Crossref. Inserting a citation fetches the record by its DOI or arXiv id and writes verified BibTeX into your
                bibliography — the AI can only cite keys that exist there.
              </div>
            )}
            {results?.length === 0 && <p className="p-4 text-xs text-muted-foreground">No results. Try different keywords or sources.</p>}
            <ul className="divide-y">
              {results?.map((r) => {
                const ident = identifierFor(r);
                const inLib = (r.doi && libKeys.has(r.doi.toLowerCase())) || (r.arxivId && libArxiv.has(r.arxivId));
                return (
                  <li key={`${r.source}:${r.sourceId}`} className="space-y-1 p-2.5">
                    <p className="text-[13px] leading-snug font-medium">{r.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {authorLine(r.authors)} · {r.year ?? "n.d."}
                      {r.venue ? ` · ${r.venue}` : ""}
                      {typeof r.citationCount === "number" ? ` · ${r.citationCount} cites` : ""}
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant="outline" className="text-[10px]">
                        {r.source}
                      </Badge>
                      {r.arxivId && <span className="font-mono text-[10px] text-muted-foreground">arXiv:{r.arxivId}</span>}
                      {!r.arxivId && r.doi && <span className="max-w-40 truncate font-mono text-[10px] text-muted-foreground">{r.doi}</span>}
                      {r.url && (
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" aria-label="Open paper">
                          <ExternalLinkIcon className="size-3" />
                        </a>
                      )}
                    </div>
                    {canEdit && ident && (
                      <div className="flex gap-1 pt-0.5">
                        <Button size="xs" disabled={adding === ident} onClick={() => add(ident, true)} data-testid="insert-citation">
                          {adding === ident ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} Insert citation
                        </Button>
                        {!inLib && (
                          <Button size="xs" variant="ghost" disabled={adding === ident} onClick={() => add(ident, false)}>
                            Add to library
                          </Button>
                        )}
                        {inLib && <span className="self-center text-[11px] text-success">In library</span>}
                      </div>
                    )}
                    {canEdit && !ident && <p className="text-[11px] text-muted-foreground">No DOI or arXiv id — cannot be cited verifiably.</p>}
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : (
        <>
          {canEdit && (
            <form
              className="flex gap-1.5 border-b p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (manual.trim()) void add(manual.trim(), false).then(() => setManual(""));
              }}
            >
              <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="DOI, arXiv id or URL" aria-label="Add by DOI or arXiv id" className="font-mono text-xs" />
              <Button type="submit" size="sm" variant="outline" disabled={!manual.trim() || !!adding}>
                Add
              </Button>
            </form>
          )}
          <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <span>
              {library.filter((l) => l.verified).length} of {library.length} verified
            </span>
            {canEdit && library.length > 0 && (
              <Button size="xs" variant="ghost" onClick={verifyAll} disabled={verifying}>
                {verifying ? <Loader2Icon className="animate-spin" /> : <ShieldCheckIcon />} Verify all
              </Button>
            )}
          </div>
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto scrollbar-thin">
            {library.length === 0 && <li className="p-4 text-xs text-muted-foreground">No references yet. Search and insert a citation, or upload a .bib file.</li>}
            {library.map((l) => {
              const vr = verifyResults[l.citeKey];
              return (
                <li key={l.id} className="group space-y-0.5 p-2.5">
                  <div className="flex items-start gap-1.5">
                    <button
                      type="button"
                      className="font-mono text-[12px] font-medium text-primary hover:underline"
                      onClick={() => canEdit && editor.current?.insertAtCursor(project.engine === "typst" ? `@${l.citeKey}` : `\\cite{${l.citeKey}}`)}
                      title={canEdit ? "Insert at cursor" : undefined}
                    >
                      {l.citeKey}
                    </button>
                    {l.verified ? (
                      <BadgeCheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" aria-label="Verified metadata" />
                    ) : (
                      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" aria-label="Not verified" />
                    )}
                    {canEdit && (
                      <button type="button" onClick={() => removeCitation(l.citeKey)} className="ml-auto opacity-0 group-hover:opacity-100" aria-label={`Remove ${l.citeKey}`}>
                        <Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
                      </button>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[12px] leading-snug">{l.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {(Array.isArray(l.authors) ? l.authors : []).slice(0, 2).map((a) => String(a).split(",")[0]).join(", ")}
                    {Array.isArray(l.authors) && l.authors.length > 2 ? " et al." : ""} · {l.year ?? "n.d."}
                  </p>
                  {vr && vr.status !== "verified" && vr.status !== "already_verified" && <p className="text-[11px] text-warning">{vr.message ?? vr.status}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
