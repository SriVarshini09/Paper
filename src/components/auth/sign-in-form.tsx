"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CircleAlertIcon, CircleCheckIcon, LoaderCircleIcon, MailIcon } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient, signIn } from "@/lib/auth-client";
import { SocialButtons, type SocialProvider } from "./social-buttons";

export type SignInNotice = "reset" | "verified" | "oauth" | null;

const NOTICES: Record<Exclude<SignInNotice, null>, { tone: "ok" | "error"; title: string; body: string }> = {
  reset: { tone: "ok", title: "Password updated", body: "Sign in with your new password." },
  verified: { tone: "ok", title: "Email verified", body: "Thanks! Sign in to continue." },
  oauth: { tone: "error", title: "Sign-in was not completed", body: "The provider returned an error or the request was cancelled. Please try again." },
};

export function SignInForm({ next, providers, notice }: { next: string; providers: SocialProvider[]; notice: SignInNotice }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setUnverified(false);
    const { error: err } = await signIn.email({ email: email.trim(), password, callbackURL: next });
    if (err) {
      setPending(false);
      if (err.code === "EMAIL_NOT_VERIFIED" || err.status === 403) {
        setUnverified(true);
        return;
      }
      setError(err.status === 401 || err.code === "INVALID_EMAIL_OR_PASSWORD" ? "That email and password don’t match." : (err.message ?? "Could not sign in."));
      return;
    }
    router.push(next);
    router.refresh();
  }

  async function resend() {
    const { error: err } = await authClient.sendVerificationEmail({ email: email.trim(), callbackURL: next });
    if (err) {
      toast.error(err.message ?? "Could not send the email");
      return;
    }
    setResent(true);
    toast.success("Verification email sent");
  }

  const n = notice ? NOTICES[notice] : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="text-sm text-muted-foreground">Sign in to your papers.</p>
      </div>

      {n ? (
        <Alert variant={n.tone === "error" ? "destructive" : "default"}>
          {n.tone === "error" ? <CircleAlertIcon /> : <CircleCheckIcon className="text-success" />}
          <AlertTitle>{n.title}</AlertTitle>
          <AlertDescription>{n.body}</AlertDescription>
        </Alert>
      ) : null}

      <SocialButtons providers={providers} next={next} />

      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-10" />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link href="/forgot-password" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-10"
          />
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        {unverified ? (
          <Alert>
            <MailIcon />
            <AlertTitle>Verify your email first</AlertTitle>
            <AlertDescription className="flex flex-col gap-2">
              <span>We sent a verification link when you signed up. Open it, then sign in again.</span>
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={resend} disabled={resent}>
                {resent ? "Email sent" : "Resend verification email"}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        <Button type="submit" size="lg" className="h-10 w-full" disabled={pending}>
          {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
          Sign in
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        New here?{" "}
        <Link href={`/sign-up${next !== "/projects" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-primary underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
