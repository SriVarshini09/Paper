import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { safeNext, type SearchParamsProps } from "@/components/auth/safe-next";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { enabledSocialProviders } from "@/lib/auth";
import { env } from "@/lib/env";
import { optionalPageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignUpPage({ searchParams }: SearchParamsProps) {
  const params = await searchParams;
  const next = safeNext(params.next);
  if (await optionalPageUser()) redirect(next);
  return <SignUpForm next={next} providers={enabledSocialProviders} requireVerification={env.requireEmailVerification} />;
}
