import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Workspace } from "@/components/workspace/workspace";
import type { WsProject } from "@/components/workspace/context";
import { aiConfigured } from "@/lib/ai";
import { claimPendingAccess } from "@/lib/api";
import { stripeConfigured } from "@/lib/billing/stripe";
import { compilerServiceConfigured } from "@/lib/compile";
import { prisma } from "@/lib/db";
import { fileView, projectSummary } from "@/lib/services/projects";
import { requirePageUser } from "@/lib/session";
import { VENUES } from "@/lib/venues";

export const metadata: Metadata = { title: "Editor" };

async function loadAccess(projectId: string, userId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  if (project.ownerId === userId) return { project, role: "OWNER" as const };
  const member = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
  return member ? { project, role: member.role } : null;
}

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser(`/projects/${id}`);
  let access = await loadAccess(id, user.id);
  if (!access) {
    await claimPendingAccess(user);
    access = await loadAccess(id, user.id);
  }
  if (!access) notFound();
  const { project, role } = access;

  const [files, members, owner, me] = await Promise.all([
    prisma.projectFile.findMany({ where: { projectId: id }, orderBy: { path: "asc" } }),
    prisma.projectMember.findMany({ where: { projectId: id }, include: { user: { select: { id: true, name: true, email: true, image: true } } } }),
    prisma.user.findUnique({ where: { id: project.ownerId }, select: { id: true, name: true, email: true, image: true } }),
    prisma.user.findUnique({ where: { id: user.id }, select: { byokProvider: true } }),
  ]);

  const summary = projectSummary(project, role);
  const initialProject: WsProject = {
    id: summary.id,
    title: summary.title,
    venueId: summary.venueId,
    venueName: summary.venueName,
    engine: summary.engine as WsProject["engine"],
    role,
    blindMode: summary.blindMode,
    mainFile: project.mainFile,
    latexEngine: project.latexEngine,
    customRulebook: project.customRulebook,
    lastCompile: project.lastCompile,
  };

  const venues = VENUES.map((v) => ({ id: v.id, name: v.name, shortName: v.shortName, description: v.description, blindReview: v.blindReview }));

  return (
    <Suspense>
      <Workspace
        initial={{
          project: initialProject,
          files: files.map((f) => fileView(f)),
          people: [
            ...(owner ? [{ ...owner, role: "OWNER" as const }] : []),
            ...members.map((m) => ({ ...m.user, role: m.role, memberId: m.id })),
          ],
          me: { id: user.id, role },
        }}
        venues={venues}
        capabilities={{ ai: aiConfigured() || !!me?.byokProvider, billing: stripeConfigured(), latex: compilerServiceConfigured() }}
      />
    </Suspense>
  );
}
