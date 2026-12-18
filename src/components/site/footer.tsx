import Link from "next/link";
import { APP_NAME, Logo } from "@/components/logo";

const COLUMNS = [
  {
    title: "Product",
    links: [
      { href: "/#features", label: "Features" },
      { href: "/#demo", label: "Compliance demo" },
      { href: "/#venues", label: "Venue rulebooks" },
      { href: "/pricing", label: "Pricing" },
    ],
  },
  {
    title: "Migrate",
    links: [
      { href: "/import", label: "Import from OpenAI Prism" },
      { href: "/import", label: "Import from Overleaf" },
      { href: "/#faq", label: "Migration FAQ" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/sign-in", label: "Sign in" },
      { href: "/sign-up", label: "Create an account" },
      { href: "/projects", label: "Dashboard" },
      { href: "/settings/billing", label: "Billing" },
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border/60 bg-muted/30">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="flex flex-col gap-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted-foreground">
            A calm, venue-aware studio for writing research papers in LaTeX or Typst — with citations that exist and AI edits you approve.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <div key={col.title} className="flex flex-col gap-2.5">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{col.title}</h2>
            <ul className="flex flex-col gap-2">
              {col.links.map((l) => (
                <li key={l.label}>
                  <Link href={l.href} className="text-sm text-foreground/80 transition-colors hover:text-foreground">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-border/60">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            © {new Date().getFullYear()} {APP_NAME}. Your manuscripts stay yours — export the full source at any time.
          </p>
          <p>Not affiliated with OpenAI, Overleaf, or any publisher named on this site.</p>
        </div>
      </div>
    </footer>
  );
}
