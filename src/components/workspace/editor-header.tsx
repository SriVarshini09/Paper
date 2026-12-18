"use client";

import { CodeIcon, EyeIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "./context";

export function EditorHeader({
  openPaths,
  activePath,
  onSelect,
  onClose,
  visual,
  setVisual,
  dirty,
}: {
  openPaths: string[];
  activePath: string;
  onSelect: (p: string) => void;
  onClose: (p: string) => void;
  visual: boolean;
  setVisual: (v: boolean) => void;
  dirty: (p: string) => boolean;
}) {
  const { project, cursorLine } = useWorkspace();
  const visualSupported = /\.(tex|typ)$/i.test(activePath);
  return (
    <div className="flex h-9 shrink-0 items-stretch border-b bg-background">
      <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto scrollbar-thin" role="tablist" aria-label="Open files">
        {openPaths.map((p) => (
          <div
            key={p}
            role="tab"
            aria-selected={p === activePath}
            className={cn(
              "group flex shrink-0 items-center gap-1 border-r px-3 text-xs",
              p === activePath ? "bg-card text-foreground shadow-[inset_0_-2px_0_var(--primary)]" : "text-muted-foreground hover:bg-muted/50",
            )}
          >
            <button type="button" className="max-w-48 truncate font-mono" onClick={() => onSelect(p)} title={p}>
              {p.split("/").pop()}
              {p === project.mainFile && <span className="ml-1 font-sans text-[10px] text-primary">main</span>}
            </button>
            {dirty(p) && <span className="size-1.5 rounded-full bg-primary" aria-label="Unsaved" />}
            {openPaths.length > 1 && (
              <button type="button" onClick={() => onClose(p)} className="rounded p-0.5 opacity-0 hover:bg-muted group-hover:opacity-100" aria-label={`Close ${p}`}>
                <XIcon className="size-3" />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-2 px-2">
        <span className="text-[11px] tabular-nums text-muted-foreground">Ln {cursorLine}</span>
        <div className="flex rounded-md border p-0.5 text-[11px]" role="group" aria-label="Editor mode">
          <button
            type="button"
            onClick={() => setVisual(true)}
            disabled={!visualSupported}
            aria-pressed={visual}
            className={cn("flex items-center gap-1 rounded px-2 py-0.5 disabled:opacity-40", visual && visualSupported ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <EyeIcon className="size-3" /> Visual
          </button>
          <button
            type="button"
            onClick={() => setVisual(false)}
            aria-pressed={!visual}
            className={cn("flex items-center gap-1 rounded px-2 py-0.5", !visual || !visualSupported ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <CodeIcon className="size-3" /> Source
          </button>
        </div>
      </div>
    </div>
  );
}
