"use client";

import { CheckIcon, ChevronDownIcon, ChevronUpIcon, SparklesIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace, type Proposal } from "./context";

const ACTION_LABEL: Record<string, string> = {
  grammar: "Grammar & style",
  rewrite: "Rewrite",
  shorten: "Shorten",
  draft: "Draft",
  fix_error: "AI Fix Error",
  equation: "Equation from photo",
  caption: "Caption",
  autoformat: "Auto-Format to venue",
  table: "Data → table",
  chart: "Data → chart",
  disclosure: "AI disclosure",
};

type Decision = "accept" | "reject";

export function DiffCards({ proposals, onDecided }: { proposals: Proposal[]; onDecided: (result: { status: string; version?: number; content?: string }, p: Proposal) => void | Promise<void> }) {
  const { project, canEdit, jumpTo, flushSaves } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, Record<string, Decision>>>({});
  const [busy, setBusy] = useState<string | null>(null);

  if (!proposals.length) return null;

  const setHunk = (pid: string, hid: string, d: Decision) => setDecisions((all) => ({ ...all, [pid]: { ...all[pid], [hid]: d } }));

  const submit = async (p: Proposal, mode: "selected" | "all" | "none") => {
    const chosen = decisions[p.id] ?? {};
    const accepted = mode === "all" ? p.hunks.map((h) => h.id) : mode === "none" ? [] : p.hunks.filter((h) => chosen[h.id] === "accept").map((h) => h.id);
    setBusy(p.id);
    try {
      await flushSaves();
      const result = await api<{ status: string; version?: number; content?: string }>(`/api/projects/${project.id}/ai/proposals/${p.id}`, {
        method: "POST",
        body: { acceptedHunkIds: accepted },
      });
      toast.success(
        result.status === "rejected" ? "Proposal rejected — nothing changed" : `Applied ${accepted.length} of ${p.hunks.length} change${p.hunks.length === 1 ? "" : "s"}`,
      );
      await onDecided(result, p);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-h-[48%] shrink-0 overflow-hidden border-t bg-card" data-testid="diff-cards">
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-xs font-medium hover:bg-muted/60"
      >
        <SparklesIcon className="size-3.5 text-primary" />
        {proposals.length} AI proposal{proposals.length === 1 ? "" : "s"} awaiting review
        <span className="font-normal text-muted-foreground">— nothing is applied until you accept it</span>
        {collapsed ? <ChevronUpIcon className="ml-auto size-4" /> : <ChevronDownIcon className="ml-auto size-4" />}
      </button>
      {!collapsed && (
        <div className="max-h-[calc(48vh-2rem)] space-y-3 overflow-y-auto p-3 scrollbar-thin">
          {proposals.map((p) => {
            const chosen = decisions[p.id] ?? {};
            const nAccepted = p.hunks.filter((h) => chosen[h.id] === "accept").length;
            const nDecided = p.hunks.filter((h) => chosen[h.id]).length;
            return (
              <article key={p.id} className="rounded-lg border bg-background shadow-xs" data-testid="proposal">
                <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                  <Badge variant="secondary">{ACTION_LABEL[p.actionType] ?? p.actionType}</Badge>
                  <button type="button" className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => jumpTo(p.filePath, (p.hunks[0]?.oldStart ?? 0) + 1)}>
                    {p.filePath}
                  </button>
                  <span className="text-xs text-muted-foreground">
                    {p.hunks.length} change{p.hunks.length === 1 ? "" : "s"} · {p.provider === "paperforge" ? "deterministic" : p.model}
                    {p.creditsCharged ? ` · ${p.creditsCharged} credit${p.creditsCharged === 1 ? "" : "s"}` : ""}
                  </span>
                  {canEdit && (
                    <div className="ml-auto flex items-center gap-1">
                      <Button size="xs" variant="ghost" disabled={busy === p.id} onClick={() => submit(p, "none")}>
                        Reject all
                      </Button>
                      {nDecided > 0 && nDecided < p.hunks.length + 1 && (
                        <Button size="xs" variant="outline" disabled={busy === p.id} onClick={() => submit(p, "selected")}>
                          Apply {nAccepted} selected
                        </Button>
                      )}
                      <Button size="xs" disabled={busy === p.id} onClick={() => submit(p, "all")} data-testid="accept-all">
                        <CheckIcon /> Accept all
                      </Button>
                    </div>
                  )}
                </header>
                {p.warnings.length > 0 && (
                  <ul className="space-y-0.5 border-b bg-warning/10 px-3 py-1.5 text-xs">
                    {p.warnings.map((w, i) => (
                      <li key={i} className="flex gap-1.5">
                        <TriangleAlertIcon className="mt-0.5 size-3 shrink-0 text-warning" />
                        {w}
                      </li>
                    ))}
                  </ul>
                )}
                {p.citationsUsed.length > 0 && (
                  <div className="border-b px-3 py-1.5 text-xs text-muted-foreground">
                    Cites (all verified from your library or live search):{" "}
                    {p.citationsUsed.map((c) => (
                      <span key={c.key} className="mr-1.5 font-mono text-foreground">
                        {c.key}
                      </span>
                    ))}
                  </div>
                )}
                <div className="divide-y">
                  {p.hunks.map((h) => {
                    const d = chosen[h.id];
                    return (
                      <div key={h.id} className={cn("group relative", d === "reject" && "opacity-50")}>
                        <div className="flex items-center gap-2 bg-muted/40 px-3 py-1 text-[11px] text-muted-foreground">
                          <button type="button" className="hover:underline" onClick={() => jumpTo(p.filePath, h.oldStart + 1)}>
                            Line {h.oldStart + 1}
                            {h.oldLines.length > 1 ? `–${h.oldStart + h.oldLines.length}` : ""}
                          </button>
                          {canEdit && (
                            <div className="ml-auto flex gap-1">
                              <Button
                                size="xs"
                                variant={d === "reject" ? "secondary" : "ghost"}
                                aria-pressed={d === "reject"}
                                onClick={() => setHunk(p.id, h.id, "reject")}
                                aria-label="Reject this change"
                              >
                                <XIcon /> Reject
                              </Button>
                              <Button
                                size="xs"
                                variant={d === "accept" ? "default" : "ghost"}
                                aria-pressed={d === "accept"}
                                onClick={() => setHunk(p.id, h.id, "accept")}
                                aria-label="Accept this change"
                              >
                                <CheckIcon /> Accept
                              </Button>
                            </div>
                          )}
                        </div>
                        <pre className="overflow-x-auto px-0 py-1 font-mono text-[12px] leading-5">
                          {h.contextBefore.map((l, i) => (
                            <div key={`b${i}`} className="px-3 text-muted-foreground">
                              {"  "}
                              {l || " "}
                            </div>
                          ))}
                          {h.oldLines.map((l, i) => (
                            <div key={`o${i}`} className="bg-destructive/10 px-3 text-destructive line-through decoration-destructive/40">
                              {"- "}
                              {l || " "}
                            </div>
                          ))}
                          {h.newLines.map((l, i) => (
                            <div key={`n${i}`} className="bg-success/12 px-3 text-success">
                              {"+ "}
                              {l || " "}
                            </div>
                          ))}
                          {h.contextAfter.map((l, i) => (
                            <div key={`a${i}`} className="px-3 text-muted-foreground">
                              {"  "}
                              {l || " "}
                            </div>
                          ))}
                        </pre>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
