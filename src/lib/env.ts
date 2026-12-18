/** Centralised, lazily-validated server configuration. Never import from client components. */

function optional(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : undefined;
}

function required(name: string): string {
  const v = optional(name);
  if (!v) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  get appUrl() {
    return optional("NEXT_PUBLIC_APP_URL") ?? optional("BETTER_AUTH_URL") ?? "http://localhost:3000";
  },
  get appName() {
    return optional("NEXT_PUBLIC_APP_NAME") ?? "PaperForge";
  },
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get authSecret() {
    return required("BETTER_AUTH_SECRET");
  },
  get encryptionKey() {
    return optional("ENCRYPTION_KEY");
  },
  get googleClientId() {
    return optional("GOOGLE_CLIENT_ID");
  },
  get googleClientSecret() {
    return optional("GOOGLE_CLIENT_SECRET");
  },
  get githubClientId() {
    return optional("GITHUB_CLIENT_ID");
  },
  get githubClientSecret() {
    return optional("GITHUB_CLIENT_SECRET");
  },
  get resendApiKey() {
    return optional("RESEND_API_KEY");
  },
  get emailFrom() {
    return optional("EMAIL_FROM") ?? "PaperForge <no-reply@paperforge.app>";
  },
  get requireEmailVerification() {
    return optional("REQUIRE_EMAIL_VERIFICATION") === "true";
  },
  // AI
  get aiProvider(): "anthropic" | "openai" | "mock" | undefined {
    const explicit = optional("AI_PROVIDER");
    if (explicit === "anthropic" || explicit === "openai" || explicit === "mock") return explicit;
    if (optional("ANTHROPIC_API_KEY")) return "anthropic";
    if (optional("OPENAI_API_KEY")) return "openai";
    return undefined;
  },
  get anthropicApiKey() {
    return optional("ANTHROPIC_API_KEY");
  },
  get anthropicModel() {
    return optional("ANTHROPIC_MODEL") ?? "claude-opus-5-5";
  },
  get openaiApiKey() {
    return optional("OPENAI_API_KEY");
  },
  get openaiModel() {
    return optional("OPENAI_MODEL") ?? "gpt-5";
  },
  // Compiler
  get compilerUrl() {
    return optional("COMPILER_URL");
  },
  get compilerToken() {
    return optional("COMPILER_TOKEN");
  },
  // Storage
  get storageDriver(): "s3" | "local" {
    return optional("STORAGE_DRIVER") === "s3" ? "s3" : "local";
  },
  get localStorageDir() {
    return optional("LOCAL_STORAGE_DIR") ?? ".data/storage";
  },
  get s3() {
    return {
      bucket: optional("S3_BUCKET"),
      region: optional("S3_REGION") ?? "auto",
      endpoint: optional("S3_ENDPOINT"),
      accessKeyId: optional("S3_ACCESS_KEY_ID"),
      secretAccessKey: optional("S3_SECRET_ACCESS_KEY"),
      forcePathStyle: optional("S3_FORCE_PATH_STYLE") === "true",
    };
  },
  // Billing
  get stripeSecretKey() {
    return optional("STRIPE_SECRET_KEY");
  },
  get stripeWebhookSecret() {
    return optional("STRIPE_WEBHOOK_SECRET");
  },
  get stripePricePro() {
    return optional("STRIPE_PRICE_PRO");
  },
  get stripePriceLab() {
    return optional("STRIPE_PRICE_LAB");
  },
};

export const isProduction = process.env.NODE_ENV === "production";
