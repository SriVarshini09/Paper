import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { AppNav } from "./app-nav";
import { HeaderAuth } from "./header-auth";
import { MARKETING_LINKS } from "./nav-links";
import { UserMenu, type MenuUser } from "./user-menu";

/** Marketing header (landing, pricing, import marketing copy). Session is resolved client-side. */
export function SiteHeader({ className }: { className?: string }) {
  return (
    <header className={cn("sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur supports-backdrop-filter:bg-background/70", className)}>
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {MARKETING_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              {l.label}
            </Link>
          ))}
          <Link href="/import" className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            Import from Prism
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          <HeaderAuth />
        </div>
      </div>
    </header>
  );
}

/** Header for signed-in app pages (dashboard, import, settings). */
export function AppHeader({ user, className }: { user: MenuUser; className?: string }) {
  return (
    <header className={cn("sticky top-0 z-40 border-b border-border/60 bg-background/85 backdrop-blur", className)}>
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Logo href="/projects" />
        <AppNav />
        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          <UserMenu user={{ name: user.name, email: user.email, image: user.image }} />
        </div>
      </div>
    </header>
  );
}
