import { diffLines } from "diff";

/**
 * A reviewable change. Line indices refer to the ORIGINAL text (0-based), so any subset of
 * hunks can be applied independently — the basis of per-hunk Accept / Reject.
 */
export interface Hunk {
  id: string;
  /** 0-based index of the first original line replaced by this hunk. */
  oldStart: number;
  oldLines: string[];
  newLines: string[];
  contextBefore: string[];
  contextAfter: string[];
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function computeHunks(original: string, proposed: string, context = 2): Hunk[] {
  const norm = (s: string) => (s.endsWith("\n") ? s : s + "\n");
  const changes = diffLines(norm(original), norm(proposed));
  const origLines = splitLines(norm(original));
  const hunks: Hunk[] = [];
  let oldIdx = 0;
  let current: Hunk | null = null;
  const flush = () => {
    if (current) {
      current.contextAfter = origLines.slice(current.oldStart + current.oldLines.length, current.oldStart + current.oldLines.length + context);
      hunks.push(current);
      current = null;
    }
  };
  for (const change of changes) {
    const lines = splitLines(change.value);
    if (!change.added && !change.removed) {
      flush();
      oldIdx += lines.length;
      continue;
    }
    if (!current) {
      current = {
        id: `h${hunks.length + 1}`,
        oldStart: oldIdx,
        oldLines: [],
        newLines: [],
        contextBefore: origLines.slice(Math.max(0, oldIdx - context), oldIdx),
        contextAfter: [],
      };
    }
    if (change.removed) {
      current.oldLines.push(...lines);
      oldIdx += lines.length;
    } else {
      current.newLines.push(...lines);
    }
  }
  flush();
  return hunks;
}

/**
 * Applies the accepted hunks to `original`. Hunks are applied bottom-up so earlier offsets stay valid.
 * Throws if a hunk no longer matches the text (the file changed since the proposal was made).
 */
export function applyHunks(original: string, hunks: Hunk[], acceptedIds: Iterable<string>): string {
  const accepted = new Set(acceptedIds);
  const trailingNewline = original.endsWith("\n");
  const lines = splitLines(original.endsWith("\n") ? original : original + "\n");
  const chosen = hunks.filter((h) => accepted.has(h.id)).sort((a, b) => b.oldStart - a.oldStart);
  for (const h of chosen) {
    const current = lines.slice(h.oldStart, h.oldStart + h.oldLines.length);
    if (current.length !== h.oldLines.length || current.some((l, i) => l !== h.oldLines[i])) {
      throw new StaleHunkError(h.id);
    }
    lines.splice(h.oldStart, h.oldLines.length, ...h.newLines);
  }
  const joined = lines.join("\n");
  return trailingNewline || original === "" ? joined + (joined ? "\n" : "") : joined;
}

export class StaleHunkError extends Error {
  constructor(public hunkId: string) {
    super(`Hunk ${hunkId} no longer matches the current file`);
  }
}

/** Replace a [startLine, endLine] (1-based, inclusive) range of `text` with `replacement`. */
export function replaceLineRange(text: string, startLine: number, endLine: number, replacement: string): string {
  const lines = text.split("\n");
  const s = Math.max(1, startLine) - 1;
  const e = Math.min(lines.length, Math.max(startLine, endLine));
  const rep = replacement.replace(/\n$/, "").split("\n");
  lines.splice(s, e - s, ...rep);
  return lines.join("\n");
}

export function sliceLines(text: string, startLine: number, endLine: number): string {
  return text
    .split("\n")
    .slice(Math.max(1, startLine) - 1, endLine)
    .join("\n");
}
