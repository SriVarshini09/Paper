import type { Project } from "@prisma/client";
import { z } from "zod";
import { HttpError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { citationLibrary, loadFiles, rulebookFor, textFileMap } from "@/lib/projects";
import { withCredits } from "./actions";
import { getProviderForUser } from "./index";
import { baseSystem, extractTag, manuscriptContext, stripFences } from "./prompts";

const CommentSchema = z.object({
  file: z.string(),
  line: z.coerce.number().int().min(1),
  severity: z.enum(["critical", "major", "minor"]).catch("minor"),
  category: z.string().catch("general"),
  quote: z.string().optional().default(""),
  issue: z.string(),
  suggestion: z.string().catch(""),
});

export const ReviewSchema = z.object({
  summary: z.string(),
  recommendation: z.enum(["accept", "minor_revision", "major_revision", "reject"]).catch("major_revision"),
  scores: z
    .object({
      novelty: z.coerce.number().min(1).max(5),
      soundness: z.coerce.number().min(1).max(5),
      clarity: z.coerce.number().min(1).max(5),
      significance: z.coerce.number().min(1).max(5),
    })
    .partial()
    .default({}),
  strengths: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  missingBaselines: z.array(z.string()).default([]),
  comments: z.array(CommentSchema).default([]),
});

export type Review = Omit<z.infer<typeof ReviewSchema>, "comments"> & {
  comments: (z.infer<typeof CommentSchema> & { verified: boolean })[];
  model: string;
  provider: string;
};

function normalize(s: string) {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Re-anchors each comment to the line that actually contains its quote; flags comments we cannot verify. */
export function verifyReviewAnchors(review: z.infer<typeof ReviewSchema>, files: Map<string, string>): Review["comments"] {
  return review.comments.map((c) => {
    const text = files.get(c.file);
    if (!text) return { ...c, verified: false };
    const lines = text.split("\n");
    if (c.line > lines.length) c.line = lines.length;
    const quote = normalize(c.quote ?? "");
    if (!quote) return { ...c, verified: c.line <= lines.length };
    const probe = quote.slice(0, 80);
    for (let d = 0; d <= 3; d++) {
      for (const ln of [c.line - d, c.line + d]) {
        if (ln >= 1 && ln <= lines.length && normalize(lines[ln - 1]).includes(probe.slice(0, Math.min(40, probe.length)))) return { ...c, line: ln, verified: true };
      }
    }
    const idx = lines.findIndex((l) => normalize(l).includes(probe.slice(0, Math.min(40, probe.length))));
    return idx >= 0 ? { ...c, line: idx + 1, verified: true } : { ...c, verified: false };
  });
}

export async function runPeerReview(project: Project, userId: string, focus?: string): Promise<Review> {
  const files = await loadFiles(project.id);
  const textFiles = textFileMap(files);
  const rulebook = rulebookFor(project);
  const { entries } = await citationLibrary(project.id, textFiles);
  const provider = await getProviderForUser(userId);
  const sources = files.filter((f) => f.content !== null && /\.(tex|typ)$/.test(f.path)).map((f) => ({ path: f.path, content: f.content! }));
  if (!sources.length) throw new HttpError(400, "Nothing to review yet", "empty");

  const system = `${baseSystem(project.engine, rulebook, "review")}

You are now acting as a strict, fair Reviewer 2 for ${rulebook.name}. Judge the paper by that venue's standards: novelty, technical soundness, experimental rigor (baselines, ablations, statistical significance, reproducibility), clarity, related work coverage, and claims-vs-evidence alignment. ${rulebook.blindReview === "double" ? "The venue is double-blind; also flag anything that reveals author identity." : ""}
Every comment MUST cite a file and line number from the numbered manuscript and quote the exact text (verbatim, ≤ 25 words) it refers to. Do not name specific papers that are not in the citation library — describe the missing line of work instead.
Respond with JSON only, inside <review></review>, matching:
{"summary": string, "recommendation": "accept"|"minor_revision"|"major_revision"|"reject", "scores": {"novelty":1-5,"soundness":1-5,"clarity":1-5,"significance":1-5}, "strengths": string[], "weaknesses": string[], "missingBaselines": string[], "comments": [{"file": string, "line": number, "severity": "critical"|"major"|"minor", "category": string, "quote": string, "issue": string, "suggestion": string}]}`;

  const { result: response } = await withCredits(userId, "review", provider, () =>
    provider.complete({
      system,
      context: manuscriptContext(sources, entries),
      messages: [{ role: "user", content: `Review the manuscript.${focus ? ` Pay particular attention to: ${focus}` : ""}` }],
      effort: "high",
      maxTokens: 24000,
    }),
  );

  const raw = extractTag(response.text, "review") ?? stripFences(response.text);
  let parsed: z.infer<typeof ReviewSchema>;
  try {
    parsed = ReviewSchema.parse(JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)));
  } catch {
    throw new HttpError(502, "The reviewer returned an unreadable response. Please try again.", "bad_review");
  }
  const comments = verifyReviewAnchors(parsed, textFiles);
  await prisma.aiAuditLog.create({
    data: {
      projectId: project.id,
      userId,
      actionType: "review",
      provider: provider.name,
      model: response.model,
      accepted: true,
      details: { comments: comments.length, recommendation: parsed.recommendation, note: "Feedback only; no manuscript text generated." },
    },
  });
  return { ...parsed, comments, model: response.model, provider: provider.name };
}
