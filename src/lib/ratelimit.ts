import { HttpError } from "@/lib/api";

/**
 * Small in-process sliding-window limiter (per instance). It protects the compiler, AI providers
 * and scholarly APIs from accidental hammering; put a shared limiter (e.g. Redis) in front when
 * running several instances.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    const retry = Math.ceil((windowMs - (now - hits[0])) / 1000);
    throw new HttpError(429, `Too many requests — try again in ${retry}s.`, "rate_limited", { retryAfter: retry });
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 50_000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
}

export const LIMITS = {
  compile: [30, 60_000],
  ai: [20, 60_000],
  literature: [40, 60_000],
  import: [10, 60_000],
  export: [20, 60_000],
} as const satisfies Record<string, readonly [number, number]>;

export function limit(kind: keyof typeof LIMITS, userId: string) {
  const [n, w] = LIMITS[kind];
  rateLimit(`${kind}:${userId}`, n, w);
}
