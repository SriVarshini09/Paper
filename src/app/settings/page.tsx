import type { Metadata } from "next";
import { AppearanceForm, PasswordForm, ProfileForm, SessionsForm } from "@/components/settings/account-forms";
import { ByokForm } from "@/components/settings/byok-form";
import { SettingsSection, SettingsShell } from "@/components/settings/settings-shell";
import { AppHeader } from "@/components/site/header";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requirePageUser("/settings");
  const accounts = await prisma.account.findMany({ where: { userId: user.id }, select: { providerId: true } });
  const hasPassword = accounts.some((a) => a.providerId === "credential");
  const social = accounts.map((a) => a.providerId).filter((p) => p !== "credential");

  return (
    <>
      <AppHeader user={user} />
      <SettingsShell active="/settings" title="Settings" description="Your profile, sign-in, AI provider keys and appearance.">
        <SettingsSection title="Profile">
          <ProfileForm name={user.name ?? ""} email={user.email} emailVerified={Boolean(user.emailVerified)} />
        </SettingsSection>

        <SettingsSection
          id="ai-keys"
          title="AI provider keys"
          description="Bring your own Anthropic or OpenAI key. AI actions then run on your account with the provider and don’t use credits."
        >
          <ByokForm />
        </SettingsSection>

        <SettingsSection title="Password">
          <PasswordForm hasPassword={hasPassword} socialProviders={social} />
        </SettingsSection>

        <SettingsSection title="Appearance" description="Light, dark, or match your system setting.">
          <AppearanceForm />
        </SettingsSection>

        <SettingsSection title="Sessions">
          <SessionsForm />
        </SettingsSection>
      </SettingsShell>
    </>
  );
}
