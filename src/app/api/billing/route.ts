import { json, requireUser, route } from "@/lib/api";
import { getEntitlements } from "@/lib/billing/entitlements";
import { PLANS } from "@/lib/billing/plans";
import { stripeConfigured } from "@/lib/billing/stripe";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export const GET = route(async () => {
  const user = await requireUser();
  const ent = await getEntitlements(user.id);
  const sub = await prisma.subscription.findUnique({ where: { userId: user.id }, include: { seatAssignments: true } });
  return json({
    plan: ent.plan.id,
    status: ent.status,
    viaSeat: ent.viaSeat,
    creditsRemaining: ent.creditsRemaining,
    creditsMonthly: ent.creditsMonthly,
    currentPeriodEnd: ent.currentPeriodEnd,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    seats: sub?.plan === "LAB" ? { total: sub.seats, assigned: sub.seatAssignments.map((s) => ({ email: s.email, claimed: !!s.userId })) } : null,
    plans: Object.values(PLANS),
    billingEnabled: stripeConfigured(),
  });
});
