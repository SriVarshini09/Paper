import Link from "next/link";
import { CreditCardIcon, UserIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/settings", label: "Account", icon: UserIcon },
  { href: "/settings/billing", label: "Plan & billing", icon: CreditCardIcon },
] as const;

export function SettingsShell({ active, title, description, children }: { active: "/settings" | "/settings/billing"; title: string; description: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto grid w-full max-w-5xl flex-1 gap-8 px-4 py-8 sm:px-6 sm:py-10 md:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Settings" className="flex gap-1 md:flex-col">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active === n.href ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors",
              active === n.href ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <n.icon className="size-4" aria-hidden />
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="flex min-w-0 flex-col gap-8">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

export function SettingsSection({ id, title, description, children }: { id?: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-2xl border border-border bg-card">
      <div className="flex flex-col gap-1 border-b border-border px-5 py-4">
        <h2 className="font-medium">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="px-5 py-5">{children}</div>
    </section>
  );
}
