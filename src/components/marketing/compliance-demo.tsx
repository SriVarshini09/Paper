"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, InfoIcon, SparklesIcon, WandSparklesIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { runCompliance, type CheckResult, type CheckStatus, type ComplianceResult } from "@/lib/compliance/checks";
import { VENUES, type Rulebook } from "@/lib/venues";
import { cn } from "@/lib/utils";
import { buildDemoCompile, buildDemoModel, demoMainWords, demoTotalPages, type DemoOptions } from "./demo-model";

const STATUS_ORDER: Record<CheckStatus, number> = { fail: 0, warning: 1, info: 2, pass: 3 };

const STATUS_META: Record<CheckStatus, { icon: typeof CircleCheckIcon; className: string; label: string }> = {
  pass: { icon: CircleCheckIcon, className: "text-success", label: "Pass" },
  warning: { icon: CircleAlertIcon, className: "text-warning", label: "Warning" },
  fail: { icon: CircleXIcon, className: "text-destructive", label: "Fail" },
  info: { icon: InfoIcon, className: "text-muted-foreground", label: "Info" },
};

const VENUE_ITEMS = VENUES.map((v) => ({ value: v.id, label: `${v.shortName} — ${v.name}` }));

interface DemoState extends DemoOptions {
  venueId: string;
}

const INITIAL: DemoState = { venueId: "neurips", pages: 9.4, blindMode: true, authorNames: true, formatted: true };

function pageLimit(rb: Rulebook): { limit: number; kind: "main" | "total" } | null {
  if (rb.limits.mainPagesMax) return { limit: rb.limits.mainPagesMax, kind: "main" };
  if (rb.limits.totalPagesMax) return { limit: rb.limits.totalPagesMax, kind: "total" };
  return null;
}

/** The demo's equivalent of each 1-click fix the real sidebar offers. */
function demoFix(check: CheckResult, rb: Rulebook, s: DemoState): { label: string; patch: Partial<DemoState> } | null {
  if (check.status === "pass" || check.status === "info") return null;
  if (check.id === "anonymity.mode") return { label: "Enable Blind Mode", patch: { blindMode: true } };
  if (check.id === "anonymity.authors" || check.id === "anonymity.pdf-metadata") return { label: "Anonymise", patch: { authorNames: false, formatted: true } };
  if (check.category === "layout") return { label: "Auto-Format", patch: { formatted: true } };
  if (check.id === "length.main-pages" && rb.limits.mainPagesMax) return { label: "AI: tighten prose", patch: { pages: Math.max(3, rb.limits.mainPagesMax - 0.2) } };
  if (check.id === "length.total-pages" && rb.limits.totalPagesMax) return { label: "AI: tighten prose", patch: { pages: Math.max(3, rb.limits.totalPagesMax - 1.4) } };
  if (check.id === "length.main-words" && rb.limits.mainWordsMax) {
    const target = Math.floor(((rb.limits.mainWordsMax * 0.97) / (rb.wordsPerPage * 0.82)) * 10) / 10;
    return { label: "AI: tighten prose", patch: { pages: Math.max(3, Math.min(s.pages, target)) } };
  }
  return null;
}

function verdictText(r: ComplianceResult) {
  // `tone` colours the score ring; `text` is a darker variant that keeps headings readable (WCAG AA) on light backgrounds.
  if (r.verdict === "pass") return { title: "Ready to submit", tone: "text-success", text: "text-success" };
  if (r.checks.some((c) => c.status === "fail" && c.weight === 3)) return { title: "Desk-reject risk", tone: "text-destructive", text: "text-destructive" };
  if (r.verdict === "fail") return { title: "Needs fixes", tone: "text-destructive", text: "text-destructive" };
  return { title: "Almost there", tone: "text-warning", text: "text-amber-700 dark:text-warning" };
}

