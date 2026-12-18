import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const dir = fileURLToPath(new URL("./sample-paper/", import.meta.url));

export const SAMPLE_PATHS = ["main.tex", "sections/method.tex", "references.bib"] as const;

/** The sample arXiv-style paper as a path → content map. */
export function sampleFiles(): Map<string, string> {
  return new Map(SAMPLE_PATHS.map((p) => [p, readFileSync(dir + p, "utf8")]));
}

/** Smallest valid PNG (1×1 transparent pixel), used as a figure asset. */
export const TINY_PNG = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
);

/**
 * Zips the sample the way a Prism / Overleaf export looks: everything inside one top-level folder,
 * plus macOS junk entries that the importer must drop.
 */
export async function sampleZip(opts: { folder?: string; junk?: boolean } = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  const prefix = opts.folder === undefined ? "sparse-routing-paper/" : opts.folder;
  for (const [path, content] of sampleFiles()) zip.file(prefix + path, content);
  zip.file(`${prefix}figures/overview.png`, TINY_PNG);
  if (opts.junk !== false) {
    zip.file("__MACOSX/._main.tex", "junk");
    zip.file(`${prefix}.DS_Store`, "junk");
    zip.file(`${prefix}main.aux`, "\\relax");
  }
  return zip.generateAsync({ type: "uint8array" });
}
