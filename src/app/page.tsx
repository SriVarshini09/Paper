import Link from "next/link";
import {
  ArrowRightIcon,
  BookCheckIcon,
  BotMessageSquareIcon,
  CameraIcon,
  ChartColumnIcon,
  FileCheck2Icon,
  FileUpIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
  KeyRoundIcon,
  LayoutTemplateIcon,
  ListChecksIcon,
  ScrollTextIcon,
  UsersIcon,
} from "lucide-react";
import { APP_NAME } from "@/components/logo";
import { ComplianceDemo } from "@/components/marketing/compliance-demo";
import { Faq, LANDING_FAQ } from "@/components/marketing/faq";
import { PricingTable } from "@/components/marketing/pricing";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { VENUES, type Rulebook } from "@/lib/venues";

const FEATURES = [
  {
    icon: FileUpIcon,
    title: "1-click Prism import",
    body: "Drop a Prism, Overleaf or arXiv source zip. The main file, bibliography and figures are detected, and anything skipped is reported.",
  },
  {
    icon: LayoutTemplateIcon,
    title: "Auto-Format for 10 venues",
    body: "Switch from an arXiv preprint to IEEE two-column, ACM, NeurIPS, LNCS, Elsevier, Nature, APA, MLA or a thesis, and review every change as a diff.",
  },
  {
    icon: ListChecksIcon,
    title: "Live compliance sidebar",
    body: "Checks page limits, fonts, margins, required sections, broken references and double-blind leaks against the compiled PDF.",
  },
  {
    icon: BookCheckIcon,
    title: "Citations that exist",
    body: "Search OpenAlex, arXiv, Semantic Scholar and Crossref. The AI can only cite papers in your verified library, nothing invented.",
  },
  {
    icon: GitCompareArrowsIcon,
    title: "AI edits you approve",
    body: "Rewrite, shorten or fix a compile error with the inline assistant. Accept or reject each change in a diff.",
  },
  {
    icon: BotMessageSquareIcon,
    title: "Simulated peer review",
    body: "Get a venue-calibrated review of your draft before Reviewer 2 does: scores, strengths, weaknesses and line-level comments.",
  },
  {
    icon: ChartColumnIcon,
    title: "CSV → tables & charts",
    body: "Paste results and get a booktabs table or a pgfplots or Typst chart, styled for the target venue.",
  },
  {
    icon: CameraIcon,
    title: "Equation from a photo",
    body: "Snap a whiteboard or a page and get editable LaTeX or Typst math, ready to review and insert.",
  },
  {
    icon: ScrollTextIcon,
    title: "AI audit log & disclosure",
    body: "Every accepted AI change is logged and turned into the right AI-use statement for IEEE, ACM, Springer Nature, Elsevier and more.",
  },
  {
    icon: UsersIcon,
    title: "Co-authors, comments, snapshots",
    body: "Invite co-authors as editors or commenters, discuss inline and restore any snapshot.",
  },
  {
    icon: FileCheck2Icon,
    title: "Export with proof",
    body: "PDF, LaTeX source zip and Word (.docx), plus a Compliance Certificate that lists every check the paper passed.",
  },
  {
    icon: KeyRoundIcon,
    title: "Bring your own key",
    body: "Use Anthropic or OpenAI with your own API key, encrypted at rest. Requests made with it don’t use credits.",
  },
] as const;

function venueFacts(v: Rulebook): string[] {
  const facts = [`${v.page.size === "a4" ? "A4" : "Letter"} · ${v.page.columns}-col · ${v.font.sizePt}pt`];
  if (v.limits.mainPagesMax) facts.push(`${v.limits.mainPagesMax} pages + refs`);
  else if (v.limits.totalPagesMax) facts.push(`${v.limits.totalPagesMax} pages total`);
  else if (v.limits.mainWordsMax) facts.push(`${v.limits.mainWordsMax.toLocaleString("en-US")} words`);
  if (v.blindReview === "double") facts.push("double-blind");
  if (v.font.lineSpacing === 2) facts.push("double-spaced");
  return facts;
}

