import Stripe from "stripe";
import { Prisma } from "@prisma/client";
import { HttpError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { PLANS, type PlanId } from "./plans";

let client: Stripe | undefined;

export function stripeConfigured(): boolean {
  return Boolean(env.stripeSecretKey && env.stripePricePro && env.stripePriceLab);
}

export function getStripe(): Stripe {
  const key = env.stripeSecretKey;
  if (!key) throw new HttpError(503, "Billing is not configured on this deployment.", "billing_unconfigured");
  client ??= new Stripe(key, { appInfo: { name: "PaperForge", url: env.appUrl } });
  return client;
}

function priceFor(plan: Exclude<PlanId, "FREE">): string {
  const price = plan === "PRO" ? env.stripePricePro : env.stripePriceLab;
  if (!price) throw new HttpError(503, `STRIPE_PRICE_${plan} is not configured.`, "billing_unconfigured");
  return price;
}

function planForPrice(priceId: string | undefined, fallback?: string): PlanId {
  if (priceId && priceId === env.stripePricePro) return "PRO";
  if (priceId && priceId === env.stripePriceLab) return "LAB";
  return fallback === "PRO" || fallback === "LAB" ? fallback : "FREE";
}

async function ensureCustomer(user: { id: string; email: string; name: string }): Promise<string> {
  const sub = await prisma.subscription.upsert({
    where: { userId: user.id },
    create: { userId: user.id, plan: "FREE", aiCreditsMonthly: PLANS.FREE.aiCreditsMonthly },
    update: {},
  });
  if (sub.stripeCustomerId) return sub.stripeCustomerId;
  const customer = await getStripe().customers.create({ email: user.email, name: user.name, metadata: { userId: user.id } });
  await prisma.subscription.update({ where: { id: sub.id }, data: { stripeCustomerId: customer.id } });
  return customer.id;
}

export async function createCheckoutSession(user: { id: string; email: string; name: string }, plan: Exclude<PlanId, "FREE">): Promise<string> {
  const stripe = getStripe();
  const customer = await ensureCustomer(user);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: priceFor(plan), quantity: 1 }],
    allow_promotion_codes: true,
    success_url: `${env.appUrl}/settings/billing?checkout=success`,
    cancel_url: `${env.appUrl}/pricing?checkout=cancelled`,
    metadata: { userId: user.id, plan },
    subscription_data: { metadata: { userId: user.id, plan } },
  });
  if (!session.url) throw new HttpError(502, "Stripe did not return a checkout URL.");
  return session.url;
}

export async function createPortalSession(userId: string): Promise<string> {
  const sub = await prisma.subscription.findUnique({ where: { userId } });
  if (!sub?.stripeCustomerId) throw new HttpError(400, "No billing account yet — choose a plan first.", "no_customer");
  const session = await getStripe().billingPortal.sessions.create({ customer: sub.stripeCustomerId, return_url: `${env.appUrl}/settings/billing` });
  return session.url;
}

function periodEnd(sub: Stripe.Subscription): Date | null {
  // Newer API versions moved the period onto subscription items.
  const item = sub.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_end?: number }) | undefined;
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  const ts = item?.current_period_end ?? legacy;
  return ts ? new Date(ts * 1000) : null;
}

export async function syncSubscription(sub: Stripe.Subscription): Promise<void> {
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const item = sub.items.data[0];
  const plan = sub.status === "canceled" || sub.status === "incomplete_expired" ? "FREE" : planForPrice(item?.price?.id, sub.metadata?.plan);
  const quantity = Math.max(1, item?.quantity ?? 1);
  let userId: string | undefined = sub.metadata?.userId;
  if (!userId) userId = (await prisma.subscription.findUnique({ where: { stripeCustomerId: customerId } }))?.userId;
  if (!userId) {
    console.warn(`[stripe] subscription ${sub.id} has no matching user`);
    return;
  }
  const def = PLANS[plan];
  await prisma.subscription.upsert({
    where: { userId },
    create: {
      userId,
      plan,
      status: sub.status,
      stripeCustomerId: customerId,
      stripeSubscriptionId: sub.id,
      stripePriceId: item?.price?.id,
      seats: def.seats * quantity,
      aiCreditsMonthly: def.aiCreditsMonthly * quantity,
      currentPeriodEnd: periodEnd(sub),
      cancelAtPeriodEnd: sub.cancel_at_period_end,
    },
    update: {
      plan,
      status: sub.status,
      stripeCustomerId: customerId,
      stripeSubscriptionId: sub.id,
      stripePriceId: item?.price?.id,
      seats: def.seats * quantity,
      aiCreditsMonthly: def.aiCreditsMonthly * quantity,
      currentPeriodEnd: periodEnd(sub),
      cancelAtPeriodEnd: sub.cancel_at_period_end,
    },
  });
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | undefined {
  const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription;
  if (legacy) return typeof legacy === "string" ? legacy : legacy.id;
  const parent = (invoice as unknown as { parent?: { subscription_details?: { subscription?: string | { id: string } } } }).parent;
  const s = parent?.subscription_details?.subscription;
  return s ? (typeof s === "string" ? s : s.id) : undefined;
}

/** Applies a verified webhook event. Idempotent per event id. */
export async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  try {
    await prisma.stripeEvent.create({ data: { id: event.id, type: event.type } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return; // already processed
    throw e;
  }
  const stripe = getStripe();
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode === "subscription" && session.subscription) {
        const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
        await syncSubscription(await stripe.subscriptions.retrieve(id));
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(event.data.object);
      break;
    case "invoice.paid": {
      const subId = invoiceSubscriptionId(event.data.object);
      if (subId) {
        await prisma.subscription.updateMany({
          where: { stripeSubscriptionId: subId },
          data: { aiCreditsUsed: 0, creditsPeriodStart: new Date() },
        });
      }
      break;
    }
    default:
      break;
  }
}
