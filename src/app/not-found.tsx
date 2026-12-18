import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <header className="flex h-14 items-center justify-between px-4 sm:px-6">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-24 text-center">
        <p className="font-display text-7xl font-semibold tracking-tight text-primary/80">404</p>
        <div className="flex max-w-md flex-col gap-2">
          <h1 className="font-display text-2xl font-semibold tracking-tight">This page isn’t in the manuscript</h1>
          <p className="text-sm text-muted-foreground">
            The link may be broken, or the paper may have been deleted or not shared with you. If someone invited you, sign in with the email
            address the invitation was sent to.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Link href="/projects" className={buttonVariants({ size: "lg" })}>
            Go to your papers
          </Link>
          <Link href="/" className={buttonVariants({ size: "lg", variant: "outline" })}>
            Home
          </Link>
        </div>
      </main>
    </div>
  );
}