export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border/60">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_50%_-10%,color-mix(in_oklch,var(--primary)_12%,transparent),transparent)]"
          />
          <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-6 px-4 pt-16 pb-14 text-center sm:px-6 sm:pt-24 sm:pb-20">
            <Link
              href="/import"
              className="inline-flex items-center gap-2 rounded-full border border-warning/40 bg-warning/10 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-warning/15"
            >
              <span className="size-1.5 rounded-full bg-warning" aria-hidden />
              OpenAI Prism shuts down on January 1, 2027. Move your papers in one click.
              <ArrowRightIcon className="size-3" aria-hidden />
            </Link>
            <h1 className="font-display text-4xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-6xl">
              Write the paper. <span className="text-primary">We’ll make it submittable.</span>
            </h1>
            <p className="max-w-2xl text-lg text-pretty text-muted-foreground">
              Built to replace OpenAI Prism before it shuts down on January 1, 2027.
            </p>
            <p className="max-w-2xl text-base text-pretty text-muted-foreground">
              {APP_NAME} is a calm LaTeX and Typst studio. It knows the rules of IEEE, ACM, NeurIPS, Springer, Elsevier, Nature, APA and MLA,
              checks your PDF against them as you write, and only cites papers that exist.
            </p>
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <Link href="/import" className={buttonVariants({ size: "lg", className: "h-11 px-5 text-base" })}>
                <FileUpIcon data-icon="inline-start" />
                1-Click Import from OpenAI Prism
              </Link>
              <Link href="/sign-up" className={buttonVariants({ size: "lg", variant: "outline", className: "h-11 px-5 text-base" })}>
                Start writing free
              </Link>
            </div>
            <p className="text-xs text-muted-foreground">Free plan · no credit card · export your full source any time</p>
          </div>
        </section>

        {/* Demo */}
        <section id="demo" className="scroll-mt-20 border-b border-border/60 bg-muted/20">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 sm:px-6 sm:py-20">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Catch the desk reject before the reviewers do.</h2>
              <p className="text-muted-foreground">
                This is the same compliance engine that runs in the editor, here on a sample paper. Make it too long, leave the author names in a
                double-blind submission, or switch venues, then use the fixes.
              </p>
            </div>
            <ComplianceDemo />
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 border-b border-border/60">
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-16 sm:px-6 sm:py-20">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Everything between “draft” and “submitted”.</h2>
              <p className="text-muted-foreground">
                An editor with live PDF preview, plus the tedious parts of academic publishing done for you and shown to you before anything
                changes.
              </p>
            </div>
            <div className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <div key={f.title} className="flex flex-col gap-2 bg-card p-6">
                  <f.icon className="size-5 text-primary" aria-hidden />
                  <h3 className="font-medium">{f.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Migration */}
        <section className="border-b border-border/60 bg-muted/20">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1fr_1.3fr] lg:items-center">
            <div className="flex flex-col gap-4">
              <Badge variant="outline" className="w-fit">
                <HistoryIcon /> Leaving Prism
              </Badge>
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Three steps, about a minute per paper.</h2>
              <p className="text-muted-foreground">
                Your LaTeX, figures and bibliography come across unchanged. Retargeting a venue is a reviewable diff, not a rewrite.
              </p>
              <Link href="/import" className={buttonVariants({ className: "w-fit" })}>
                Import a paper now <ArrowRightIcon data-icon="inline-end" />
              </Link>
            </div>
            <ol className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
              {[
                { t: "Download the source zip", d: "Download each project’s source (.zip) from Prism, Overleaf (Menu → Download → Source) or arXiv." },
                { t: "Drop it on the Import page", d: "We detect the main file, engine and bibliography and open the paper in the editor, with a report of anything skipped." },
                { t: "Pick the venue and Auto-Format", d: "Choose IEEE, NeurIPS, Nature or any rulebook, accept the formatting diff and clear the compliance checklist." },
              ].map((s, i) => (
                <li key={s.t} className="flex gap-4 rounded-xl border border-border bg-card p-5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 font-display font-semibold text-primary">
                    {i + 1}
                  </span>
                  <div className="flex flex-col gap-1">
                    <h3 className="font-medium">{s.t}</h3>
                    <p className="text-sm text-muted-foreground">{s.d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Venues */}
        <section id="venues" className="scroll-mt-20 border-b border-border/60">
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-16 sm:px-6 sm:py-20">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">10 venue rulebooks, built in.</h2>
              <p className="text-muted-foreground">
                Each rulebook encodes the template, page and word limits, required sections, citation style, blind-review policy and AI-disclosure
                rules. Pro and Lab plans can also build a custom rulebook from any university or journal guideline.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {VENUES.map((v) => (
                <div key={v.id} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-display text-lg font-semibold">{v.shortName}</h3>
                    <span className="text-[10px] tracking-wide text-muted-foreground uppercase">{v.citationStyle.replace(/-/g, " ")}</span>
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{v.name}</p>
                  <ul className="mt-auto flex flex-wrap gap-1">
                    {venueFacts(v).map((f) => (
                      <li key={f} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 border-b border-border/60 bg-muted/20">
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-16 sm:px-6 sm:py-20">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Simple pricing for every lab.</h2>
              <p className="text-muted-foreground">
                Start free. Upgrade when you need unlimited papers, Word export and compliance certificates. Cancel any time.
              </p>
            </div>
            <PricingTable />
            <p className="text-sm text-muted-foreground">
              <Link href="/pricing" className="font-medium text-primary underline-offset-4 hover:underline">
                Compare plans in detail
              </Link>{" "}
              and see how AI credits are counted.
            </p>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1fr_2fr]">
            <div className="flex flex-col gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Questions</h2>
              <p className="text-muted-foreground">About moving from Prism, citations, your data, and running your own AI keys.</p>
            </div>
            <Faq items={LANDING_FAQ} />
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-border/60 bg-primary text-primary-foreground">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-col gap-2">
              <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Your next deadline is closer than January 1, 2027.</h2>
              <p className="text-primary-foreground/80">Import a paper and see its compliance report in under a minute.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link href="/import" className={buttonVariants({ size: "lg", variant: "secondary", className: "h-11 px-5" })}>
                <FileUpIcon data-icon="inline-start" />
                Import from Prism
              </Link>
              <Link
                href="/sign-up"
                className={buttonVariants({
                  size: "lg",
                  variant: "outline",
                  className: "h-11 border-primary-foreground/30 bg-transparent px-5 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground dark:bg-transparent",
                })}
              >
                Start writing free
              </Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
