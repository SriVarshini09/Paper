import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { getEntitlements } from "@/lib/billing/entitlements";
import { prisma } from "@/lib/db";
import { escapeHtml, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";

export const runtime = "nodejs";
type P = { id: string };

export const GET = route<P>(async (_req, { params }) => {
  const { id } = await params;
  await requireProject(id);
  const [members, invites] = await Promise.all([
    prisma.projectMember.findMany({ where: { projectId: id }, include: { user: { select: { id: true, name: true, email: true, image: true } } } }),
    prisma.projectInvite.findMany({ where: { projectId: id } }),
  ]);
  return json({ members: members.map((m) => ({ id: m.id, role: m.role, user: m.user })), invites });
});

const InviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(320), role: z.enum(["EDITOR", "COMMENTER"]) });

/** Share a project. Existing verified users are added directly; others get a pending invite. */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "OWNER");
  const { email, role } = await parseJson(req, InviteSchema);
  if (email === user.email.toLowerCase()) throw new HttpError(400, "You already own this project", "self_invite");
  const ent = await getEntitlements(project.ownerId);
  const limitN = ent.plan.maxCollaboratorsPerProject;
  if (limitN !== null) {
    const count = (await prisma.projectMember.count({ where: { projectId: id } })) + (await prisma.projectInvite.count({ where: { projectId: id } }));
    if (count >= limitN) throw new HttpError(402, `The ${ent.plan.name} plan allows ${limitN} collaborators per project. Upgrade for more.`, "collaborator_limit");
  }
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, include: { accounts: { select: { providerId: true } } } });
  const trusted = existing && (existing.emailVerified || existing.accounts.some((a) => a.providerId !== "credential"));
  let status: "added" | "invited";
  if (existing && trusted) {
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: id, userId: existing.id } },
      create: { projectId: id, userId: existing.id, role },
      update: { role },
    });
    status = "added";
  } else {
    await prisma.projectInvite.upsert({ where: { projectId_email: { projectId: id, email } }, create: { projectId: id, email, role }, update: { role } });
    status = "invited";
  }
  const link = `${env.appUrl}/projects/${id}`;
  await sendEmail(
    email,
    `${user.name || user.email} shared “${project.title}” with you on ${env.appName}`,
    `<p>${escapeHtml(user.name || user.email)} invited you to collaborate on <strong>${escapeHtml(project.title)}</strong> as ${role.toLowerCase()}.</p><p><a href="${escapeHtml(link)}">Open the project</a>${status === "invited" ? " (sign up with this email address to accept)" : ""}.</p>`,
    `${user.name || user.email} invited you to "${project.title}" as ${role.toLowerCase()}: ${link}`,
  ).catch((err) => console.error("[members] invite email failed", err));
  return json({ status }, 201);
});
