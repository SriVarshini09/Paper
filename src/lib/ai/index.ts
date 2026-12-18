import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { createAnthropicProvider } from "./anthropic";
import { createMockProvider } from "./mock";
import { createOpenAiProvider } from "./openai";
import { AiUnavailableError, type AiProvider } from "./types";

export * from "./types";

/** Resolves the provider for a user: their own key (BYOK) first, then the platform key. */
export async function getProviderForUser(userId: string): Promise<AiProvider> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { byokProvider: true, byokKeyEncrypted: true } });
  if (user?.byokProvider && user.byokKeyEncrypted) {
    const key = decryptSecret(user.byokKeyEncrypted);
    if (user.byokProvider === "anthropic") return createAnthropicProvider(key, env.anthropicModel, true);
    if (user.byokProvider === "openai") return createOpenAiProvider(key, env.openaiModel, true);
  }
  return getPlatformProvider();
}

export function getPlatformProvider(): AiProvider {
  switch (env.aiProvider) {
    case "anthropic":
      if (!env.anthropicApiKey) break;
      return createAnthropicProvider(env.anthropicApiKey, env.anthropicModel, false);
    case "openai":
      if (!env.openaiApiKey) break;
      return createOpenAiProvider(env.openaiApiKey, env.openaiModel, false);
    case "mock":
      return createMockProvider();
  }
  throw new AiUnavailableError("AI is not configured on this deployment. Set ANTHROPIC_API_KEY or OPENAI_API_KEY, or add your own key in Settings.");
}

export function aiConfigured(): boolean {
  return env.aiProvider !== undefined;
}
