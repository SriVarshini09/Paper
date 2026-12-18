import { z } from "zod";
import { json, parseJson, requireUser, route } from "@/lib/api";
import { createCheckoutSession } from "@/lib/billing/stripe";

export const runtime = "nodejs";

const Schema = z.object({ plan: z.enum(["PRO", "LAB"]) });

export const POST = route(async (req) => {
  const user = await requireUser();
  const { plan } = await parseJson(req, Schema);
  const url = await createCheckoutSession(user, plan);
  return json({ url });
});
