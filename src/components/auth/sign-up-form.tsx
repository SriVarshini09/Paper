"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircleIcon, MailCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient, signUp } from "@/lib/auth-client";
import { SocialButtons, type SocialProvider } from "./social-buttons";

export const MIN_PASSWORD = 10;

export function CheckEmail({ email, next, onBack }: { email: string; next: string; onBack?: () => void }) {
  const [sent, setSent] = useState(false);
  async function resend() {
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
    if (error) toast.error(error.message ?? "Could not send the email");
    else {
      setSent(true);
      toast.success("Verification email sent");
    }
  }
  return (
    <div className="flex flex-col items-start gap-5">
      <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <MailCheckIcon className="size-5" />
      </span>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Check your email</h1>
        <p className="text-sm text-muted-foreground">
          We sent a verification link to <span className="font-medium text-foreground">{email}</span>. Open it to activate your account. It
          signs you in automatically.
        </p>
      </div>
      <p className="text-xs text-muted-foreground">Didn’t get it? Check spam, or send it again.</p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={resend} disabled={sent}>
          {sent ? "Sent" : "Resend email"}
        </Button>
        {onBack ? (
          <Button variant="ghost" onClick={onBack}>
            Use a different email
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function SignUpForm({ next, providers, requireVerification }: { next: string; providers: SocialProvider[]; requireVerification: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [awaitingVerification, setAwaitingVerification] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }
    setPending(true);
    setError(null);
    const { data, error: err } = await signUp.email({ name: name.trim(), email: email.trim(), password, callbackURL: next });
    setPending(false);
    if (err) {
      setError(
        err.code === "USER_ALREADY_EXISTS" || err.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" || err.status === 422
          ? "An account with this email already exists. Sign in instead."
          : (err.message ?? "Could not create your account."),
      );
      return;
    }
    if (requireVerification || !data?.token) {
      setAwaitingVerification(true);
      return;
    }
    router.push(next);
    router.refresh();
  }

  if (awaitingVerification) {
    return <CheckEmail email={email.trim()} next={next} onBack={() => setAwaitingVerification(false)} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="text-sm text-muted-foreground">Free forever for up to 3 papers. No credit card.</p>
      </div>

      <SocialButtons providers={providers} next={next} />

      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" autoComplete="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="h-10" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-10" />
          <p className="text-xs text-muted-foreground">Use your institutional email to accept invitations sent to it.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="password-hint"
            className="h-10"
          />
          <p id="password-hint" className="text-xs text-muted-foreground">
            At least {MIN_PASSWORD} characters.
          </p>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <Button type="submit" size="lg" className="h-10 w-full" disabled={pending}>
          {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
          Create account
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={`/sign-in${next !== "/projects" ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-medium text-primary underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
