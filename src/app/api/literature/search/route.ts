import { HttpError, json, requireUser, route } from "@/lib/api";
import { ALL_SOURCES, searchLiterature } from "@/lib/citations";
import type { LiteratureSource } from "@/lib/citations/types";
import { limit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** Live search across OpenAlex, arXiv, Crossref and Semantic Scholar (results come only from the APIs). */
export const GET = route(async (req) => {
  const user = await requireUser();
  limit("literature", user.id);
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length < 2) throw new HttpError(400, "Enter a search query", "empty_query");
  const requested = (url.searchParams.get("sources") ?? "").split(",").filter(Boolean) as LiteratureSource[];
  const sources = requested.length ? requested.filter((s) => ALL_SOURCES.includes(s)) : ALL_SOURCES;
  const yearFrom = Number(url.searchParams.get("yearFrom")) || undefined;
  const { results, bySource } = await searchLiterature(q.slice(0, 300), sources, { limit: 10, yearFrom });
  return json({ results, bySource });
});
