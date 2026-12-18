import Link from "next/link";
import { cn } from "@/lib/utils";

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "PaperForge";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-6", className)}>
      <rect x="4" y="3" width="20" height="26" rx="3" className="fill-primary/15 stroke-primary" strokeWidth="1.8" />
      <path d="M9 10h10M9 14h10M9 18h6" className="stroke-primary" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M21 22l3 3 5-7" className="stroke-success" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn("flex items-center gap-2 font-display text-lg font-semibold tracking-tight", className)}>
      <LogoMark />
      <span>{APP_NAME}</span>
    </Link>
  );
}
