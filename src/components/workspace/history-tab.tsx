"use client";

import { CameraIcon, Loader2Icon, RotateCcwIcon, ShieldCheckIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { useWorkspace } from "./context";

interface SnapshotRow {
  id: string;
  label: string;
  createdAt: string;
  user: { name: string; email: string };
}

interface AuditRow {
  id: string;
  actionType: string;
  section: string | null;
  provider: string;
  model: string;
  accepted: boolean;
  hunksAccepted: number;
  hunksTotal: number;
  createdAt: string;
  user: { name: string; email: string };
}

export function HistoryTab() {
  const { project, canEdit, refreshFiles, runCompile, refreshProposals } = useWorkspace();
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<"snapshots" | "audit">("snapshots");

  const load = useCallback(async () => {
    const [s, a] = await Promise.all([
      api<{ snapshots: SnapshotRow[] }>(`/api/projects/${project.id}/snapshots`),
      api<{ logs: AuditRow[] }>(`/api/projects/${project.id}/audit`),
    ]);
    setSnapshots(s.snapshots);
    setAudit(a.logs);
  }, [project.id]);

  useEffect(() => {
    // Data fetch on mount: state is set in the promise callback, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load().catch(() => undefined);
  }, [load]);

  const create = async () => {
    setBusy("create");
    try {
      await api(`/api/projects/${project.id}/snapshots`, { method: "POST", body: { label: label.trim() || `Snapshot ${new Date().toLocaleString()}` } });
      setLabel("");
      await load();
      toast.success("Snapshot saved");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (s: SnapshotRow) => {
    if (!window.confirm(`Restore “${s.label}”? Your current version is saved as a snapshot first, so you can undo this.`)) return;
    setBusy(s.id);
    try {
      await api(`/api/projects/${project.id}/snapshots/${s.id}`, { method: "POST" });
      await refreshFiles();
      await refreshProposals();
      await load();
      void runCompile();
      toast.success(`Restored “${s.label}”`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const aiRows = audit.filter((a) => a.provider !== "paperforge");

  return (
    <div data-testid="history">
      <div className="flex gap-1 border-b p-1.5 text-xs">
        {(["snapshots", "audit"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`flex-1 rounded px-2 py-1 font-medium ${view === v ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60"}`}
          >
            {v === "snapshots" ? `Snapshots (${snapshots.length})` : `AI audit log (${aiRows.length})`}
          </button>
        ))}
      </div>
      {view === "snapshots" ? (
        <>
          {canEdit && (
            <form
              className="flex gap-1.5 border-b p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label, e.g. Submitted v1" className="text-xs" />
              <Button type="submit" size="sm" disabled={busy === "create"}>
                {busy === "create" ? <Loader2Icon className="animate-spin" /> : <CameraIcon />} Save
              </Button>
            </form>
          )}
          <ul className="divide-y">
            {snapshots.length === 0 && <li className="p-4 text-xs text-muted-foreground">No snapshots yet. PaperForge also saves one automatically before every auto-format and restore.</li>}
            {snapshots.map((s) => (
              <li key={s.id} className="flex items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{s.label}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {new Date(s.createdAt).toLocaleString()} · {s.user.name || s.user.email.split("@")[0]}
                  </p>
                </div>
                {canEdit && (
                  <Button size="xs" variant="outline" onClick={() => restore(s)} disabled={!!busy}>
                    {busy === s.id ? <Loader2Icon className="animate-spin" /> : <RotateCcwIcon />} Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="flex gap-1.5 border-b p-3 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
            Every AI request is logged with its model and whether you accepted it. This log feeds the publisher disclosure statement and the Compliance Certificate.
          </p>
          <ul className="divide-y">
            {aiRows.length === 0 && <li className="p-4 text-xs text-muted-foreground">No AI assistance used on this paper yet.</li>}
            {aiRows.map((a) => (
              <li key={a.id} className="space-y-0.5 p-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium capitalize">{a.actionType.replace(/_/g, " ")}</span>
                  {a.section && <span className="truncate text-muted-foreground">· {a.section}</span>}
                  <span
                    className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium ${a.actionType === "review" ? "bg-muted text-muted-foreground" : a.accepted ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}
                  >
                    {a.actionType === "review" ? "feedback" : a.accepted ? `accepted ${a.hunksAccepted}/${a.hunksTotal}` : a.hunksTotal ? "rejected" : "pending"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {a.model} · {new Date(a.createdAt).toLocaleString()} · {a.user.name || a.user.email.split("@")[0]}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
