import Link from "next/link";
import { CircleCheckIcon } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

const POINTS = [
  "Import Prism, Overleaf and arXiv projects in one click",
  "Live compliance for 10 venues, checked against your PDF",
  "Citations only from OpenAlex, arXiv, Semantic Scholar and Crossref",
  "Every AI edit is a diff you approve and an entry in the audit log",
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh flex-1 lg:grid-cols-[1fr_minmax(0,32rem)]">
      <div className="flex flex-col">
        <header className="flex h-14 items-center justify-between px-4 sm:px-6">
          <Logo />
          <ThemeToggle />
        </header>
        <main className="flex flex-1 items-start justify-center px-4 pt-8 pb-16 sm:items-center sm:pt-0">
          <div className="w-full max-w-sm">{children}</div>
        </main>
        <footer className="px-4 pb-6 text-center text-xs text-muted-foreground sm:px-6">
          <Link href="/" className="hover:text-foreground">
            ← Back to home
          </Link>
        </footer>
      </div>
      <aside className="relative hidden overflow-hidden border-l border-border bg-muted/40 lg:flex lg:flex-col lg:justify-center lg:gap-8 lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(40rem_24rem_at_100%_0%,color-mix(in_oklch,var(--primary)_14%,transparent),transparent)]"
        />
        <div className="relative flex flex-col gap-3">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">Built to replace OpenAI Prism</p>
          <h2 className="font-display text-3xl leading-tight font-semibold tracking-tight text-balance">
            Your papers, formatted for the venue and checked before you submit.
          </h2>
        </div>
        <ul className="relative flex flex-col gap-3">
          {POINTS.map((p) => (
            <li key={p} className="flex gap-2.5 text-sm">
              <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
