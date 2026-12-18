"use client";

import { BookOpenIcon, FilesIcon, PanelRightCloseIcon, PanelRightOpenIcon, ScaleIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CodeEditor, type CodeEditorHandle, type EditorDiagnostic, type LineHighlight } from "@/components/editor/code-editor";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { AssistantDrawer } from "./assistant-drawer";
import {
  WorkspaceContext,
  type Capabilities,
  type CompileState,
  type Compliance,
  type MeInfo,
  type Proposal,
  type VenueOption,
  type WorkspaceApi,
  type WsFile,
  type WsPerson,
  type WsProject,
} from "./context";
import { DiffCards } from "./diff-cards";
import { EditorHeader } from "./editor-header";
import { FilesPanel } from "./files-panel";
import { LiteraturePanel } from "./literature-panel";
import { PdfViewer, type PdfPin } from "./pdf-viewer";
import { RulesPanel } from "./rules-panel";
import { TopBar } from "./top-bar";

export interface WorkspaceProps {
  initial: { project: WsProject; files: WsFile[]; people: WsPerson[]; me: { id: string; role: WsProject["role"] } };
  venues: VenueOption[];
  capabilities: Capabilities;
}

interface CompileResponse {
  ok: boolean;
  at: string;
  durationMs?: number;
  pages?: number;
  diagnostics: CompileState["diagnostics"];
  log?: string;
  hasPdf: boolean;
  compliance: Compliance;
}

type LeftTab = "files" | "literature" | "rules";
type AiTab = "coauthor" | "reviewer" | "comments" | "history";

