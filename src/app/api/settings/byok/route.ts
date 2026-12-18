import { z } from "zod";
import { json, parseJson, requireUser, route } from "@/lib/api";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export const GET = route(async () => {
  const user = await requireUser();
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { byokProvider: true, byokKeyEncrypted: true } });
  let masked: string | null = null;
  if (row?.byokKeyEncrypted) {
    try {
      masked = maskSecret(decryptSecret(row.byokKeyEncrypted));
    } catch {
      masked = "(unreadable — please re-enter)";
    }
  }
  return json({ provider: row?.byokProvider ?? null, masked });
});

const Schema = z.object({
  provider: z.enum(["anthropic", "openai"]),
  apiKey: z.string().trim().min(20).max(400).regex(/^[A-Za-z0-9_\-.]+$/, "That does not look like an API key"),
});

/** Bring-your-own-key: stored AES-256-GCM encrypted; AI requests made with it cost no PaperForge credits. */
export const PUT = route(async (req) => {
  const user = await requireUser();
  const { provider, apiKey } = await parseJson(req, Schema);
  await prisma.user.update({ where: { id: user.id }, data: { byokProvider: provider, byokKeyEncrypted: encryptSecret(apiKey) } });
  return json({ provider, masked: maskSecret(apiKey) });
});

export const DELETE = route(async () => {
  const user = await requireUser();
  await prisma.user.update({ where: { id: user.id }, data: { byokProvider: null, byokKeyEncrypted: null } });
  return json({ ok: true });
});
