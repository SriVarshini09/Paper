/** Plan catalogue — safe to import from client components (no secrets). */

export type PlanId = "FREE" | "PRO" | "LAB";

export interface PlanDef {
  id: PlanId;
  name: string;
  priceMonthly: number;
  tagline: string;
  aiCreditsMonthly: number;
  maxProjects: number | null;
  /** Seats included (Lab credits are pooled across seats). */
  seats: number;
  maxCollaboratorsPerProject: number | null;
  docxExport: boolean;
  complianceCertificate: boolean;
  customRulebooks: boolean;
  features: string[];
}

export const PLANS: Record<PlanId, PlanDef> = {
  FREE: {
    id: "FREE",
    name: "Free",
    priceMonthly: 0,
    tagline: "Everything you need to write and check one paper.",
    aiCreditsMonthly: 50,
    maxProjects: 3,
    seats: 1,
    maxCollaboratorsPerProject: 2,
    docxExport: false,
    complianceCertificate: false,
    customRulebooks: false,
    features: [
      "3 projects",
      "All 10 venue rulebooks + live compliance",
      "Prism / Overleaf ZIP import",
      "Verified literature search (OpenAlex, arXiv, Crossref, Semantic Scholar)",
      "50 AI credits / month",
      "Bring your own AI key on any plan (no credit usage)",
      "PDF + LaTeX source export",
    ],
  },
  PRO: {
    id: "PRO",
    name: "Pro",
    priceMonthly: 20,
    tagline: "For researchers who publish every term.",
    aiCreditsMonthly: 1000,
    maxProjects: null,
    seats: 1,
    maxCollaboratorsPerProject: 10,
    docxExport: true,
    complianceCertificate: true,
    customRulebooks: true,
    features: [
      "Unlimited projects",
      "1,000 AI credits / month",
      "Simulated peer reviewer + paper wizard",
      "Word (.docx) export",
      "Compliance certificate & pre-submission report",
      "Custom university / journal rulebooks",
    ],
  },
  LAB: {
    id: "LAB",
    name: "Lab",
    priceMonthly: 99,
    tagline: "For research groups and R&D teams.",
    aiCreditsMonthly: 6000,
    maxProjects: null,
    seats: 6,
    maxCollaboratorsPerProject: null,
    docxExport: true,
    complianceCertificate: true,
    customRulebooks: true,
    features: [
      "Everything in Pro",
      "6 seats with pooled 6,000 AI credits / month",
      "Seat management for students & co-authors",
      "Unlimited collaborators per project",
      "Shared AI-disclosure audit trail",
      "Priority compile queue",
    ],
  },
};

/** Credits charged per AI action (BYOK requests are free). */
export const CREDIT_COSTS = {
  grammar: 1,
  rewrite: 1,
  shorten: 1,
  fix_error: 1,
  caption: 1,
  equation: 2,
  draft: 4,
  outline: 3,
  review: 6,
  wizard: 12,
} as const;

export type CreditAction = keyof typeof CREDIT_COSTS;
