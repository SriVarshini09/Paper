import { z } from "zod";
import { HttpError, json, parseJson, requireUser, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { escapeHtml, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";

export const runtime = "nodejs";

async function labSubscription(userId: string) {
  const sub = await prisma.subscription.findUnique({ where: { userId }, include: { seatAssignments: true } });
  if (!sub || sub.plan !== "LAB" || !["active", "trialing", "past_due"].includes(sub.status)) {
    throw new HttpError(402, "Seat management requires an active Lab plan.", "lab_required");
  }
  return sub;
}

const Schema = z.object({ email: z.string().trim().toLowerCase().email().max(320) });

/** Lab owners assign seats by email; members share the pooled AI credits. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const sub = await labSubscription(user.id);
  const { email } = await parseJson(req, Schema);
  // The owner occupies one seat.
  if (sub.seatAssignments.length + 1 >= sub.seats) throw new HttpError(402, `All ${sub.seats} seats are in use. Add seats in the billing portal.`, "seats_full");
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, include: { accounts: { select: { providerId: true } } } });
  const trusted = existing && (existing.emailVerified || existing.accounts.some((a) => a.providerId !== "credential"));
  await prisma.seatAssignment.upsert({
    where: { subscriptionId_email: { subscriptionId: sub.id, email } },
    create: { subscriptionId: sub.id, email, userId: trusted ? existing!.id : null },
    update: {},
  });
  await sendEmail(
    email,
    `You have a ${env.appName} Lab seat`,
    `<p>${escapeHtml(user.name || user.email)} added you to their ${escapeHtml(env.appName)} Lab plan. <a href="${escapeHtml(env.appUrl)}/sign-in">Sign in</a> with this email to use it.</p>`,
    `${user.name || user.email} added you to their ${env.appName} Lab plan: ${env.appUrl}/sign-in`,
  ).catch((err) => console.error("[seats] email failed", err));
  return json({ ok: true }, 201);
});

export const DELETE = route(async (req) => {
  const user = await requireUser();
  const sub = await labSubscription(user.id);
  const { email } = await parseJson(req, Schema);
  await prisma.seatAssignment.deleteMany({ where: { subscriptionId: sub.id, email } });
  return json({ ok: true });
});
