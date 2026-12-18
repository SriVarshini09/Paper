export type ProviderName = "anthropic" | "openai" | "mock";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string };

export interface AiMessage {
  role: "user" | "assistant";
  content: string | ContentPart[];
}

export interface AiRequest {
  /** Stable instructions (cached where the provider supports it). */
  system: string;
  /** Large, stable per-project context (manuscript + library); cached separately from the question. */
  context?: string;
  messages: AiMessage[];
  maxTokens?: number;
  /** Hint for providers: the task is light (grammar) vs heavy (drafting, review). */
  effort?: "low" | "medium" | "high";
}

export interface AiResponse {
  text: string;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface AiProvider {
  name: ProviderName;
  model: string;
  /** True when the user's own API key is used (no platform credits are charged). */
  byok: boolean;
  complete(req: AiRequest): Promise<AiResponse>;
}

export class AiUnavailableError extends Error {}
export class AiRefusalError extends Error {}
