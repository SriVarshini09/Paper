import type { Rulebook } from "@/lib/venues/types";
import { runCompliance, type ComplianceResult } from "./checks";
import { analyzeLatex } from "./latex-model";
import type { CompileSummary, DocModel } from "./model";
import { analyzeTypst } from "./typst-model";

export type { ComplianceResult, CheckResult, CheckStatus } from "./checks";
export type { DocModel, CompileSummary, PdfStats } from "./model";

export interface ProjectSource {
  engine: "latex" | "typst";
  main: string;
  /** Text files only, keyed by path. */
  files: Map<string, string> | Record<string, string>;
}

export function toFileMap(files: ProjectSource["files"]): Map<string, string> {
  return files instanceof Map ? files : new Map(Object.entries(files));
}

export function analyzeProject(src: ProjectSource): DocModel {
  const files = toFileMap(src.files);
  return src.engine === "typst" ? analyzeTypst({ files, main: src.main }) : analyzeLatex({ files, main: src.main });
}

export function checkCompliance(
  src: ProjectSource,
  rulebook: Rulebook,
  opts: { blindMode: boolean; compile?: CompileSummary | null; acceptedAiEdits?: number },
): { model: DocModel; result: ComplianceResult } {
  const model = analyzeProject(src);
  return { model, result: runCompliance({ model, rulebook, ...opts }) };
}
