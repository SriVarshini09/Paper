"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { LoaderCircleIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { toast } from "sonner";
import { MIN_PASSWORD } from "@/components/auth/sign-up-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

export function ProfileForm({ name: initialName, email, emailVerified }: { name: string; email: string; emailVerified: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const [resent, setResent] = useState(false);
  const dirty = name.trim() !== initialName && name.trim().length > 0;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    const { error } = await authClient.updateUser({ name: name.trim() });
    setPending(false);
    if (error) {
      toast.error("Could not update your name", { description: error.message });
      return;
    }
    toast.success("Profile updated");
    router.refresh();
  }

  async function resend() {
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/settings" });
    if (error) toast.error(error.message ?? "Could not send the email");
    else {
      setResent(true);
      toast.success("Verification email sent");
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-name">Name</Label>
          <Input id="settings-name" autoComplete="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          <p className="text-xs text-muted-foreground">Used as the default author in new papers and shown to collaborators.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Label htmlFor="settings-email">Email</Label>
            {emailVerified ? <Badge variant="secondary">Verified</Badge> : <Badge variant="outline">Not verified</Badge>}
          </div>
          <Input id="settings-email" value={email} readOnly disabled />
          {!emailVerified ? (
            <p className="text-xs text-muted-foreground">
              Verify your email to accept project invitations and Lab seats.{" "}
              <button type="button" onClick={resend} disabled={resent} className="font-medium text-primary underline-offset-4 hover:underline disabled:opacity-60">
                {resent ? "Email sent" : "Send verification email"}
              </button>
            </p>
          ) : null}
        </div>
      </div>
      <Button type="submit" className="w-fit" disabled={!dirty || pending}>
        {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
        Save changes
      </Button>
    </form>
  );
}

export function PasswordForm({ hasPassword, socialProviders }: { hasPassword: boolean; socialProviders: string[] }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!hasPassword) {
    const names = socialProviders.map((p) => (p === "google" ? "Google" : p === "github" ? "GitHub" : p)).join(" and ");
    return (
      <p className="text-sm text-muted-foreground">
        You sign in with {names || "a social account"}, so there’s no password to change. To add one,{" "}
        <Link href="/forgot-password" className="font-medium text-primary underline-offset-4 hover:underline">
          request a password reset link
        </Link>
        .
      </p>
    );
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setPending(true);
    setError(null);
    const { error: err } = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true });
    setPending(false);
    if (err) {
      setError(err.code === "INVALID_PASSWORD" ? "Your current password is incorrect." : (err.message ?? "Could not change your password."));
      return;
    }
    setCurrent("");
    setNext("");
    toast.success("Password changed", { description: "Other devices have been signed out." });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="current-password">Current password</Label>
          <Input id="current-password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-password">New password</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters. Changing it signs out your other devices.</p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="outline" className="w-fit" disabled={pending || !current || !next}>
        {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
        Change password
      </Button>
    </form>
  );
}

const THEMES = [
  { id: "light", label: "Light", icon: SunIcon },
  { id: "dark", label: "Dark", icon: MoonIcon },
  { id: "system", label: "System", icon: MonitorIcon },
] as const;

export function AppearanceForm() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // next-themes only knows the stored theme after hydration.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);
  const current = mounted ? (theme ?? "system") : null;

  return (
    <div role="radiogroup" aria-label="Theme" className="grid max-w-md grid-cols-3 gap-2">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          aria-checked={current === t.id}
          onClick={() => setTheme(t.id)}
          className={cn(
            "flex flex-col items-center gap-1.5 rounded-lg border px-3 py-3 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            current === t.id ? "border-primary bg-primary/5 font-medium" : "border-border hover:bg-muted",
          )}
        >
          <t.icon className="size-4" aria-hidden />
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function SessionsForm() {
  const [pending, setPending] = useState(false);
  async function revoke() {
    setPending(true);
    const { error } = await authClient.revokeOtherSessions();
    setPending(false);
    if (error) toast.error("Could not sign out other sessions", { description: error.message });
    else toast.success("Signed out of all other devices");
  }
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">Signed in on a shared or lost device? End every session except this one.</p>
      <Button variant="outline" onClick={revoke} disabled={pending} className="w-fit shrink-0">
        {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
        Sign out other devices
      </Button>
    </div>
  );
}
