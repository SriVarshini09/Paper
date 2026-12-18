"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { MenuIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/lib/auth-client";
import { MARKETING_LINKS } from "./nav-links";
import { UserMenu } from "./user-menu";

/** Right-hand side of the marketing header: resolves the session on the client so marketing pages stay static. */
export function HeaderAuth() {
  const { data, isPending } = useSession();
  const router = useRouter();
  const user = data?.user;

  return (
    <div className="flex items-center gap-1.5">
      {isPending ? (
        <Skeleton className="h-8 w-28 rounded-lg" />
      ) : user ? (
        <>
          <Link href="/projects" className={buttonVariants({ size: "sm", className: "hidden sm:inline-flex" })}>
            Dashboard
          </Link>
          <UserMenu user={{ name: user.name, email: user.email, image: user.image }} />
        </>
      ) : (
        <>
          <Link href="/sign-in" className={buttonVariants({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}>
            Sign in
          </Link>
          <Link href="/sign-up" className={buttonVariants({ size: "sm" })}>
            Start free
          </Link>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation">
              <MenuIcon />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-48">
          {MARKETING_LINKS.map((l) => (
            <DropdownMenuItem key={l.href} onClick={() => router.push(l.href)}>
              {l.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onClick={() => router.push("/import")}>Import from Prism</DropdownMenuItem>
          <DropdownMenuSeparator />
          {user ? (
            <DropdownMenuItem onClick={() => router.push("/projects")}>Dashboard</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => router.push("/sign-in")}>Sign in</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
