"use client";

import { createContext, useContext } from "react";
import type { ProposalView } from "@/lib/ai/actions";
import type { ComplianceResult } from "@/lib/compliance/checks";
import type { CodeEditorHandle } from "@/components/editor/code-editor";

export interface WsFile {
  path: string;
  mimeType: string;
  size: number;
  version: number;
  binary: boolean;
  content?: string;
  updatedAt: string;
}

export interface WsProject {
  id: string;
  title: string;
  venueId: string;
  venueName: string;
  engine: "latex" | "typst";
  role: "OWNER" | "EDITOR" | "COMMENTER";
  blindMode: boolean;
  mainFile: string;
  latexEngine: string;
  customRulebook: unknown;
  lastCompile: unknown;
}

export interface WsPerson {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  role: "OWNER" | "EDITOR" | "COMMENTER";
  memberId?: string;
}

export interface VenueOption {
  id: string;
  name: string;
  shortName: string;
  description: string;
  blindReview: "double" | "single" | "none";
}

export interface CompileDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  file?: string | null;
  line?: number | null;
}

export interface CompileState {
  running: boolean;
  ok: boolean | null;
  at?: string;
  durationMs?: number;
  pages?: number;
  diagnostics: CompileDiagnostic[];
  log?: string;
  pdfVersion: number;
  hasPdf: boolean;
}

export interface Capabilities {
  ai: boolean;
  latex: boolean;
  billing: boolean;
}

export interface MeInfo {
  plan: { id: string; name: string; creditsRemaining: number; creditsMonthly: number };
  byok: string | null;
}

export type Proposal = ProposalView;
export type Compliance = ComplianceResult;

export interface WorkspaceApi {
  meId: string;
  project: WsProject;
  files: WsFile[];
  activePath: string;
  canEdit: boolean;
  capabilities: Capabilities;
  me: MeInfo | null;
  compliance: Compliance | null;
  compile: CompileState;
  proposals: Proposal[];
  citeKeys: { key: string; title?: string; verified?: boolean }[];
  editor: React.RefObject<CodeEditorHandle | null>;
  cursorLine: number;
  openFile(path: string, line?: number): void;
  jumpTo(path: string, line: number): void;
  refreshFiles(): Promise<void>;
  refreshProposals(): Promise<void>;
  refreshCitations(): Promise<void>;
  refreshCompliance(): Promise<void>;
  refreshMe(): Promise<void>;
  runCompile(full?: boolean): Promise<void>;
  updateProject(patch: Partial<WsProject>): void;
  addProposal(p: Proposal): void;
  setLeftTab(tab: "files" | "literature" | "rules"): void;
  openAssistant(tab?: "coauthor" | "reviewer" | "comments" | "history"): void;
  /** Saves pending edits immediately (before AI calls so they see the latest text). */
  flushSaves(): Promise<void>;
}

export const WorkspaceContext = createContext<WorkspaceApi | null>(null);

export function useWorkspace(): WorkspaceApi {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace outside WorkspaceContext");
  return ctx;
}
