import { json, requireUser, route } from "@/lib/api";
import { createPortalSession } from "@/lib/billing/stripe";

export const runtime = "nodejs";

export const POST = route(async () => {
  const user = await requireUser();
  return json({ url: await createPortalSession(user.id) });
});
