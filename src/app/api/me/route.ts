import { claimPendingAccess, json, requireUser, route } from "@/lib/api";
import { aiConfigured } from "@/lib/ai";
import { getEntitlements } from "@/lib/billing/entitlements";
import { stripeConfigured } from "@/lib/billing/stripe";
import { compilerServiceConfigured } from "@/lib/compile";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export const GET = route(async () => {
  const user = await requireUser();
  await claimPendingAccess(user);
  const [ent, row] = await Promise.all([getEntitlements(user.id), prisma.user.findUnique({ where: { id: user.id }, select: { byokProvider: true } })]);
  return json({
    user,
    plan: { id: ent.plan.id, name: ent.plan.name, creditsRemaining: ent.creditsRemaining, creditsMonthly: ent.creditsMonthly, viaSeat: ent.viaSeat },
    byok: row?.byokProvider ?? null,
    capabilities: { ai: aiConfigured() || !!row?.byokProvider, billing: stripeConfigured(), latex: compilerServiceConfigured() },
  });
});
