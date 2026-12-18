"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheckIcon, ExternalLinkIcon, InfoIcon, LoaderCircleIcon, SparklesIcon, Trash2Icon, UserPlusIcon } from "lucide-react";
import { toast } from "sonner";
import { PricingTable, startCheckout } from "@/components/marketing/pricing";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { PLANS, type PlanDef, type PlanId } from "@/lib/billing/plans";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { SettingsSection } from "./settings-shell";

interface BillingState {
  plan: PlanId;
  status: string;
  viaSeat: boolean;
  creditsRemaining: number;
  creditsMonthly: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  seats: { total: number; assigned: { email: string; claimed: boolean }[] } | null;
  plans: PlanDef[];
  billingEnabled: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment past due",
  canceled: "Cancelled",
  unpaid: "Unpaid",
  incomplete: "Incomplete",
  incomplete_expired: "Expired",
  paused: "Paused",
};

function formatDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en", { year: "numeric", month: "long", day: "numeric" });
}

function SeatsManager({ seats, onChange }: { seats: NonNullable<BillingState["seats"]>; onChange: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  // The owner occupies one seat.
  const used = seats.assigned.length + 1;
  const full = used >= seats.total;

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAdding(true);
    try {
      await api("/api/billing/seats", { method: "POST", body: { email: email.trim() } });
      toast.success(`Seat assigned to ${email.trim()}`, { description: "We emailed them a link to sign in." });
      setEmail("");
      await onChange();
    } catch (err) {
      toast.error("Could not assign the seat", { description: errorMessage(err) });
    } finally {
      setAdding(false);
    }
  }

  async function remove(target: string) {
    setRemoving(target);
    try {
      await api("/api/billing/seats", { method: "DELETE", body: { email: target } });
      toast.success(`Removed ${target}`);
      await onChange();
    } catch (err) {
      toast.error("Could not remove the seat", { description: errorMessage(err) });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted-foreground">Seats in use (including you)</span>
        <span className="font-medium tabular-nums">
          {used} / {seats.total}
        </span>
      </div>
      {seats.assigned.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {seats.assigned.map((s) => (
            <li key={s.email} className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate text-sm">{s.email}</span>
              {s.claimed ? <Badge variant="secondary">Active</Badge> : <Badge variant="outline">Invited</Badge>}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${s.email}`}
                onClick={() => remove(s.email)}
                disabled={removing !== null}
              >
                {removing === s.email ? <LoaderCircleIcon className="animate-spin" /> : <Trash2Icon />}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No seats assigned yet. Add students or co-authors by email. They share your pool of AI credits.</p>
      )}
      <form onSubmit={add} className="flex flex-col gap-1.5">
        <Label htmlFor="seat-email">Add a seat</Label>
        <div className="flex gap-2">
          <Input
            id="seat-email"
            type="email"
            required
            placeholder="colleague@university.edu"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={full}
          />
          <Button type="submit" disabled={adding || full || !email.trim()}>
            {adding ? <LoaderCircleIcon className="animate-spin" /> : <UserPlusIcon />}
            Add
          </Button>
        </div>
        {full ? <p className="text-xs text-muted-foreground">All seats are in use. Remove someone or add seats in the billing portal.</p> : null}
      </form>
    </div>
  );
}

export function BillingPanel({ checkoutSuccess, upgrade }: { checkoutSuccess: boolean; upgrade: Exclude<PlanId, "FREE"> | null }) {
  const [data, setData] = useState<BillingState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [portalPending, setPortalPending] = useState(false);
  const [upgradePending, setUpgradePending] = useState(false);
  const toasted = useRef(false);
  const planId = data?.plan ?? "FREE";

  const load = useCallback(async () => {
    try {
      setData(await api<BillingState>("/api/billing"));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Stripe redirects back before its webhook has necessarily landed: poll briefly until the plan flips.
  useEffect(() => {
    if (!checkoutSuccess) return;
    if (!toasted.current) {
      toasted.current = true;
      toast.success("Thanks for subscribing!", { description: "Your plan is being activated." });
    }
    if (planId !== "FREE") return;
    let tries = 0;
    const id = window.setInterval(() => {
      tries += 1;
      void load();
      if (tries >= 10) window.clearInterval(id);
    }, 2000);
    return () => window.clearInterval(id);
  }, [checkoutSuccess, planId, load]);

  async function openPortal() {
    setPortalPending(true);
    try {
      const { url } = await api<{ url: string }>("/api/billing/portal", { method: "POST" });
      window.location.assign(url);
    } catch (err) {
      setPortalPending(false);
      if (err instanceof ApiError && err.code === "no_customer") toast.error("No billing account yet", { description: "Subscribe to a paid plan first." });
      else if (err instanceof ApiError && err.code === "billing_unconfigured") toast.error("Billing isn’t set up on this deployment yet");
      else toast.error("Could not open the billing portal", { description: errorMessage(err) });
    }
  }

  async function continueUpgrade(plan: Exclude<PlanId, "FREE">) {
    setUpgradePending(true);
    try {
      await startCheckout(plan, data?.plan);
    } catch {
      setUpgradePending(false);
    }
  }

  if (loadError) {
    return (
      <Alert variant="destructive">
        <InfoIcon />
        <AlertTitle>Could not load billing</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <span>{loadError}</span>
          <Button variant="outline" size="sm" className="w-fit" onClick={() => void load()}>
            Retry
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  const plan = PLANS[data.plan];
  const pct = data.creditsMonthly ? Math.max(0, Math.min(100, Math.round((data.creditsRemaining / data.creditsMonthly) * 100))) : 0;
  const periodEnd = formatDate(data.currentPeriodEnd);
  const paidOwner = data.plan !== "FREE" && !data.viaSeat;
  const showUpgradeCallout = upgrade && data.plan === "FREE" && !checkoutSuccess;

  return (
    <div className="flex flex-col gap-8">
      {checkoutSuccess ? (
        <Alert>
          <CircleCheckIcon className="text-success" />
          <AlertTitle>{data.plan === "FREE" ? "Payment received, activating your plan…" : `You’re on ${plan.name}. Thank you!`}</AlertTitle>
          <AlertDescription>
            {data.plan === "FREE"
              ? "This usually takes a few seconds. The page updates automatically."
              : `Your ${plan.aiCreditsMonthly.toLocaleString("en-US")} monthly AI credits and ${plan.name} features are ready to use.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {!data.billingEnabled ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>Payments aren’t enabled on this deployment</AlertTitle>
          <AlertDescription>Paid plans become available once the operator configures Stripe. All Free features work normally.</AlertDescription>
        </Alert>
      ) : null}

      {showUpgradeCallout ? (
        <Alert>
          <SparklesIcon className="text-primary" />
          <AlertTitle>Finish upgrading to {PLANS[upgrade].name}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              ${PLANS[upgrade].priceMonthly}/month. {PLANS[upgrade].tagline}
            </span>
            <Button size="sm" className="w-fit" onClick={() => continueUpgrade(upgrade)} disabled={upgradePending || !data.billingEnabled}>
              {upgradePending ? <LoaderCircleIcon className="animate-spin" /> : null}
              Continue to secure checkout
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <SettingsSection title="Current plan">
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="font-display text-2xl font-semibold">{plan.name}</span>
                {data.plan !== "FREE" ? (
                  <Badge variant={data.status === "active" || data.status === "trialing" ? "secondary" : "destructive"}>
                    {STATUS_LABEL[data.status] ?? data.status}
                  </Badge>
                ) : null}
              </div>
              <p className="text-sm text-muted-foreground">
                {data.viaSeat
                  ? "You have a Lab seat from your research group. Your lab’s owner manages billing."
                  : data.plan === "FREE"
                    ? "Free forever, with no card on file."
                    : `$${plan.priceMonthly}/month${periodEnd ? (data.cancelAtPeriodEnd ? `, ends on ${periodEnd}` : `, renews on ${periodEnd}`) : ""}.`}
              </p>
            </div>
            {paidOwner ? (
              <Button variant="outline" onClick={openPortal} disabled={portalPending}>
                {portalPending ? <LoaderCircleIcon className="animate-spin" /> : <ExternalLinkIcon />}
                Manage billing
              </Button>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-muted-foreground">AI credits this period{data.plan === "LAB" ? " (shared pool)" : ""}</span>
              <span className="tabular-nums">
                <span className="font-medium">{data.creditsRemaining.toLocaleString("en-US")}</span>{" "}
                <span className="text-muted-foreground">of {data.creditsMonthly.toLocaleString("en-US")} left</span>
              </span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label="AI credits remaining"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <div className={pct < 15 ? "h-full rounded-full bg-warning" : "h-full rounded-full bg-primary"} style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">
              Credits reset every billing month. Add your own API key in{" "}
              <Link href="/settings#ai-keys" className="font-medium text-primary underline-offset-4 hover:underline">
                Settings
              </Link>{" "}
              to stop using credits.
            </p>
          </div>

          {data.status === "past_due" && paidOwner ? (
            <Alert variant="destructive">
              <InfoIcon />
              <AlertTitle>Your last payment failed</AlertTitle>
              <AlertDescription>Update your payment method in the billing portal to keep {plan.name} features.</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </SettingsSection>

      {data.seats && !data.viaSeat ? (
        <SettingsSection title="Lab seats" description="Give students and co-authors Lab features. Everyone shares your pool of AI credits.">
          <SeatsManager seats={data.seats} onChange={load} />
        </SettingsSection>
      ) : null}

      <div className="flex flex-col gap-4">
        <h2 className="font-display text-xl font-semibold tracking-tight">{data.plan === "FREE" ? "Upgrade" : "Plans"}</h2>
        <PricingTable currentPlan={data.plan} />
      </div>
    </div>
  );
}
