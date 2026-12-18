"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckIcon, LoaderCircleIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSession } from "@/lib/auth-client";
import { PLANS, type PlanDef, type PlanId } from "@/lib/billing/plans";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";

const ORDER: PlanId[] = ["FREE", "PRO", "LAB"];

/** Starts Stripe Checkout (or the portal for existing subscribers) and handles the "billing not configured" case. */
export async function startCheckout(plan: Exclude<PlanId, "FREE">, currentPlan: PlanId | null | undefined): Promise<void> {
  try {
    const endpoint = currentPlan && currentPlan !== "FREE" ? "/api/billing/portal" : "/api/billing/checkout";
    const { url } = await api<{ url: string }>(endpoint, { method: "POST", body: endpoint.endsWith("checkout") ? { plan } : {} });
    window.location.assign(url);
  } catch (err) {
    if (err instanceof ApiError && err.code === "billing_unconfigured") {
      toast.error("Billing isn’t set up on this deployment yet", {
        description: "Paid plans are unavailable until the operator configures Stripe. Everything in the Free plan keeps working.",
      });
    } else if (err instanceof ApiError && err.code === "no_customer") {
      toast.error("No billing account found", { description: "Start a subscription first, then manage it here." });
    } else {
      toast.error("Could not open checkout", { description: errorMessage(err) });
    }
    throw err;
  }
}

function price(plan: PlanDef) {
  return plan.priceMonthly === 0 ? "$0" : `$${plan.priceMonthly}`;
}

export function PricingTable({ currentPlan: currentPlanProp, className }: { currentPlan?: PlanId | null; className?: string }) {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const signedIn = Boolean(session?.user);
  const [fetchedPlan, setFetchedPlan] = useState<PlanId | null>(null);
  const [busy, setBusy] = useState<PlanId | null>(null);
  const currentPlan = currentPlanProp !== undefined ? currentPlanProp : fetchedPlan;

  useEffect(() => {
    if (currentPlanProp !== undefined || !signedIn) return;
    let cancelled = false;
    api<{ plan: { id: PlanId } }>("/api/me")
      .then((me) => !cancelled && setFetchedPlan(me.plan.id))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentPlanProp, signedIn]);

  async function choose(plan: PlanDef) {
    if (plan.id === "FREE") {
      router.push(signedIn ? "/projects" : "/sign-up");
      return;
    }
    if (!signedIn) {
      router.push(`/sign-up?next=${encodeURIComponent(`/settings/billing?upgrade=${plan.id}`)}`);
      return;
    }
    setBusy(plan.id);
    try {
      await startCheckout(plan.id, currentPlan);
    } catch {
      setBusy(null);
    }
  }

  return (
    <div className={cn("grid gap-4 md:grid-cols-3", className)}>
      {ORDER.map((id) => {
        const plan = PLANS[id];
        const featured = id === "PRO";
        const isCurrent = signedIn && currentPlan === id;
        let cta: string;
        if (isCurrent) cta = "Current plan";
        else if (id === "FREE") cta = signedIn ? "Go to your papers" : "Start writing free";
        else if (signedIn && currentPlan && currentPlan !== "FREE") cta = `Switch to ${plan.name}`;
        else cta = `Upgrade to ${plan.name}`;

        return (
          <div
            key={id}
            className={cn(
              "relative flex flex-col gap-5 rounded-2xl border bg-card p-6",
              featured ? "border-primary/50 shadow-md ring-1 ring-primary/20" : "border-border",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xl font-semibold">{plan.name}</h3>
              {featured ? <Badge>Most popular</Badge> : null}
              {id === "LAB" ? <Badge variant="secondary">{plan.seats} seats</Badge> : null}
            </div>
            <div className="flex items-baseline gap-1">
              <span className="font-display text-4xl font-semibold tracking-tight">{price(plan)}</span>
              <span className="text-sm text-muted-foreground">/ month</span>
            </div>
            <p className="text-sm text-muted-foreground">{plan.tagline}</p>
            <ul className="flex flex-1 flex-col gap-2.5">
              {plan.features.map((f) => (
                <li key={f} className="flex gap-2 text-sm">
                  <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            {id === "FREE" && !isCurrent ? (
              <Link href={signedIn ? "/projects" : "/sign-up"} className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}>
                {cta}
              </Link>
            ) : (
              <Button
                size="lg"
                variant={featured ? "default" : "outline"}
                className="w-full"
                disabled={isCurrent || busy !== null || isPending}
                onClick={() => choose(plan)}
              >
                {busy === id ? <LoaderCircleIcon className="animate-spin" /> : null}
                {cta}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
