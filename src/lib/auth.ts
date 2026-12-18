import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { prisma } from "@/lib/db";
import { escapeHtml, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";

const socialProviders: Parameters<typeof betterAuth>[0]["socialProviders"] = {};
if (env.googleClientId && env.googleClientSecret) {
  socialProviders.google = { clientId: env.googleClientId, clientSecret: env.googleClientSecret };
}
if (env.githubClientId && env.githubClientSecret) {
  socialProviders.github = { clientId: env.githubClientId, clientSecret: env.githubClientSecret };
}

export const enabledSocialProviders = Object.keys(socialProviders) as ("google" | "github")[];

export const auth = betterAuth({
  appName: env.appName,
  baseURL: env.appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    requireEmailVerification: env.requireEmailVerification,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail(
        user.email,
        `Reset your ${env.appName} password`,
        `<p>Hi ${escapeHtml(user.name)},</p><p><a href="${escapeHtml(url)}">Reset your password</a>. The link expires in 1 hour.</p>`,
        `Reset your password: ${url}`,
      );
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail(
        user.email,
        `Verify your ${env.appName} email`,
        `<p>Welcome to ${escapeHtml(env.appName)}, ${escapeHtml(user.name)}!</p><p><a href="${escapeHtml(url)}">Verify your email address</a> to accept shared projects and lab seats.</p>`,
        `Verify your email: ${url}`,
      );
    },
  },
  socialProviders,
  session: {
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  plugins: [nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;
