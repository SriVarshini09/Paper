import Anthropic from "@anthropic-ai/sdk";
import { AiRefusalError, AiUnavailableError, type AiProvider, type AiRequest, type AiResponse } from "./types";

/**
 * Claude via the official Anthropic SDK.
 * - Streams every request (long drafts/reviews would otherwise risk HTTP timeouts) and uses `finalMessage()`.
 * - Adaptive thinking with an explicit effort level.
 * - Server-side refusal fallbacks are enabled (`fallbacks: "default"`), so a safety-classifier decline is
 *   retried on the platform's fallback model inside the same call instead of failing the user's request.
 * - The manuscript context is sent as a separate cached system block so repeated actions on the same
 *   paper reuse the prompt cache.
 */
export function createAnthropicProvider(apiKey: string, model: string, byok: boolean): AiProvider {
  const client = new Anthropic({ apiKey });
  return {
    name: "anthropic",
    model,
    byok,
    async complete(req: AiRequest): Promise<AiResponse> {
      const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: req.system }];
      if (req.context) system.push({ type: "text", text: req.context, cache_control: { type: "ephemeral" } });
      const messages: Anthropic.Beta.BetaMessageParam[] = req.messages.map((m) => ({
        role: m.role,
        content:
          typeof m.content === "string"
            ? m.content
            : m.content.map((p) =>
                p.type === "text"
                  ? ({ type: "text", text: p.text } as const)
                  : ({ type: "image", source: { type: "base64", media_type: p.mediaType, data: p.base64 } } as const),
              ),
      }));
      try {
        const stream = client.beta.messages.stream({
          model,
          max_tokens: req.maxTokens ?? 32000,
          system,
          messages,
          thinking: { type: "adaptive" },
          output_config: { effort: req.effort ?? "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
        const message = await stream.finalMessage();
        if (message.stop_reason === "refusal") {
          throw new AiRefusalError(message.stop_details?.explanation ?? "The model declined this request.");
        }
        const text = message.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("");
        return {
          text,
          model: message.model,
          usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
        };
      } catch (err) {
        if (err instanceof AiRefusalError) throw err;
        if (err instanceof Anthropic.AuthenticationError) throw new AiUnavailableError("The Anthropic API key was rejected.");
        if (err instanceof Anthropic.RateLimitError) throw new AiUnavailableError("The AI provider is rate-limiting requests. Try again shortly.");
        if (err instanceof Anthropic.APIConnectionError) throw new AiUnavailableError("Could not reach the AI provider.");
        if (err instanceof Anthropic.APIError) throw new AiUnavailableError(`AI provider error (${err.status ?? "unknown"}): ${err.message}`);
        throw err;
      }
    },
  };
}
