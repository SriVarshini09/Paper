"use client";

import {
  ArrowLeftIcon,
  AwardIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeOffIcon,
  FileArchiveIcon,
  FileTextIcon,
  FileTypeIcon,
  Loader2Icon,
  PlayIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, ApiError, download, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace, type Proposal, type VenueOption, type WsPerson } from "./context";

export function TopBar({
  venues,
  people,
  onPeopleChange,
  autoCompile,
  setAutoCompile,
}: {
  venues: VenueOption[];
  people: WsPerson[];
  onPeopleChange: () => Promise<void>;
  autoCompile: boolean;
  setAutoCompile: (v: boolean) => void;
}) {
  const { project, canEdit, compile, runCompile, updateProject, addProposal, refreshCompliance, me, capabilities, flushSaves } = useWorkspace();
  const [title, setTitle] = useState(project.title);
  const [switching, setSwitching] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);

  const saveTitle = async () => {
    const t = title.trim();
    if (!t || t === project.title) return setTitle(project.title);
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", body: { title: t } });
      updateProject({ title: t });
    } catch (err) {
      toast.error(errorMessage(err));
      setTitle(project.title);
    }
  };

  const switchVenue = async (venueId: string) => {
    if (venueId === project.venueId) return;
    setSwitching(true);
    try {
      await flushSaves();
      const res = await api<{ proposal: Proposal; warnings: string[] }>(`/api/projects/${project.id}/autoformat`, { method: "POST", body: { venueId } });
      const v = venues.find((x) => x.id === venueId);
      updateProject({ venueId, venueName: v?.shortName ?? venueId, blindMode: v ? v.blindReview === "double" : project.blindMode });
      addProposal(res.proposal);
      await refreshCompliance();
      toast.success(`Venue set to ${v?.name ?? venueId}`, {
        description: "Auto-Format proposed the new template as a diff. A snapshot of your current version was saved.",
      });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSwitching(false);
    }
  };

  const toggleBlind = async (blind: boolean) => {
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", body: { blindMode: blind } });
      updateProject({ blindMode: blind });
      await refreshCompliance();
      toast.success(blind ? "Blind review on — the compliance checker now flags identifying details" : "Blind review off", {
        action: canEdit ? { label: "Re-format", onClick: () => void api<{ proposal: Proposal }>(`/api/projects/${project.id}/autoformat`, { method: "POST", body: {} }).then((r) => addProposal(r.proposal)) } : undefined,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const doExport = async (format: "pdf" | "zip" | "docx" | "certificate") => {
    setExporting(format);
    try {
      await flushSaves();
      await download(`/api/projects/${project.id}/export?format=${format}`, `${project.title}.${format === "certificate" ? "pdf" : format}`);
      if (format === "certificate") void refreshCompliance();
    } catch (err) {
      if (err instanceof ApiError && err.code === "upgrade_required")
        toast.error(err.message, { action: { label: "Upgrade", onClick: () => window.open("/settings/billing", "_blank") } });
      else if (err instanceof ApiError && err.status === 422) toast.error("The PDF did not compile — fix the errors shown in the editor first.");
      else toast.error(errorMessage(err));
    } finally {
      setExporting(null);
    }
  };

  const latexDisabled = project.engine === "latex" && !capabilities.latex;
  const errCount = compile.diagnostics.filter((d) => d.severity === "error").length;

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-background px-2">
      <Link href="/projects" className="flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="All projects">
        <ArrowLeftIcon className="size-4" />
        <LogoMark className="size-5" />
      </Link>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        readOnly={!canEdit}
        aria-label="Paper title"
        className="min-w-0 max-w-[28ch] flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-display text-[15px] font-semibold outline-none hover:bg-muted/60 focus:bg-muted/60"
      />

      <div className="flex items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" size="sm" disabled={!canEdit || switching} className="gap-1" data-testid="venue-select" />}
          >
            {switching ? <Loader2Icon className="animate-spin" /> : null}
            <span className="max-w-40 truncate">{project.venueName}</span>
            <ChevronDownIcon className="size-3.5 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-80" align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Switch venue (auto-formats as a reviewable diff)</DropdownMenuLabel>
              {venues.map((v) => (
                <DropdownMenuItem key={v.id} onClick={() => switchVenue(v.id)} className={cn("flex-col items-start gap-0", v.id === project.venueId && "bg-accent")} data-venue={v.id}>
                  <span className="font-medium">{v.name}</span>
                  <span className="line-clamp-1 text-[11px] text-muted-foreground">{v.description}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger render={<label className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted" />}>
            <EyeOffIcon className="size-3.5" />
            <span className="max-xl:hidden">Blind</span>
            <Switch checked={project.blindMode} onCheckedChange={(c) => toggleBlind(!!c)} disabled={!canEdit} size="sm" aria-label="Blind review mode" />
          </TooltipTrigger>
          <TooltipContent>Double-blind review: anonymize authors and flag self-identifying text</TooltipContent>
        </Tooltip>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {me && (
          <Link href="/settings/billing" className="hidden items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted lg:flex" title="AI credits remaining this month">
            <SparklesIcon className="size-3.5 text-primary" />
            <span className="tabular-nums">{me.byok ? "Own key" : `${me.plan.creditsRemaining} credits`}</span>
          </Link>
        )}

        <div className="flex items-center">
          <Button size="sm" onClick={() => runCompile(project.engine === "latex")} disabled={compile.running || latexDisabled} className="rounded-r-none" data-testid="compile">
            {compile.running ? <Loader2Icon className="animate-spin" /> : <PlayIcon />}
            {compile.running ? "Compiling" : "Compile"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" className="rounded-l-none border-l border-primary-foreground/20 px-1.5" aria-label="Compile options" />}>
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuCheckboxItem checked={autoCompile} onCheckedChange={(c) => setAutoCompile(!!c)}>
                Auto-compile after edits
              </DropdownMenuCheckboxItem>
              {project.engine === "typst" && capabilities.latex && <DropdownMenuItem onClick={() => runCompile(true)}>Compile on the sandboxed service</DropdownMenuItem>}
              {project.engine === "latex" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>LaTeX engine</DropdownMenuLabel>
                  {(["pdflatex", "xelatex", "lualatex"] as const).map((e) => (
                    <DropdownMenuCheckboxItem
                      key={e}
                      checked={project.latexEngine === e}
                      disabled={!canEdit}
                      onCheckedChange={() =>
                        void api(`/api/projects/${project.id}`, { method: "PATCH", body: { latexEngine: e } })
                          .then(() => updateProject({ latexEngine: e }))
                          .catch((err) => toast.error(errorMessage(err)))
                      }
                    >
                      {e}
                    </DropdownMenuCheckboxItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {compile.ok === false && !compile.running && (
          <span className="flex items-center gap-1 text-xs text-destructive" title="Compile errors">
            <TriangleAlertIcon className="size-3.5" /> {errCount || "!"}
          </span>
        )}
        {latexDisabled && <span className="text-[11px] text-warning">LaTeX compiler offline</span>}

        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={!!exporting} data-testid="export" />}>
            {exporting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />} Export
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onClick={() => doExport("pdf")} data-testid="export-pdf">
              <FileTextIcon /> Submission PDF
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => doExport("zip")}>
              <FileArchiveIcon /> {project.engine === "typst" ? "Typst" : "LaTeX"} source (.zip)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => doExport("docx")}>
              <FileTypeIcon /> Word document (.docx)
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => doExport("certificate")}>
              <AwardIcon /> Compliance Certificate
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
          <Share2Icon /> Share
          {people.length > 1 && <span className="ml-0.5 rounded-full bg-muted px-1.5 text-[10px] tabular-nums">{people.length}</span>}
        </Button>
        <ThemeToggle />
      </div>
      <ShareDialog open={shareOpen} onOpenChange={setShareOpen} people={people} onChange={onPeopleChange} />
    </header>
  );
}

function ShareDialog({ open, onOpenChange, people, onChange }: { open: boolean; onOpenChange: (o: boolean) => void; people: WsPerson[]; onChange: () => Promise<void> }) {
  const { project } = useWorkspace();
  const isOwner = project.role === "OWNER";
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"EDITOR" | "COMMENTER">("EDITOR");
  const [busy, setBusy] = useState(false);
  const [invites, setInvites] = useState<{ id: string; email: string; role: string }[]>([]);

  const loadInvites = async () => {
    try {
      const data = await api<{ invites: { id: string; email: string; role: string }[] }>(`/api/projects/${project.id}/members`);
      setInvites(data.invites);
    } catch {
      // ignore
    }
  };

  const invite = async () => {
    setBusy(true);
    try {
      const res = await api<{ status: "added" | "invited" }>(`/api/projects/${project.id}/members`, { method: "POST", body: { email, role } });
      toast.success(res.status === "added" ? `${email} now has access` : `Invitation sent to ${email}`);
      setEmail("");
      await Promise.all([onChange(), loadInvites()]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (memberId: string, r: string) => {
    try {
      await api(`/api/projects/${project.id}/members/${memberId}`, { method: "PATCH", body: { role: r } });
      await onChange();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (memberId: string) => {
    try {
      await api(`/api/projects/${project.id}/members/${memberId}`, { method: "DELETE" });
      await Promise.all([onChange(), loadInvites()]);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (o) void loadInvites();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share “{project.title}”</DialogTitle>
          <DialogDescription>Editors can change files and accept AI edits. Commenters can read, compile and comment.</DialogDescription>
        </DialogHeader>
        {isOwner && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void invite();
            }}
          >
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="colleague@university.edu" aria-label="Email" />
            <select value={role} onChange={(e) => setRole(e.target.value as "EDITOR" | "COMMENTER")} className="h-8 rounded-lg border bg-transparent px-2 text-sm" aria-label="Role">
              <option value="EDITOR">Editor</option>
              <option value="COMMENTER">Commenter</option>
            </select>
            <Button type="submit" disabled={busy || !email}>
              {busy && <Loader2Icon className="animate-spin" />} Invite
            </Button>
          </form>
        )}
        <ul className="divide-y rounded-lg border">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{(p.name || p.email).slice(0, 1).toUpperCase()}</div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.name || p.email}</p>
                <p className="truncate text-xs text-muted-foreground">{p.email}</p>
              </div>
              {p.role === "OWNER" || !isOwner || !p.memberId ? (
                <span className="text-xs text-muted-foreground capitalize">{p.role.toLowerCase()}</span>
              ) : (
                <>
                  <select value={p.role} onChange={(e) => changeRole(p.memberId!, e.target.value)} className="h-7 rounded-md border bg-transparent px-1.5 text-xs" aria-label={`Role for ${p.email}`}>
                    <option value="EDITOR">Editor</option>
                    <option value="COMMENTER">Commenter</option>
                  </select>
                  <Button variant="ghost" size="icon-xs" onClick={() => remove(p.memberId!)} aria-label={`Remove ${p.email}`}>
                    <Trash2Icon />
                  </Button>
                </>
              )}
            </li>
          ))}
          {invites.map((i) => (
            <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm text-muted-foreground">
              <div className="flex size-7 items-center justify-center rounded-full border border-dashed text-xs">?</div>
              <div className="min-w-0 flex-1">
                <p className="truncate">{i.email}</p>
                <p className="text-xs">Invitation pending · {i.role.toLowerCase()}</p>
              </div>
              {isOwner && (
                <Button variant="ghost" size="icon-xs" onClick={() => remove(i.id)} aria-label={`Cancel invite for ${i.email}`}>
                  <Trash2Icon />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
