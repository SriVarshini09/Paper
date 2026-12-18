import { env, isProduction } from "@/lib/env";

/**
 * Transactional email via Resend's HTTP API when RESEND_API_KEY is set.
 * In development without a key, the message is logged to the server console instead.
 */
export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const apiKey = env.resendApiKey;
  if (!apiKey) {
    if (isProduction) {
      console.error(`[email] RESEND_API_KEY missing; could not send "${subject}" to ${to}`);
      return;
    }
    console.info(`[email:dev] To: ${to}\nSubject: ${subject}\n\n${text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.emailFrom, to: [to], subject, html, text }),
  });
  if (!res.ok) {
    console.error(`[email] Resend responded ${res.status}: ${await res.text()}`);
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
