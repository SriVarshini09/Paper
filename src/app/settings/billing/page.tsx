import type { Metadata } from "next";
import { firstParam, type SearchParamsProps } from "@/components/auth/safe-next";
import { BillingPanel } from "@/components/settings/billing-panel";
import { SettingsShell } from "@/components/settings/settings-shell";
import { AppHeader } from "@/components/site/header";
import { requirePageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Plan & billing" };

export default async function BillingPage({ searchParams }: SearchParamsProps) {
  const user = await requirePageUser("/settings/billing");
  const params = await searchParams;
  const checkoutSuccess = firstParam(params.checkout) === "success";
  const rawUpgrade = firstParam(params.upgrade);
  const upgrade = rawUpgrade === "PRO" || rawUpgrade === "LAB" ? rawUpgrade : null;

  return (
    <>
      <AppHeader user={user} />
      <SettingsShell active="/settings/billing" title="Plan & billing" description="Your subscription, AI credits and Lab seats.">
        <BillingPanel checkoutSuccess={checkoutSuccess} upgrade={upgrade} />
      </SettingsShell>
    </>
  );
}
