import type { Metadata } from "next";
import { firstParam, type SearchParamsProps } from "@/components/auth/safe-next";
import { ResetPasswordForm } from "@/components/auth/password-reset-forms";

export const metadata: Metadata = { title: "Choose a new password" };

/** Better Auth redirects here as /reset-password?token=… (or ?error=INVALID_TOKEN). */
export default async function ResetPasswordPage({ searchParams }: SearchParamsProps) {
  const params = await searchParams;
  const token = firstParam(params.token) ?? null;
  const invalid = Boolean(firstParam(params.error));
  return <ResetPasswordForm token={token} invalid={invalid} />;
}
