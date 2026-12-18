"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CircleCheckIcon, CircleXIcon, EllipsisIcon, EyeOffIcon, FileTextIcon, LoaderCircleIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { ImportDialog, NewProjectDialog } from "./project-dialogs";

export interface ProjectSummary {
  id: string;
  title: string;
  venueId: string;
  venueName: string;
  engine: string;
  role: string;
  blindMode: boolean;
  updatedAt: string;
  createdAt: string;
  lastCompile: { ok: boolean; at?: string; pages?: number } | null;
}

type Filter = "all" | "mine" | "shared";

const ROLE_LABEL: Record<string, string> = { OWNER: "Owner", EDITOR: "Editor", COMMENTER: "Commenter" };

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 60) return "just now";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86_400 * 30) return rtf.format(Math.round(diff / 86_400), "day");
  return new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });
}

function CompileStatus({ c }: { c: ProjectSummary["lastCompile"] }) {
  if (!c) return <span className="text-muted-foreground">Not compiled yet</span>;
  return c.ok ? (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <CircleCheckIcon className="size-3.5 text-success" aria-hidden />
      {c.pages ? `${c.pages} page${c.pages === 1 ? "" : "s"}` : "Compiled"}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-destructive">
      <CircleXIcon className="size-3.5" aria-hidden />
      Compile failed
    </span>
  );
}

function ProjectCard({ p, onDelete }: { p: ProjectSummary; onDelete: (p: ProjectSummary) => void }) {
  const router = useRouter();
  return (
    <li className="group relative flex flex-col gap-3 rounded-xl border border-border bg-card p-4 transition-shadow hover:border-primary/40 hover:shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <FileTextIcon className="size-4" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link href={`/projects/${p.id}`} className="truncate font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50">
            {p.title}
          </Link>
          <span className="text-xs text-muted-foreground" suppressHydrationWarning>
            Edited {relativeTime(p.updatedAt)}
          </span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon-sm" className="relative z-10 -mt-1 -mr-1" aria-label={`Actions for ${p.title}`}>
                <EllipsisIcon />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => router.push(`/projects/${p.id}`)}>Open</DropdownMenuItem>
            {p.role === "OWNER" ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => onDelete(p)}>
                  <Trash2Icon />
                  Delete…
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary">{p.venueName}</Badge>
        <Badge variant="outline">{p.engine === "typst" ? "Typst" : "LaTeX"}</Badge>
        {p.blindMode ? (
          <Badge variant="outline" className="gap-1">
            <EyeOffIcon /> Blind
          </Badge>
        ) : null}
        {p.role !== "OWNER" ? <Badge variant="outline">Shared · {ROLE_LABEL[p.role] ?? p.role}</Badge> : null}
      </div>
      <div className="mt-auto text-xs">
        <CompileStatus c={p.lastCompile} />
      </div>
    </li>
  );
}

export function ProjectList({ projects: initial }: { projects: ProjectSummary[] }) {
  const router = useRouter();
  const [projects, setProjects] = useState(initial);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [toDelete, setToDelete] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const hasShared = projects.some((p) => p.role !== "OWNER");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (filter === "mine" && p.role !== "OWNER") return false;
      if (filter === "shared" && p.role === "OWNER") return false;
      return !q || p.title.toLowerCase().includes(q) || p.venueName.toLowerCase().includes(q);
    });
  }, [projects, query, filter]);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`/api/projects/${toDelete.id}`, { method: "DELETE" });
      setProjects((ps) => ps.filter((p) => p.id !== toDelete.id));
      toast.success(`Deleted “${toDelete.title}”`);
      setToDelete(null);
      router.refresh();
    } catch (err) {
      toast.error("Could not delete the paper", { description: errorMessage(err) });
    } finally {
      setDeleting(false);
    }
  }

  if (projects.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <FileTextIcon className="size-5" aria-hidden />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-xl font-semibold">No papers yet</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            Import a project from OpenAI Prism or Overleaf, or start from an official venue template.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <ImportDialog label="Import from Prism" />
          <NewProjectDialog label="Start a new paper" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input placeholder="Search papers" aria-label="Search papers" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 pl-8" />
        </div>
        {hasShared ? (
          <div role="tablist" aria-label="Filter papers" className="inline-flex w-fit rounded-lg bg-muted p-[3px] text-sm">
            {(["all", "mine", "shared"] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  "rounded-md px-2.5 py-1 capitalize transition-colors",
                  filter === f ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {f === "mine" ? "Owned by me" : f === "shared" ? "Shared with me" : "All"}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {visible.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {visible.map((p) => (
            <ProjectCard key={p.id} p={p} onDelete={setToDelete} />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">No papers match “{query}”.</p>
      )}

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && !deleting && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete “{toDelete?.title}”?</DialogTitle>
            <DialogDescription>
              This permanently deletes the paper, its files, snapshots, comments and AI history for you and every collaborator. Export the source
              first if you might need it. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <LoaderCircleIcon className="animate-spin" /> : <Trash2Icon />}
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
