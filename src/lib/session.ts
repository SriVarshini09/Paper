import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

/** Server-component helper: the signed-in user or a redirect to sign-in. */
export async function requirePageUser(next: string) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return session.user;
}

export async function optionalPageUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user ?? null;
}
