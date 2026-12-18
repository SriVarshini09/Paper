import type { Subscription } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { PLANS, type PlanDef, type PlanId } from "./plans";

const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due"]);
const FREE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

export interface Entitlements {
  plan: PlanDef;
  /** The subscription whose credit pool is charged (owner's for Lab seats). */
  subscriptionId: string;
  creditsRemaining: number;
  creditsMonthly: number;
  viaSeat: boolean;
  status: string;
  currentPeriodEnd: Date | null;
}

async function ensureOwnSubscription(userId: string): Promise<Subscription> {
  const existing = await prisma.subscription.findUnique({ where: { userId } });
  if (existing) return existing;
  return prisma.subscription.upsert({
    where: { userId },
    create: { userId, plan: "FREE", aiCreditsMonthly: PLANS.FREE.aiCreditsMonthly },
    update: {},
  });
}

/** Free plans refill every 30 days; paid plans refill on Stripe `invoice.paid` (with a period-end fallback). */
async function maybeResetCredits(sub: Subscription): Promise<Subscription> {
  const now = Date.now();
  const periodExpired =
    sub.plan === "FREE"
      ? now - sub.creditsPeriodStart.getTime() > FREE_PERIOD_MS
      : sub.currentPeriodEnd !== null && now > sub.currentPeriodEnd.getTime() + 3 * 24 * 60 * 60 * 1000 && sub.creditsPeriodStart < sub.currentPeriodEnd;
  if (!periodExpired) return sub;
  return prisma.subscription.update({ where: { id: sub.id }, data: { aiCreditsUsed: 0, creditsPeriodStart: new Date() } });
}

function effectivePlan(sub: Subscription): PlanId {
  if (sub.plan === "FREE") return "FREE";
  return ACTIVE_STATUSES.has(sub.status) ? sub.plan : "FREE";
}

export async function getEntitlements(userId: string): Promise<Entitlements> {
  let own = await maybeResetCredits(await ensureOwnSubscription(userId));
  // A Lab seat upgrades a member whose own plan is lower.
  if (effectivePlan(own) === "FREE") {
    const seat = await prisma.seatAssignment.findFirst({
      where: { userId, subscription: { plan: "LAB", status: { in: [...ACTIVE_STATUSES] } } },
      include: { subscription: true },
    });
    if (seat) {
      const pool = await maybeResetCredits(seat.subscription);
      return {
        plan: PLANS.LAB,
        subscriptionId: pool.id,
        creditsRemaining: Math.max(0, pool.aiCreditsMonthly - pool.aiCreditsUsed),
        creditsMonthly: pool.aiCreditsMonthly,
        viaSeat: true,
        status: pool.status,
        currentPeriodEnd: pool.currentPeriodEnd,
      };
    }
  }
  const planId = effectivePlan(own);
  if (planId === "FREE" && own.aiCreditsMonthly !== PLANS.FREE.aiCreditsMonthly && own.plan !== "FREE") {
    own = await prisma.subscription.update({ where: { id: own.id }, data: { aiCreditsMonthly: PLANS.FREE.aiCreditsMonthly } });
  }
  const monthly = planId === "FREE" ? PLANS.FREE.aiCreditsMonthly : own.aiCreditsMonthly;
  return {
    plan: PLANS[planId],
    subscriptionId: own.id,
    creditsRemaining: Math.max(0, monthly - own.aiCreditsUsed),
    creditsMonthly: monthly,
    viaSeat: false,
    status: own.status,
    currentPeriodEnd: own.currentPeriodEnd,
  };
}

/** Atomically reserves credits; throws 402 when the pool is exhausted. */
export async function chargeCredits(ent: Entitlements, amount: number): Promise<void> {
  if (amount <= 0) return;
  const res = await prisma.subscription.updateMany({
    where: { id: ent.subscriptionId, aiCreditsUsed: { lte: ent.creditsMonthly - amount } },
    data: { aiCreditsUsed: { increment: amount } },
  });
  if (res.count === 0) {
    throw new HttpError(402, `Not enough AI credits (${amount} needed). Upgrade your plan or add your own API key in Settings.`, "credits_exhausted");
  }
}

export async function refundCredits(subscriptionId: string, amount: number): Promise<void> {
  if (amount <= 0) return;
  await prisma.subscription.updateMany({
    where: { id: subscriptionId, aiCreditsUsed: { gte: amount } },
    data: { aiCreditsUsed: { decrement: amount } },
  });
}

export async function assertCanCreateProject(userId: string): Promise<void> {
  const ent = await getEntitlements(userId);
  if (ent.plan.maxProjects === null) return;
  const count = await prisma.project.count({ where: { ownerId: userId } });
  if (count >= ent.plan.maxProjects) {
    throw new HttpError(402, `The ${ent.plan.name} plan includes ${ent.plan.maxProjects} projects. Upgrade to Pro for unlimited projects.`, "project_limit");
  }
}

export async function requireFeature(userId: string, feature: "docxExport" | "complianceCertificate" | "customRulebooks"): Promise<Entitlements> {
  const ent = await getEntitlements(userId);
  if (!ent.plan[feature]) {
    const label = { docxExport: "Word export", complianceCertificate: "Compliance certificates", customRulebooks: "Custom rulebooks" }[feature];
    throw new HttpError(402, `${label} is available on Pro and Lab plans.`, "upgrade_required");
  }
  return ent;
}
