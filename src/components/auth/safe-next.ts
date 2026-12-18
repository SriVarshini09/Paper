/**
 * Only same-origin, absolute-path redirects are allowed after auth ("/projects/abc"),
 * never protocol-relative ("//evil.com") or backslash tricks ("/\evil.com").
 */
export function safeNext(raw: string | string[] | null | undefined, fallback = "/projects"): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  // Reject control characters and whitespace that browsers may strip before resolving.
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return fallback;
  return value;
}

export function firstParam(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

/** Props of a page that only reads its query string (independent of generated route types). */
export interface SearchParamsProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}
