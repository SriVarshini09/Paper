import OpenAI from "openai";
import { AiUnavailableError, type AiProvider, type AiRequest, type AiResponse } from "./types";

/** OpenAI via the official SDK (Responses API). */
export function createOpenAiProvider(apiKey: string, model: string, byok: boolean): AiProvider {
  const client = new OpenAI({ apiKey });
  return {
    name: "openai",
    model,
    byok,
    async complete(req: AiRequest): Promise<AiResponse> {
      const instructions = req.context ? `${req.system}\n\n${req.context}` : req.system;
      try {
        const response = await client.responses.create({
          model,
          instructions,
          max_output_tokens: req.maxTokens ?? 32000,
          input: req.messages.map((m) => ({
            role: m.role,
            content:
              typeof m.content === "string"
                ? m.content
                : m.content.map((p) =>
                    p.type === "text"
                      ? { type: "input_text" as const, text: p.text }
                      : { type: "input_image" as const, image_url: `data:${p.mediaType};base64,${p.base64}`, detail: "auto" as const },
                  ),
          })) as OpenAI.Responses.ResponseInput,
        });
        return {
          text: response.output_text,
          model: response.model,
          usage: { inputTokens: response.usage?.input_tokens, outputTokens: response.usage?.output_tokens },
        };
      } catch (err) {
        if (err instanceof OpenAI.AuthenticationError) throw new AiUnavailableError("The OpenAI API key was rejected.");
        if (err instanceof OpenAI.RateLimitError) throw new AiUnavailableError("The AI provider is rate-limiting requests. Try again shortly.");
        if (err instanceof OpenAI.APIError) throw new AiUnavailableError(`AI provider error (${err.status ?? "unknown"}): ${err.message}`);
        throw err;
      }
    },
  };
}
