"use client";

import { CheckIcon, FileTextIcon, Loader2Icon, MapPinIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "./context";

interface CommentRow {
  id: string;
  parentId: string | null;
  filePath: string | null;
  line: number | null;
  pdfPage: number | null;
  pdfX: number | null;
  pdfY: number | null;
  body: string;
  resolved: boolean;
  createdAt: string;
  user: { id: string; name: string; email: string };
}

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function CommentsTab({
  pendingAnchor,
  clearAnchor,
  onChanged,
}: {
  pendingAnchor: { page: number; x: number; y: number } | null;
  clearAnchor: () => void;
  onChanged: () => void;
}) {
  const { project, activePath, cursorLine, jumpTo, meId } = useWorkspace();
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ comments: CommentRow[] }>(`/api/projects/${project.id}/comments`);
      setComments(data.comments);
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20000);
    return () => clearInterval(t);
  }, [load]);

  const post = async (payload: Record<string, unknown>) => {
    setPosting(true);
    try {
      await api(`/api/projects/${project.id}/comments`, { method: "POST", body: payload });
      await load();
      onChanged();
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    } finally {
      setPosting(false);
    }
  };

  const submitNew = async () => {
    if (!body.trim()) return;
    const anchor = pendingAnchor ? { pdfPage: pendingAnchor.page, pdfX: pendingAnchor.x, pdfY: pendingAnchor.y } : { filePath: activePath, line: cursorLine };
    if (await post({ body, ...anchor })) {
      setBody("");
      clearAnchor();
    }
  };

  const patch = async (id: string, data: Record<string, unknown>) => {
    try {
      await api(`/api/projects/${project.id}/comments/${id}`, { method: "PATCH", body: data });
      await load();
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/api/projects/${project.id}/comments/${id}`, { method: "DELETE" });
      await load();
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const roots = comments.filter((c) => !c.parentId && (showResolved || !c.resolved));
  const replies = (id: string) => comments.filter((c) => c.parentId === id);
  const resolvedCount = comments.filter((c) => !c.parentId && c.resolved).length;

  return (
    <div className="flex flex-col" data-testid="comments">
      <form
        className="space-y-2 border-b p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submitNew();
        }}
      >
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <MapPinIcon className="size-3" />
          {pendingAnchor ? (
            <>
              PDF page {pendingAnchor.page}
              <button type="button" onClick={clearAnchor} className="ml-auto text-primary hover:underline">
                anchor to source instead
              </button>
            </>
          ) : (
            <>
              <span className="font-mono">
                {activePath}:{cursorLine}
              </span>
              <span className="ml-auto">or click the PDF comment tool</span>
            </>
          )}
        </p>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="Add a comment…" className="text-sm" />
        <Button type="submit" size="sm" className="w-full" disabled={posting || !body.trim()}>
          {posting && <Loader2Icon className="animate-spin" />} Comment
        </Button>
      </form>
      {loading ? (
        <p className="p-4 text-xs text-muted-foreground">Loading comments…</p>
      ) : roots.length === 0 ? (
        <p className="p-4 text-xs text-muted-foreground">No open comments.</p>
      ) : (
        <ul className="divide-y">
          {roots.map((c) => (
            <li key={c.id} className={cn("space-y-2 p-3", c.resolved && "opacity-60")}>
              <CommentBody c={c} canDelete={c.user.id === meId || project.role === "OWNER"} onDelete={() => remove(c.id)} />
              <button
                type="button"
                onClick={() => (c.filePath && c.line ? jumpTo(c.filePath, c.line) : undefined)}
                className="flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
              >
                <FileTextIcon className="size-3" />
                {c.filePath ? `${c.filePath.split("/").pop()}:${c.line}` : `PDF p.${c.pdfPage}`}
              </button>
              {replies(c.id).map((r) => (
                <div key={r.id} className="ml-3 border-l pl-3">
                  <CommentBody c={r} canDelete={r.user.id === meId || project.role === "OWNER"} onDelete={() => remove(r.id)} />
                </div>
              ))}
              {replyTo === c.id ? (
                <form
                  className="ml-3 space-y-1.5"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (reply.trim() && (await post({ body: reply, parentId: c.id }))) {
                      setReply("");
                      setReplyTo(null);
                    }
                  }}
                >
                  <Textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} className="text-xs" autoFocus />
                  <div className="flex gap-1">
                    <Button type="submit" size="xs" disabled={posting || !reply.trim()}>
                      Reply
                    </Button>
                    <Button type="button" size="xs" variant="ghost" onClick={() => setReplyTo(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex gap-1">
                  <Button size="xs" variant="ghost" onClick={() => setReplyTo(c.id)}>
                    Reply
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => patch(c.id, { resolved: !c.resolved })}>
                    {c.resolved ? <RotateCcwIcon /> : <CheckIcon />} {c.resolved ? "Reopen" : "Resolve"}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {resolvedCount > 0 && (
        <button type="button" onClick={() => setShowResolved((s) => !s)} className="border-t px-3 py-2 text-left text-[11px] text-muted-foreground hover:text-foreground">
          {showResolved ? "Hide resolved" : `Show ${resolvedCount} resolved`}
        </button>
      )}
    </div>
  );
}

function CommentBody({ c, canDelete, onDelete }: { c: CommentRow; canDelete: boolean; onDelete: () => void }) {
  return (
    <div className="group">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="flex size-5 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">{(c.user.name || c.user.email).slice(0, 1).toUpperCase()}</span>
        <span className="font-medium">{c.user.name || c.user.email.split("@")[0]}</span>
        <span className="text-[10px] text-muted-foreground">{ago(c.createdAt)}</span>
        {canDelete && (
          <button type="button" onClick={onDelete} className="ml-auto opacity-0 group-hover:opacity-100" aria-label="Delete comment">
            <Trash2Icon className="size-3 text-muted-foreground hover:text-destructive" />
          </button>
        )}
      </div>
      <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-wrap">{c.body}</p>
    </div>
  );
}
