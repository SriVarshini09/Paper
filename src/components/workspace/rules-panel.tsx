"use client";

import { CheckCircle2Icon, CircleAlertIcon, InfoIcon, Loader2Icon, RefreshCwIcon, ScrollTextIcon, SparklesIcon, WandSparklesIcon, XCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, errorMessage, upload } from "@/lib/client/api";
import type { CheckResult } from "@/lib/compliance/checks";
import { cn } from "@/lib/utils";
import { useWorkspace, type Proposal, type VenueOption } from "./context";

const STATUS_META = {
  fail: { icon: XCircleIcon, cls: "text-destructive", label: "Fail" },
  warning: { icon: CircleAlertIcon, cls: "text-warning", label: "Warning" },
  pass: { icon: CheckCircle2Icon, cls: "text-success", label: "Pass" },
  info: { icon: InfoIcon, cls: "text-muted-foreground", label: "Info" },
} as const;

const ORDER = { fail: 0, warning: 1, info: 2, pass: 3 } as const;

export function ScoreRing({ score, verdict, size = 64 }: { score: number; verdict: "pass" | "warning" | "fail"; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const color = verdict === "pass" ? "var(--success)" : verdict === "warning" ? "var(--warning)" : "var(--destructive)";
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Compliance score ${score} of 100`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth="6" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${(score / 100) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: "stroke-dasharray 400ms ease" }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-foreground text-base font-semibold tabular-nums">
        {score}
      </text>
    </svg>
  );
}

export function RulesPanel({ venues }: { venues: VenueOption[] }) {
  const { project, compliance, canEdit, jumpTo, addProposal, refreshCompliance, setLeftTab, openAssistant, runCompile, compile, updateProject } = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  const [showPassing, setShowPassing] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);

  const autoFormat = async (opts: { blindMode?: boolean } = {}) => {
    setBusy("autoformat");
    try {
      const res = await api<{ proposal: Proposal; warnings: string[] }>(`/api/projects/${project.id}/autoformat`, { method: "POST", body: opts });
      addProposal(res.proposal);
      if (opts.blindMode !== undefined) updateProject({ blindMode: opts.blindMode });
      toast.success("Auto-format proposed — review the diff below the editor", { description: res.warnings.slice(0, 3).join(" · ") || "A snapshot was saved first." });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const disclosure = async () => {
    setBusy("disclosure");
    try {
      const res = await api<{ proposal: Proposal }>(`/api/projects/${project.id}/disclosure`, { method: "POST" });
      addProposal(res.proposal);
      toast.success("AI-use disclosure statement proposed — review and accept it");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const runFix = (c: CheckResult) => {
    switch (c.fix) {
      case "auto-format":
        return autoFormat();
      case "enable-blind":
        return autoFormat({ blindMode: true });
      case "disclosure":
        return disclosure();
      case "literature":
        setLeftTab("literature");
        return;
      case "ai-fix":
      case "add-section":
        openAssistant("coauthor");
        toast.info(c.fix === "add-section" ? "Use “Draft” in the Co-Author tab to write the missing section." : "Select the text in the editor, then use Shorten or Rewrite in the Co-Author tab.");
        return;
    }
  };

  const fixLabel = (c: CheckResult) =>
    ({ "auto-format": "Auto-format", "enable-blind": "Anonymize", disclosure: "Add statement", literature: "Find references", "ai-fix": "Fix with AI", "add-section": "Draft section", manual: null })[c.fix ?? "manual"];

  if (!compliance) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
        <Loader2Icon className="mr-2 size-4 animate-spin" /> Checking venue rules…
      </div>
    );
  }

  const sorted = [...compliance.checks].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.weight - a.weight);
  const visible = showPassing ? sorted : sorted.filter((c) => c.status !== "pass");

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b p-3">
        <ScoreRing score={compliance.score} verdict={compliance.verdict} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" data-testid="compliance-venue">
            {compliance.venueName}
          </p>
          <p className={cn("text-xs font-medium", STATUS_META[compliance.verdict].cls)} data-testid="compliance-verdict">
            {compliance.verdict === "pass" ? "Ready to submit" : compliance.verdict === "warning" ? "Review warnings" : "Will likely be desk-rejected"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {compliance.counts.fail} fail · {compliance.counts.warning} warn · {compliance.counts.pass} pass
            {!compliance.basedOnCompile && " · compile for page checks"}
          </p>
        </div>
        <Button variant="ghost" size="icon-xs" onClick={() => (compile.hasPdf ? refreshCompliance() : runCompile())} aria-label="Re-check">
          <RefreshCwIcon />
        </Button>
      </div>
      {canEdit && (
        <div className="flex gap-1.5 border-b p-2">
          <Button size="sm" className="flex-1" onClick={() => autoFormat()} disabled={busy === "autoformat"} data-testid="autoformat">
            {busy === "autoformat" ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />} Auto-Format to {compliance.venueName.split(" ")[0]}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBuilderOpen(true)} title="Build rules from a call for papers">
            <ScrollTextIcon /> Custom
          </Button>
        </div>
      )}
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto scrollbar-thin" data-testid="compliance-checks">
        {visible.map((c) => {
          const meta = STATUS_META[c.status];
          const Icon = meta.icon;
          const label = canEdit ? fixLabel(c) : null;
          return (
            <li key={c.id} className="space-y-1 p-2.5" data-status={c.status} data-check={c.id}>
              <div className="flex items-start gap-2">
                <Icon className={cn("mt-0.5 size-4 shrink-0", meta.cls)} aria-label={meta.label} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-tight font-medium">
                    {c.label}
                    {c.weight === 3 && c.status === "fail" && <span className="ml-1.5 rounded bg-destructive/10 px-1 text-[10px] font-semibold text-destructive">desk-reject risk</span>}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{c.message}</p>
                  {(c.measured !== undefined || c.expected !== undefined) && (
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {c.measured !== undefined && <>found {String(c.measured)}</>}
                      {c.expected !== undefined && <> · expected {String(c.expected)}</>}
                      {c.estimated && " (estimated)"}
                    </p>
                  )}
                </div>
              </div>
              {(c.locations?.length || label) && (
                <div className="flex flex-wrap items-center gap-1 pl-6">
                  {c.locations?.slice(0, 4).map((l, i) => (
                    <button key={i} type="button" onClick={() => jumpTo(l.file, l.line)} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] hover:bg-accent">
                      {l.file.split("/").pop()}:{l.line}
                    </button>
                  ))}
                  {(c.locations?.length ?? 0) > 4 && <span className="text-[10px] text-muted-foreground">+{c.locations!.length - 4} more</span>}
                  {label && c.status !== "pass" && (
                    <Button size="xs" variant="outline" className="ml-auto" disabled={!!busy} onClick={() => void runFix(c)}>
                      <SparklesIcon /> {label}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {visible.length === 0 && <li className="p-4 text-xs text-success">Everything checks out for {compliance.venueName}.</li>}
      </ul>
      <button type="button" onClick={() => setShowPassing((s) => !s)} className="border-t px-3 py-2 text-left text-[11px] text-muted-foreground hover:text-foreground">
        {showPassing ? "Hide passing checks" : `Show ${compliance.counts.pass} passing checks`}
      </button>
      <CustomRuleBuilder open={builderOpen} onOpenChange={setBuilderOpen} venues={venues} />
    </div>
  );
}

interface ExtractedRules {
  rulebook: { name: string; shortName: string } & Record<string, unknown>;
  rules: { field: string; value: string; evidence: string }[];
  warnings: string[];
}

function CustomRuleBuilder({ open, onOpenChange, venues }: { open: boolean; onOpenChange: (o: boolean) => void; venues: VenueOption[] }) {
  const { project, updateProject, refreshCompliance } = useWorkspace();
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [base, setBase] = useState(project.venueId === "custom" ? "arxiv" : project.venueId);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ExtractedRules | null>(null);
  const [busy, setBusy] = useState(false);

  const extract = async () => {
    setBusy(true);
    try {
      let res: ExtractedRules;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("baseVenueId", base);
        if (name) form.append("name", name);
        res = await upload<ExtractedRules>("/api/rulebooks/extract", form);
      } else {
        res = await api<ExtractedRules>("/api/rulebooks/extract", { method: "POST", body: { text, baseVenueId: base, name: name || undefined } });
      }
      setResult(res);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!result) return;
    setBusy(true);
    try {
      await api(`/api/projects/${project.id}`, { method: "PATCH", body: { venueId: "custom", customRulebook: result.rulebook } });
      updateProject({ venueId: "custom", venueName: result.rulebook.shortName || "Custom", customRulebook: result.rulebook });
      await refreshCompliance();
      toast.success("Custom rules active — the compliance sidebar now checks against them");
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && err.code === "upgrade_required") toast.error("Custom rulebooks are a Pro feature.", { action: { label: "Upgrade", onClick: () => window.open("/settings/billing", "_blank") } });
      else toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Custom rule builder</DialogTitle>
          <DialogDescription>Paste the submission guidelines or upload the call-for-papers PDF. Every extracted rule shows the sentence it came from so you can check it.</DialogDescription>
        </DialogHeader>
        {!result ? (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="rb-name">Venue name</Label>
                <Input id="rb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ACL 2027 Workshop" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rb-base">Start from template</Label>
                <select id="rb-base" value={base} onChange={(e) => setBase(e.target.value)} className="h-8 w-full rounded-lg border bg-transparent px-2 text-sm">
                  {venues.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rb-text">Guidelines</Label>
              <Textarea
                id="rb-text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={9}
                disabled={!!file}
                placeholder="Submissions must not exceed 8 pages excluding references, in A4 two-column format using 10pt Times… Reviewing is double-blind…"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">or upload the CFP PDF:</span>
              <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
            </div>
          </div>
        ) : (
          <div className="max-h-[50vh] space-y-3 overflow-y-auto">
            <p className="text-sm">
              Found <strong>{result.rules.length}</strong> rules for <strong>{result.rulebook.name}</strong>.
            </p>
            <table className="w-full text-xs">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-medium">Rule</th>
                  <th className="py-1 pr-2 font-medium">Value</th>
                  <th className="py-1 font-medium">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {result.rules.map((r, i) => (
                  <tr key={i} className="align-top">
                    <td className="py-1.5 pr-2 font-medium">{r.field}</td>
                    <td className="py-1.5 pr-2 font-mono">{r.value}</td>
                    <td className="py-1.5 text-muted-foreground italic">“{r.evidence}”</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {result.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-warning">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          {result ? (
            <>
              <Button variant="ghost" onClick={() => setResult(null)}>
                Back
              </Button>
              <Button onClick={apply} disabled={busy}>
                {busy && <Loader2Icon className="animate-spin" />} Use these rules
              </Button>
            </>
          ) : (
            <Button onClick={extract} disabled={busy || (!file && text.trim().length < 20)}>
              {busy && <Loader2Icon className="animate-spin" />} Extract rules
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
