"use client";

import { BotIcon, CircleHelpIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Review } from "@/lib/ai/review";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "./context";

const REC: Record<Review["recommendation"], { label: string; cls: string }> = {
  accept: { label: "Accept", cls: "bg-success/15 text-success" },
  minor_revision: { label: "Minor revision", cls: "bg-success/10 text-success" },
  major_revision: { label: "Major revision", cls: "bg-warning/20 text-warning" },
  reject: { label: "Reject", cls: "bg-destructive/15 text-destructive" },
};

const SEV = { critical: "bg-destructive/15 text-destructive", major: "bg-warning/20 text-warning", minor: "bg-muted text-muted-foreground" } as const;

export function ReviewerTab() {
  const { project, canEdit, capabilities, jumpTo, refreshMe, flushSaves } = useWorkspace();
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      await flushSaves();
      const res = await api<{ review: Review }>(`/api/projects/${project.id}/ai/review`, { method: "POST", body: { focus: focus || undefined } });
      setReview(res.review);
      void refreshMe();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 p-3" data-testid="reviewer">
      <p className="text-xs leading-relaxed text-muted-foreground">
        A simulated {project.venueName} reviewer reads the whole manuscript and cites line numbers for each concern. Feedback only — it never edits your paper.
      </p>
      <Input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Optional focus, e.g. statistical rigor, related work" className="text-xs" />
      <Button className="w-full" onClick={run} disabled={busy || !canEdit || !capabilities.ai}>
        {busy ? <Loader2Icon className="animate-spin" /> : <BotIcon />} {busy ? "Reviewing (can take a minute)…" : review ? "Review again" : "Run peer review"}
      </Button>
      {!capabilities.ai && <p className="text-[11px] text-warning">Add an AI key in Settings to enable the reviewer.</p>}
      {review && (
        <div className="space-y-3">
          <div className="rounded-lg border bg-background p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className={cn("rounded px-2 py-0.5 text-xs font-semibold", REC[review.recommendation].cls)}>{REC[review.recommendation].label}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">{review.model}</span>
            </div>
            <p className="text-[13px] leading-relaxed">{review.summary}</p>
            {Object.keys(review.scores).length > 0 && (
              <dl className="mt-2 grid grid-cols-4 gap-1 text-center">
                {Object.entries(review.scores).map(([k, v]) => (
                  <div key={k} className="rounded bg-muted px-1 py-1">
                    <dt className="text-[10px] text-muted-foreground capitalize">{k}</dt>
                    <dd className="text-sm font-semibold tabular-nums">{v}/5</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          {review.strengths.length > 0 && <ListBlock title="Strengths" items={review.strengths} />}
          {review.weaknesses.length > 0 && <ListBlock title="Weaknesses" items={review.weaknesses} />}
          {review.missingBaselines.length > 0 && <ListBlock title="Missing baselines / comparisons" items={review.missingBaselines} />}
          <div>
            <p className="mb-1.5 text-xs font-semibold">Line-by-line comments ({review.comments.length})</p>
            <ul className="space-y-2">
              {review.comments.map((c, i) => (
                <li key={i} className="rounded-lg border bg-background p-2.5 text-xs">
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize", SEV[c.severity])}>{c.severity}</span>
                    <span className="text-[10px] text-muted-foreground">{c.category}</span>
                    <button type="button" onClick={() => jumpTo(c.file, c.line)} className="ml-auto font-mono text-[10px] text-primary hover:underline">
                      {c.file.split("/").pop()}:{c.line}
                    </button>
                    {!c.verified && (
                      <span title="The quoted text could not be found at this line — the location may be approximate.">
                        <CircleHelpIcon className="size-3 text-warning" />
                      </span>
                    )}
                  </div>
                  {c.quote && <blockquote className="mb-1 border-l-2 pl-2 text-muted-foreground italic">“{c.quote}”</blockquote>}
                  <p className="leading-relaxed">{c.issue}</p>
                  {c.suggestion && <p className="mt-1 leading-relaxed text-muted-foreground">→ {c.suggestion}</p>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function ListBlock({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold">{title}</p>
      <ul className="list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-muted-foreground">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  );
}
