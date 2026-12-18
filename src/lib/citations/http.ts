/**
 * Small HTTP helpers for the scholarly APIs: timeouts, a single polite retry,
 * an identifying User-Agent, and opt-in "polite pool" contact details taken
 * only from deployment env vars (never from any end user's data).
 */

/** Generic client name; deployments may add a contact URL via SCHOLARLY_CONTACT_URL (polite-pool etiquette). */
export const USER_AGENT = `PaperForge/1.0${process.env.SCHOLARLY_CONTACT_URL ? ` (+${process.env.SCHOLARLY_CONTACT_URL})` : ""}`;
const DEFAULT_TIMEOUT_MS = 12_000;

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly url: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface FetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Number of retries on 429 / 5xx / network errors (default 1). */
  retries?: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([timeout, external]) : timeout;
}

async function request(url: string, accept: string, opts: FetchOptions = {}): Promise<Response> {
  const retries = opts.retries ?? 1;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: accept, ...opts.headers },
        signal: combineSignals(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal),
        cache: "no-store",
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 3000) : 600 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        throw new HttpError(`${res.status} ${res.statusText} from ${new URL(url).host}`, res.status, url);
      }
      return res;
    } catch (err) {
      lastError = err;
      if (err instanceof HttpError) throw err;
      if (opts.signal?.aborted) throw err;
      if (attempt < retries) {
        await sleep(500 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<T> {
  const res = await request(url, "application/json", opts);
  return (await res.json()) as T;
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const res = await request(url, "application/atom+xml, application/xml, text/xml, text/plain, */*", opts);
  return res.text();
}

/** Contact address for OpenAlex's polite pool – only from deployment configuration. */
export function openAlexMailto(): string | undefined {
  return process.env.OPENALEX_MAILTO?.trim() || undefined;
}

/** Contact address for Crossref's polite pool – only from deployment configuration. */
export function crossrefMailto(): string | undefined {
  return process.env.CROSSREF_MAILTO?.trim() || undefined;
}

/** Semantic Scholar API key header, only if configured. */
export function s2Headers(): Record<string, string> {
  const key = process.env.S2_API_KEY?.trim();
  return key ? { "x-api-key": key } : {};
}

export function errorMessage(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 429) return "rate limited by the source API – try again shortly";
    return err.message;
  }
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") return "request timed out";
    return err.message;
  }
  return String(err);
}