export function Workspace({ initial, venues, capabilities }: WorkspaceProps) {
  const params = useSearchParams();
  const [project, setProject] = useState<WsProject>(initial.project);
  const [files, setFiles] = useState<WsFile[]>(initial.files);
  const [people, setPeople] = useState<WsPerson[]>(initial.people);
  const [activePath, setActivePath] = useState(initial.project.mainFile);
  const [openPaths, setOpenPaths] = useState<string[]>([initial.project.mainFile]);
  const [visual, setVisual] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("files");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [aiTab, setAiTab] = useState<AiTab>("coauthor");
  const [compliance, setCompliance] = useState<Compliance | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [citeKeys, setCiteKeys] = useState<WorkspaceApi["citeKeys"]>([]);
  const [me, setMe] = useState<MeInfo | null>(null);
  const [cursorLine, setCursorLine] = useState(1);
  const [autoCompile, setAutoCompile] = useState(true);
  const [pdfPins, setPdfPins] = useState<PdfPin[]>([]);
  const [pendingAnchor, setPendingAnchor] = useState<{ page: number; x: number; y: number } | null>(null);
  const lastCompile = initial.project.lastCompile as { ok?: boolean; at?: string; diagnostics?: CompileState["diagnostics"]; stats?: { pages?: number } } | null;
  const [compile, setCompile] = useState<CompileState>({
    running: false,
    ok: lastCompile?.ok ?? null,
    at: lastCompile?.at,
    pages: lastCompile?.stats?.pages,
    diagnostics: lastCompile?.diagnostics ?? [],
    pdfVersion: 1,
    hasPdf: !!lastCompile?.ok,
  });
  const editor = useRef<CodeEditorHandle>(null);
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const savingChain = useRef(new Map<string, Promise<void>>());
  const compileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const compiling = useRef(false);
  const filesRef = useRef(files);
  filesRef.current = files;

  const canEdit = project.role !== "COMMENTER";
  const pid = project.id;

  const activeFile = files.find((f) => f.path === activePath);

  // ─────────────── data loading ───────────────
  const refreshFiles = useCallback(async () => {
    const data = await api<{ project: WsProject & { lastCompile: unknown }; files: WsFile[]; people: WsPerson[] }>(`/api/projects/${pid}`);
    setFiles(data.files);
    setPeople(data.people);
    setProject((p) => ({ ...p, ...data.project }));
  }, [pid]);

  const refreshProposals = useCallback(async () => {
    const data = await api<{ proposals: Proposal[] }>(`/api/projects/${pid}/ai/proposals?status=pending`);
    setProposals(data.proposals);
  }, [pid]);

  const refreshCitations = useCallback(async () => {
    const data = await api<{ citations: { citeKey: string; title: string; verified: boolean }[] }>(`/api/projects/${pid}/citations`);
    setCiteKeys(data.citations.map((c) => ({ key: c.citeKey, title: c.title, verified: c.verified })));
  }, [pid]);

  const refreshCompliance = useCallback(async () => {
    const data = await api<{ compliance: Compliance }>(`/api/projects/${pid}/compliance`);
    setCompliance(data.compliance);
  }, [pid]);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api<MeInfo>("/api/me"));
    } catch {
      // not fatal
    }
  }, []);

  const refreshPins = useCallback(async () => {
    try {
      const data = await api<{ comments: { id: string; pdfPage: number | null; pdfX: number | null; pdfY: number | null; resolved: boolean; parentId: string | null }[] }>(`/api/projects/${pid}/comments`);
      setPdfPins(
        data.comments
          .filter((c) => !c.parentId && c.pdfPage && c.pdfX !== null && c.pdfY !== null)
          .map((c) => ({ id: c.id, page: c.pdfPage!, x: c.pdfX!, y: c.pdfY!, resolved: c.resolved })),
      );
    } catch {
      // ignore
    }
  }, [pid]);

  // ─────────────── compile ───────────────
  const runCompile = useCallback(
    async (full = false) => {
      if (compiling.current) return;
      compiling.current = true;
      setCompile((c) => ({ ...c, running: true }));
      try {
        const res = await api<CompileResponse>(`/api/projects/${pid}/compile${full ? "?full=1" : ""}`, { method: "POST" });
        setCompile((c) => ({
          running: false,
          ok: res.ok,
          at: res.at,
          durationMs: res.durationMs,
          pages: res.pages,
          diagnostics: res.diagnostics,
          log: res.log,
          hasPdf: res.hasPdf || c.hasPdf,
          pdfVersion: res.hasPdf ? c.pdfVersion + 1 : c.pdfVersion,
        }));
        setCompliance(res.compliance);
        if (!res.ok) {
          const err = res.diagnostics.find((d) => d.severity === "error");
          toast.error("Compile failed", { description: err ? `${err.file ?? ""}${err.line ? `:${err.line}` : ""} ${err.message}` : undefined });
        }
      } catch (err) {
        setCompile((c) => ({ ...c, running: false }));
        toast.error(errorMessage(err));
      } finally {
        compiling.current = false;
      }
    },
    [pid],
  );

  const scheduleCompile = useCallback(() => {
    if (!autoCompile) return;
    if (compileTimer.current) clearTimeout(compileTimer.current);
    compileTimer.current = setTimeout(() => void runCompile(), project.engine === "typst" ? 600 : 2500);
  }, [autoCompile, runCompile, project.engine]);

  // ─────────────── saving ───────────────
  const saveFile = useCallback(
    async (path: string) => {
      const prev = savingChain.current.get(path) ?? Promise.resolve();
      const next = prev.then(async () => {
        const f = filesRef.current.find((x) => x.path === path);
        if (!f || f.binary || f.content === undefined) return;
        try {
          const res = await api<{ file: WsFile }>(`/api/projects/${pid}/files/${path.split("/").map(encodeURIComponent).join("/")}`, {
            method: "PUT",
            body: { content: f.content, expectedVersion: f.version },
          });
          setFiles((fs) => fs.map((x) => (x.path === path ? { ...x, version: res.file.version, size: res.file.size } : x)));
          scheduleCompile();
        } catch (err) {
          if (err instanceof ApiError && err.code === "version_conflict") {
            const details = err.details as { content?: string; currentVersion?: number } | undefined;
            toast.warning(`${path} was changed elsewhere`, {
              description: "Your latest keystrokes were not saved. Load the newest version?",
              action: {
                label: "Load latest",
                onClick: () => {
                  if (details?.content !== undefined) setFiles((fs) => fs.map((x) => (x.path === path ? { ...x, content: details.content, version: details.currentVersion ?? x.version } : x)));
                  else void refreshFiles();
                },
              },
              duration: 15000,
            });
          } else toast.error(`Could not save ${path}: ${errorMessage(err)}`);
        }
      });
      savingChain.current.set(path, next);
      await next;
    },
    [pid, scheduleCompile, refreshFiles],
  );

  const flushSaves = useCallback(async () => {
    const pending = [...saveTimers.current.entries()];
    for (const [path, t] of pending) {
      clearTimeout(t);
      saveTimers.current.delete(path);
      await saveFile(path);
    }
    await Promise.all([...savingChain.current.values()]);
  }, [saveFile]);

  const onChange = useCallback(
    (content: string) => {
      const path = activePath;
      setFiles((fs) => fs.map((f) => (f.path === path ? { ...f, content } : f)));
      const t = saveTimers.current.get(path);
      if (t) clearTimeout(t);
      saveTimers.current.set(
        path,
        setTimeout(() => {
          saveTimers.current.delete(path);
          void saveFile(path);
        }, 900),
      );
    },
    [activePath, saveFile],
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saveTimers.current.size) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Initial load (each refresh sets state after its request resolves).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshProposals();
    void refreshCitations();
    void refreshCompliance();
    void refreshMe();
    void refreshPins();
    if (params.get("imported") === "1" || !lastCompile) void runCompile();
    if (params.get("imported") === "1") {
      toast.success("Project imported", {
        description: `Compiling a first preview now. Choose your target venue (currently ${initial.project.venueName}) in the top bar to auto-format it.`,
        duration: 10000,
      });
      window.history.replaceState(null, "", `/projects/${initial.project.id}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─────────────── navigation ───────────────
  const openFile = useCallback(
    (path: string, line?: number) => {
      const f = filesRef.current.find((x) => x.path === path);
      if (!f) return;
      if (f.binary) {
        window.open(`/api/projects/${pid}/files/${path.split("/").map(encodeURIComponent).join("/")}`, "_blank", "noopener");
        return;
      }
      setActivePath(path);
      setOpenPaths((p) => (p.includes(path) ? p : [...p, path]));
      if (line) setTimeout(() => editor.current?.scrollToLine(line), 60);
    },
    [pid],
  );

  const jumpTo = useCallback((path: string, line: number) => openFile(path, line), [openFile]);

  const closeTab = (path: string) => {
    setOpenPaths((p) => {
      const next = p.filter((x) => x !== path);
      if (path === activePath) setActivePath(next[next.length - 1] ?? project.mainFile);
      return next.length ? next : [project.mainFile];
    });
  };

  // ─────────────── editor decorations ───────────────
  const fixWithAi = useCallback(
    async (d: { message: string; line: number }) => {
      await flushSaves();
      const id = toast.loading("Asking the AI to fix this error…");
      try {
        const { proposal } = await api<{ proposal: Proposal }>(`/api/projects/${pid}/ai/edit`, {
          method: "POST",
          body: { action: "fix_error", filePath: activePath, diagnostic: { message: d.message, line: d.line, log: compile.log?.slice(-6000) } },
        });
        setProposals((p) => [proposal, ...p]);
        toast.success("Fix proposed — review the diff", { id });
        void refreshMe();
      } catch (err) {
        toast.error(errorMessage(err), { id });
      }
    },
    [activePath, compile.log, flushSaves, pid, refreshMe],
  );

  const diagnostics = useMemo<EditorDiagnostic[]>(() => {
    const out: EditorDiagnostic[] = [];
    for (const d of compile.diagnostics) {
      if (!d.line || !d.file) continue;
      const file = d.file.replace(/^\.\//, "");
      if (file !== activePath) continue;
      out.push({
        line: d.line,
        severity: d.severity,
        message: d.message,
        source: "compiler",
        action: d.severity === "error" && canEdit ? { label: "AI Fix Error", run: () => void fixWithAi({ message: d.message, line: d.line! }) } : undefined,
      });
    }
    for (const c of compliance?.checks ?? []) {
      if (c.status === "pass" || c.status === "info") continue;
      for (const loc of c.locations ?? []) {
        if (loc.file !== activePath) continue;
        out.push({ line: loc.line, severity: c.status === "fail" ? "error" : "warning", message: `${c.label}: ${c.message}`, source: "venue rules" });
      }
    }
    return out;
  }, [compile.diagnostics, compliance, activePath, canEdit, fixWithAi]);

  const highlights = useMemo<LineHighlight[]>(
    () =>
      proposals
        .filter((p) => p.filePath === activePath)
        // Hunk.oldStart is 0-based; editor lines are 1-based. Pure insertions mark the line they follow.
        .flatMap((p) => p.hunks.map((h) => ({ from: Math.max(1, h.oldStart + (h.oldLines.length ? 1 : 0)), to: h.oldStart + Math.max(1, h.oldLines.length), kind: "proposal" as const }))),
    [proposals, activePath],
  );

  const labels = useMemo(() => {
    const out = new Set<string>();
    for (const f of files) {
      if (!f.content) continue;
      for (const m of f.content.matchAll(project.engine === "latex" ? /\\label\{([^}]+)\}/g : /<([A-Za-z0-9_:.\-]+)>/g)) out.add(m[1]);
    }
    return [...out];
  }, [files, project.engine]);

  const ctx: WorkspaceApi = {
    meId: initial.me.id,
    project,
    files,
    activePath,
    canEdit,
    capabilities,
    me,
    compliance,
    compile,
    proposals,
    citeKeys,
    editor,
    cursorLine,
    openFile,
    jumpTo,
    refreshFiles,
    refreshProposals,
    refreshCitations,
    refreshCompliance,
    refreshMe,
    runCompile,
    updateProject: (patch) => setProject((p) => ({ ...p, ...patch })),
    addProposal: (p) => setProposals((list) => [p, ...list.filter((x) => x.id !== p.id)]),
    setLeftTab,
    openAssistant: (tab) => {
      setDrawerOpen(true);
      if (tab) setAiTab(tab);
    },
    flushSaves,
  };

  const onProposalDecided = useCallback(
    async (result: { status: string; version?: number; content?: string }, proposal: Proposal) => {
      if (result.content !== undefined && result.version !== undefined) {
        setFiles((fs) => fs.map((f) => (f.path === proposal.filePath ? { ...f, content: result.content, version: result.version! } : f)));
      }
      setProposals((p) => p.filter((x) => x.id !== proposal.id));
      if (result.status !== "rejected") {
        await refreshFiles();
        void refreshCitations();
        void runCompile();
      }
    },
    [refreshFiles, refreshCitations, runCompile],
  );

  return (
    <WorkspaceContext.Provider value={ctx}>
      <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
        <TopBar
          venues={venues}
          people={people}
          onPeopleChange={refreshFiles}
          autoCompile={autoCompile}
          setAutoCompile={setAutoCompile}
        />
        <div className="flex min-h-0 flex-1">
          {/* Left sidebar */}
          <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar max-lg:hidden 2xl:w-72">
            <nav className="grid grid-cols-3 gap-1 border-b p-1.5" aria-label="Sidebar">
              {(
                [
                  ["files", "Files", FilesIcon],
                  ["literature", "Literature", BookOpenIcon],
                  ["rules", "Venue Rules", ScaleIcon],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLeftTab(id)}
                  className={cn(
                    "flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] font-medium text-muted-foreground transition hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    leftTab === id && "bg-sidebar-accent text-sidebar-accent-foreground",
                  )}
                  aria-pressed={leftTab === id}
                >
                  <Icon className="size-4" />
                  {label}
                  {id === "rules" && compliance && (
                    <span
                      className={cn(
                        "ml-0.5 rounded px-1 text-[10px] tabular-nums",
                        compliance.verdict === "pass" ? "bg-success/15 text-success" : compliance.verdict === "warning" ? "bg-warning/20 text-warning" : "bg-destructive/15 text-destructive",
                      )}
                    >
                      {compliance.score}
                    </span>
                  )}
                </button>
              ))}
            </nav>
            <div className="min-h-0 flex-1 overflow-hidden">
              {leftTab === "files" && <FilesPanel />}
              {leftTab === "literature" && <LiteraturePanel />}
              {leftTab === "rules" && <RulesPanel venues={venues} />}
            </div>
          </aside>

          {/* Center: editor */}
          <main className="flex min-w-0 flex-1 flex-col">
            <EditorHeader
              openPaths={openPaths}
              activePath={activePath}
              onSelect={(p) => openFile(p)}
              onClose={closeTab}
              visual={visual}
              setVisual={setVisual}
              dirty={(p) => saveTimers.current.has(p)}
            />
            <div className="relative min-h-0 flex-1">
              {activeFile && !activeFile.binary ? (
                <CodeEditor
                  ref={editor}
                  path={activeFile.path}
                  value={activeFile.content ?? ""}
                  readOnly={!canEdit}
                  visual={visual}
                  diagnostics={diagnostics}
                  highlights={highlights}
                  citeKeys={citeKeys}
                  labels={labels}
                  onChange={onChange}
                  onCursorLine={setCursorLine}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Select a text file to edit.</div>
              )}
            </div>
            <DiffCards proposals={proposals} onDecided={onProposalDecided} />
          </main>

          {/* Right: PDF + assistant drawer */}
          {/* Below 2xl the assistant drawer overlays the PDF so the editor keeps its width. */}
          <section className="relative flex w-[40%] min-w-[340px] shrink-0 border-l max-md:hidden 2xl:w-[46%]">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex h-9 shrink-0 items-center justify-between border-b px-2">
                <span className="text-xs font-medium text-muted-foreground">Preview</span>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant={drawerOpen ? "secondary" : "outline"}
                        size="xs"
                        onClick={() => setDrawerOpen((o) => !o)}
                        aria-expanded={drawerOpen}
                        data-testid="toggle-assistant"
                      />
                    }
                  >
                    {drawerOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />} AI assistant
                  </TooltipTrigger>
                  <TooltipContent>{drawerOpen ? "Hide AI Co-Author & Reviewer" : "Co-Author, Reviewer, Comments and History"}</TooltipContent>
                </Tooltip>
              </div>
              <div className="min-h-0 flex-1">
                <PdfViewer
                  url={compile.hasPdf ? `/api/projects/${pid}/pdf` : null}
                  version={compile.pdfVersion}
                  pins={pdfPins}
                  onPinClick={() => {
                    setDrawerOpen(true);
                    setAiTab("comments");
                  }}
                  onAnchor={(a) => {
                    setPendingAnchor(a);
                    setDrawerOpen(true);
                    setAiTab("comments");
                  }}
                  emptyMessage={compile.running ? "Compiling…" : compile.ok === false ? "The last compile failed — see the errors in the editor." : "Compile to see the PDF."}
                />
              </div>
            </div>
            {drawerOpen && (
              <AssistantDrawer
                tab={aiTab}
                setTab={setAiTab}
                pendingAnchor={pendingAnchor}
                clearAnchor={() => setPendingAnchor(null)}
                onCommentsChanged={refreshPins}
              />
            )}
          </section>
        </div>
      </div>
    </WorkspaceContext.Provider>
  );
}
