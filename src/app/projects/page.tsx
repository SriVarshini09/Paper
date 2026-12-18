import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightIcon, KeyRoundIcon, SparklesIcon } from "lucide-react";
import { ImportDialog, NewProjectDialog } from "@/components/dashboard/project-dialogs";
import { ProjectList, type ProjectSummary } from "@/components/dashboard/project-list";
import { AppHeader } from "@/components/site/header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { claimPendingAccess } from "@/lib/api";
import { getEntitlements } from "@/lib/billing/entitlements";
import { prisma } from "@/lib/db";
import { projectSummary } from "@/lib/services/projects";
import { requirePageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Your papers" };

export default async function ProjectsPage() {
  const user = await requirePageUser("/projects");
  // Same as GET /api/me: attach invitations and Lab seats sent to this email before the dashboard loads.
  await claimPendingAccess(user).catch((err) => console.error("[projects] claimPendingAccess failed", err));

  const [owned, shared, ent, byok] = await Promise.all([
    prisma.project.findMany({ where: { ownerId: user.id }, orderBy: { updatedAt: "desc" } }),
    prisma.projectMember.findMany({ where: { userId: user.id }, include: { project: true }, orderBy: { createdAt: "desc" } }),
    getEntitlements(user.id),
    prisma.user.findUnique({ where: { id: user.id }, select: { byokProvider: true } }),
  ]);

  const projects: ProjectSummary[] = [...owned.map((p) => projectSummary(p, "OWNER")), ...shared.map((m) => projectSummary(m.project, m.role))].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  );

  const plan = ent.plan;
  const creditPct = ent.creditsMonthly ? Math.max(0, Math.min(100, Math.round((ent.creditsRemaining / ent.creditsMonthly) * 100))) : 0;
  const atProjectLimit = plan.maxProjects !== null && owned.length >= plan.maxProjects;
  const firstName = user.name?.split(" ")[0];

  return (
    <>
      <AppHeader user={user} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-3xl font-semibold tracking-tight">{firstName ? `Welcome back, ${firstName}` : "Your papers"}</h1>
            <p className="text-sm text-muted-foreground">
              {projects.length
                ? `${projects.length} paper${projects.length === 1 ? "" : "s"}. Open one to write, check compliance and export.`
                : "Import a project or start from a venue template."}
            </p>
          </div>
          {projects.length ? (
            <div className="flex gap-2">
              <ImportDialog />
              <NewProjectDialog />
            </div>
          ) : null}
        </div>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-label="Papers">
            <ProjectList projects={projects} />
          </section>

          <aside className="flex flex-col gap-4">
            <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Plan</span>
                <Badge variant={plan.id === "FREE" ? "secondary" : "default"}>
                  {plan.name}
                  {ent.viaSeat ? " seat" : ""}
                </Badge>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-muted-foreground">AI credits</span>
                  <span className="tabular-nums">
                    {ent.creditsRemaining.toLocaleString("en-US")} <span className="text-muted-foreground">/ {ent.creditsMonthly.toLocaleString("en-US")}</span>
                  </span>
                </div>
                <div
                  className="h-1.5 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="AI credits remaining"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={creditPct}
                >
                  <div className={creditPct < 15 ? "h-full rounded-full bg-warning" : "h-full rounded-full bg-primary"} style={{ width: `${creditPct}%` }} />
                </div>
                {byok?.byokProvider ? (
                  <p className="text-xs text-muted-foreground">
                    Using your {byok.byokProvider === "anthropic" ? "Anthropic" : "OpenAI"} key, so AI requests don’t use credits.
                  </p>
                ) : null}
              </div>
              {plan.maxProjects !== null ? (
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-muted-foreground">Projects</span>
                  <span className={atProjectLimit ? "font-medium text-amber-700 tabular-nums dark:text-warning" : "tabular-nums"}>
                    {owned.length} / {plan.maxProjects}
                  </span>
                </div>
              ) : null}
              {plan.id === "FREE" ? (
                <Link href="/settings/billing" className={buttonVariants({ size: "sm", className: "w-full" })}>
                  <SparklesIcon data-icon="inline-start" />
                  Upgrade to Pro
                </Link>
              ) : (
                <Link href="/settings/billing" className={buttonVariants({ size: "sm", variant: "outline", className: "w-full" })}>
                  Manage plan
                </Link>
              )}
            </div>

            {!byok?.byokProvider ? (
              <Link
                href="/settings#ai-keys"
                className="group flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm transition-colors hover:border-primary/40"
              >
                <KeyRoundIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">Bring your own AI key</span>
                  <span className="text-xs text-muted-foreground">Use your Anthropic or OpenAI key so AI actions don’t use credits.</span>
                </span>
              </Link>
            ) : null}

            <Link
              href="/import"
              className="group flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/5 p-4 text-sm transition-colors hover:bg-warning/10"
            >
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-warning" aria-hidden />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Moving from OpenAI Prism?</span>
                <span className="text-xs text-muted-foreground">Prism shuts down on January 1, 2027. Import each paper’s source zip before then.</span>
                <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary">
                  Open importer <ArrowRightIcon className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
              </span>
            </Link>
          </aside>
        </div>
      </main>
    </>
  );
}
