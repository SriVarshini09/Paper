import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { firstParam, safeNext, type SearchParamsProps } from "@/components/auth/safe-next";
import { SignInForm, type SignInNotice } from "@/components/auth/sign-in-form";
import { enabledSocialProviders } from "@/lib/auth";
import { optionalPageUser } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: SearchParamsProps) {
  const params = await searchParams;
  const next = safeNext(params.next);
  if (await optionalPageUser()) redirect(next);

  let notice: SignInNotice = null;
  if (firstParam(params.reset) === "1") notice = "reset";
  else if (firstParam(params.verified) === "1") notice = "verified";
  else if (firstParam(params.error)) notice = "oauth";

  return <SignInForm next={next} providers={enabledSocialProviders} notice={notice} />;
}
