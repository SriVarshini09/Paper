"use client";

import {
  ChevronRightIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderIcon,
  MoreHorizontalIcon,
  PencilIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage, upload } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace, type WsFile } from "./context";

interface TreeNode {
  name: string;
  path: string;
  file?: WsFile;
  children: TreeNode[];
}

function buildTree(files: WsFile[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let child = node.children.find((c) => c.name === part && (i === parts.length - 1 ? !!c.file : !c.file));
      if (!child) {
        child = { name: part, path, children: [], file: i === parts.length - 1 ? f : undefined };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (n: TreeNode[]) => {
    n.sort((a, b) => (a.file ? 1 : 0) - (b.file ? 1 : 0) || a.name.localeCompare(b.name));
    n.forEach((c) => sort(c.children));
  };
  sort(root.children);
  return root.children;
}

function iconFor(f: WsFile) {
  if (/\.(png|jpe?g|gif|svg|webp|eps)$/i.test(f.path)) return FileImageIcon;
  if (/\.(tex|typ|sty|cls|bst)$/i.test(f.path)) return FileCodeIcon;
  if (/\.(bib|md|txt|csv|json)$/i.test(f.path)) return FileTextIcon;
  return FileIcon;
}

function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function FilesPanel() {
  const { project, files, activePath, canEdit, openFile, refreshFiles, updateProject, refreshCitations } = useWorkspace();
  const tree = useMemo(() => buildTree(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ kind: "new" | "rename"; path?: string } | null>(null);
  const [name, setName] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

  const uploadFiles = async (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      const form = new FormData();
      form.append("file", f);
      form.append("path", f.name);
      try {
        await upload(`/api/projects/${project.id}/files`, form);
        toast.success(`Uploaded ${f.name}`);
      } catch (err) {
        toast.error(`${f.name}: ${errorMessage(err)}`);
      }
    }
    await refreshFiles();
    void refreshCitations();
  };

  const submitDialog = async () => {
    if (!dialog || !name.trim()) return;
    try {
      if (dialog.kind === "new") {
        await api(`/api/projects/${project.id}/files`, { method: "POST", body: { path: name.trim(), content: "" } });
        await refreshFiles();
        openFile(name.trim().replace(/^\/+/, ""));
      } else if (dialog.path) {
        await api(`/api/projects/${project.id}/files/${enc(dialog.path)}`, { method: "PATCH", body: { newPath: name.trim() } });
        await refreshFiles();
      }
      setDialog(null);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (path: string) => {
    if (!window.confirm(`Delete ${path}? You can restore it from a snapshot in History.`)) return;
    try {
      await api(`/api/projects/${project.id}/files/${enc(path)}`, { method: "DELETE" });
      await refreshFiles();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const setMain = async (path: string) => {
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", body: { mainFile: path } });
      updateProject({ mainFile: path });
      toast.success(`${path} is now the main file`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const renderNode = (n: TreeNode, depth: number): React.ReactNode => {
    if (!n.file) {
      const open = !collapsed.has(n.path);
      return (
        <li key={`d:${n.path}`}>
          <button
            type="button"
            className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[13px] hover:bg-sidebar-accent"
            style={{ paddingLeft: 6 + depth * 12 }}
            onClick={() =>
              setCollapsed((s) => {
                const next = new Set(s);
                if (next.has(n.path)) next.delete(n.path);
                else next.add(n.path);
                return next;
              })
            }
          >
            <ChevronRightIcon className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
            <FolderIcon className="size-3.5 text-muted-foreground" />
            {n.name}
          </button>
          {open && <ul>{n.children.map((c) => renderNode(c, depth + 1))}</ul>}
        </li>
      );
    }
    const f = n.file;
    const Icon = iconFor(f);
    const isMain = f.path === project.mainFile;
    return (
      <li key={f.path} className="group relative">
        <button
          type="button"
          onClick={() => openFile(f.path)}
          className={cn(
            "flex w-full items-center gap-1.5 rounded px-1.5 py-1 pr-7 text-left text-[13px] hover:bg-sidebar-accent",
            activePath === f.path && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
          )}
          style={{ paddingLeft: 20 + depth * 12 }}
          title={`${f.path} · ${fmtSize(f.size)}`}
        >
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{n.name}</span>
          {isMain && <StarIcon className="size-3 shrink-0 fill-primary text-primary" aria-label="Main file" />}
        </button>
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<button type="button" className="absolute top-1 right-1 rounded p-0.5 opacity-0 hover:bg-muted group-hover:opacity-100 focus:opacity-100" aria-label={`Actions for ${f.path}`} />}
            >
              <MoreHorizontalIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {!isMain && /\.(tex|typ)$/i.test(f.path) && (
                <DropdownMenuItem onClick={() => setMain(f.path)}>
                  <StarIcon /> Set as main file
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => {
                  setName(f.path);
                  setDialog({ kind: "rename", path: f.path });
                }}
              >
                <PencilIcon /> Rename / move
              </DropdownMenuItem>
              {!isMain && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => remove(f.path)}>
                    <Trash2Icon /> Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </li>
    );
  };

  return (
    <div
      className={cn("flex h-full flex-col", dragOver && "bg-primary/5 ring-2 ring-primary/40 ring-inset")}
      onDragOver={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (canEdit && e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
      }}
    >
      <div className="flex items-center justify-between px-3 pt-2 pb-1">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Project files</span>
        {canEdit && (
          <div className="flex gap-0.5">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="New file"
              onClick={() => {
                setName(project.engine === "typst" ? "sections/new.typ" : "sections/new.tex");
                setDialog({ kind: "new" });
              }}
            >
              <FilePlusIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Upload files" onClick={() => uploadInput.current?.click()}>
              <UploadIcon />
            </Button>
            <input ref={uploadInput} type="file" multiple hidden onChange={(e) => e.target.files && void uploadFiles(e.target.files)} />
          </div>
        )}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 scrollbar-thin" aria-label="Files" data-testid="file-tree">
        {tree.map((n) => renderNode(n, 0))}
      </ul>
      {canEdit && <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">Drop figures, .bib or .tex files here to upload.</p>}

      <Dialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog?.kind === "new" ? "New file" : "Rename or move"}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitDialog();
            }}
            className="space-y-2"
          >
            <Label htmlFor="file-path">Path</Label>
            <Input id="file-path" value={name} onChange={(e) => setName(e.target.value)} autoFocus className="font-mono" />
            <p className="text-xs text-muted-foreground">Use folders like sections/intro.tex. Paths are relative to the project root.</p>
            <DialogFooter>
              <Button type="submit">{dialog?.kind === "new" ? "Create" : "Rename"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