function ScoreRing({ score, tone }: { score: number; tone: string }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-20 shrink-0">
      <svg viewBox="0 0 72 72" className="size-20 -rotate-90" aria-hidden>
        <circle cx="36" cy="36" r={r} className="fill-none stroke-muted" strokeWidth="7" />
        <circle
          cx="36"
          cy="36"
          r={r}
          className={cn("fill-none stroke-current transition-[stroke-dashoffset] duration-500", tone)}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - score / 100)}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-2xl font-semibold tabular-nums">{score}</span>
    </div>
  );
}

function PageStrip({ rb, pages }: { rb: Rulebook; pages: number }) {
  const total = demoTotalPages(pages);
  const lim = pageLimit(rb);
  const mainCeil = Math.ceil(pages);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => {
          const n = i + 1;
          const isMain = n <= mainCeil;
          const counted = lim ? (lim.kind === "main" ? isMain : true) : false;
          const over = lim ? counted && n > lim.limit : false;
          return (
            <div
              key={n}
              className={cn(
                "relative h-9 w-7 rounded-[3px] border text-[9px] leading-none transition-colors",
                over ? "border-destructive/60 bg-destructive/10" : isMain ? "border-border bg-card" : "border-dashed border-border bg-muted/50",
              )}
            >
              <span className="absolute inset-x-1 top-1.5 flex flex-col gap-[3px]">
                <span className={cn("h-px w-full", over ? "bg-destructive/40" : "bg-foreground/20")} />
                <span className={cn("h-px w-4/5", over ? "bg-destructive/40" : "bg-foreground/20")} />
                <span className={cn("h-px w-full", over ? "bg-destructive/40" : "bg-foreground/20")} />
                <span className={cn("h-px w-3/5", over ? "bg-destructive/40" : "bg-foreground/20")} />
              </span>
              <span className="absolute right-0.5 bottom-0.5 text-muted-foreground tabular-nums">{n}</span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {lim
          ? `${rb.shortName}: ${lim.limit} ${lim.kind === "main" ? "pages of main text (references excluded)" : "pages in total, references included"}.`
          : `${rb.shortName} has no page limit${rb.limits.mainWordsMax ? ` — the limit is ${rb.limits.mainWordsMax.toLocaleString()} words of main text` : ""}.`}
      </p>
    </div>
  );
}

function CheckRow({ check, fix, onFix }: { check: CheckResult; fix: ReturnType<typeof demoFix>; onFix: () => void }) {
  const meta = STATUS_META[check.status];
  const Icon = meta.icon;
  return (
    <li className="flex gap-2.5 px-3 py-2.5">
      <Icon className={cn("mt-0.5 size-4 shrink-0", meta.className)} aria-label={meta.label} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium">{check.label}</span>
          {check.weight === 3 && check.status === "fail" ? (
            <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
              desk-reject risk
            </Badge>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{check.message}</p>
      </div>
      {fix ? (
        <button
          type="button"
          onClick={onFix}
          className="inline-flex h-6 shrink-0 items-center gap-1 self-start rounded-md border border-primary/30 bg-primary/5 px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <WandSparklesIcon className="size-3" />
          {fix.label}
        </button>
      ) : null}
    </li>
  );
}

function Control({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

export function ComplianceDemo() {
  const uid = useId();
  const [state, setState] = useState<DemoState>(INITIAL);
  const [showPassing, setShowPassing] = useState(false);
  const rulebook = useMemo(() => VENUES.find((v) => v.id === state.venueId) ?? VENUES[0], [state.venueId]);

  const result = useMemo(
    () =>
      runCompliance({
        model: buildDemoModel(rulebook, state),
        rulebook,
        blindMode: state.blindMode,
        compile: buildDemoCompile(rulebook, state),
        acceptedAiEdits: 3,
      }),
    [rulebook, state],
  );

  const sorted = useMemo(
    () => [...result.checks].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.weight - a.weight),
    [result.checks],
  );
  const issues = sorted.filter((c) => c.status === "fail" || c.status === "warning");
  const visible = showPassing ? sorted : issues;
  const verdict = verdictText(result);
  const set = (patch: Partial<DemoState>) => setState((s) => ({ ...s, ...patch }));
  const words = demoMainWords(rulebook, state.pages);

  return (
    <div className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* Controls */}
      <div className="flex flex-col gap-5 border-b border-border bg-muted/30 p-5 sm:p-6 lg:border-r lg:border-b-0">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">Live demo · real compliance engine</p>
          <p className="text-sm text-muted-foreground">
            Change the target venue or the manuscript and watch the checks that run in the editor sidebar update instantly.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-venue`}>Target venue</Label>
          <Select items={VENUE_ITEMS} value={state.venueId} onValueChange={(v) => v && set({ venueId: v })}>
            <SelectTrigger id={`${uid}-venue`} className="w-full bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VENUE_ITEMS.map((v) => (
                <SelectItem key={v.value} value={v.value}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {rulebook.page.size === "a4" ? "A4" : "US Letter"} · {rulebook.page.columns}-column · {rulebook.font.sizePt}pt{" "}
            {rulebook.font.families[0]} · {rulebook.blindReview === "double" ? "double-blind" : rulebook.blindReview === "single" ? "single-blind" : "no blind review"}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor={`${uid}-pages`}>Main text length</Label>
            <span className="text-sm tabular-nums">
              {state.pages.toFixed(1)} pages <span className="text-muted-foreground">· ≈{words.toLocaleString()} words</span>
            </span>
          </div>
          <input
            id={`${uid}-pages`}
            type="range"
            min={3}
            max={16}
            step={0.1}
            value={state.pages}
            onChange={(e) => set({ pages: Number(e.target.value) })}
            className="w-full accent-primary"
          />
          <PageStrip rb={rulebook} pages={state.pages} />
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <Control id={`${uid}-blind`} label="Blind Mode" hint="Anonymised submission version">
            <Switch id={`${uid}-blind`} checked={state.blindMode} onCheckedChange={(v) => set({ blindMode: v })} />
          </Control>
          <Control id={`${uid}-authors`} label="Author names in PDF" hint="Title block and PDF metadata">
            <Switch id={`${uid}-authors`} checked={state.authorNames} onCheckedChange={(v) => set({ authorNames: v })} />
          </Control>
          <Control id={`${uid}-format`} label="Auto-Format applied" hint="Off = a generic 11pt arXiv preprint">
            <Switch id={`${uid}-format`} checked={state.formatted} onCheckedChange={(v) => set({ formatted: v })} />
          </Control>
        </div>
      </div>

      {/* Results */}
      <div className="flex min-h-[28rem] flex-col">
        <div className="flex items-center gap-4 border-b border-border p-5 sm:p-6" aria-live="polite">
          <ScoreRing score={result.score} tone={verdict.tone} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className={cn("font-display text-xl font-semibold", verdict.text)}>{verdict.title}</p>
            <p className="text-sm text-muted-foreground">
              {result.venueName} · {result.checks.length} checks against the compiled PDF and source
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline" className="gap-1">
                <CircleXIcon className="text-destructive" /> {result.counts.fail} failing
              </Badge>
              <Badge variant="outline" className="gap-1">
                <CircleAlertIcon className="text-warning" /> {result.counts.warning} warnings
              </Badge>
              <Badge variant="outline" className="gap-1">
                <CircleCheckIcon className="text-success" /> {result.counts.pass} passing
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex flex-1 flex-col">
          {visible.length ? (
            <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">
              {visible.map((c) => {
                const fix = demoFix(c, rulebook, state);
                return <CheckRow key={c.id} check={c} fix={fix} onFix={() => fix && set(fix.patch)} />;
              })}
            </ul>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
              <SparklesIcon className="size-6 text-success" />
              <p className="font-display text-lg font-semibold">No issues for {rulebook.shortName}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Every check passes. In the app you would now export the PDF together with a Compliance Certificate.
              </p>
            </div>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 sm:px-6">
            <button
              type="button"
              onClick={() => setShowPassing((v) => !v)}
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {showPassing ? "Hide passing checks" : `Show all ${result.checks.length} checks`}
            </button>
            <Link href="/sign-up" className={buttonVariants({ size: "sm", variant: "outline" })}>
              Check your own paper
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
