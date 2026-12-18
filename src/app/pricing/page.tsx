import type { Metadata } from "next";
import { CheckIcon, InfoIcon, MinusIcon } from "lucide-react";
import { Faq, type FaqItem } from "@/components/marketing/faq";
import { PricingTable } from "@/components/marketing/pricing";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { firstParam, type SearchParamsProps } from "@/components/auth/safe-next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CREDIT_COSTS, PLANS, type PlanDef, type PlanId } from "@/lib/billing/plans";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Free, Pro ($20/month) and Lab ($99/month for 6 seats). Live venue compliance on every plan.",
};

const ORDER: PlanId[] = ["FREE", "PRO", "LAB"];

type Cell = string | boolean;
const ROWS: { label: string; value: (p: PlanDef) => Cell }[] = [
  { label: "Projects", value: (p) => (p.maxProjects === null ? "Unlimited" : String(p.maxProjects)) },
  { label: "AI credits / month", value: (p) => (p.id === "LAB" ? `${p.aiCreditsMonthly.toLocaleString("en-US")} pooled` : p.aiCreditsMonthly.toLocaleString("en-US")) },
  { label: "Seats", value: (p) => String(p.seats) },
  { label: "Collaborators per project", value: (p) => (p.maxCollaboratorsPerProject === null ? "Unlimited" : String(p.maxCollaboratorsPerProject)) },
  { label: "10 venue rulebooks + live compliance", value: () => true },
  { label: "Prism / Overleaf / arXiv import", value: () => true },
  { label: "Verified literature search", value: () => true },
  { label: "PDF + LaTeX/Typst source export", value: () => true },
  { label: "Word (.docx) export", value: (p) => p.docxExport },
  { label: "Compliance certificate", value: (p) => p.complianceCertificate },
  { label: "Custom rulebooks", value: (p) => p.customRulebooks },
  { label: "Lab seat management", value: (p) => p.id === "LAB" },
];

const ACTION_LABELS: Record<keyof typeof CREDIT_COSTS, string> = {
  grammar: "Grammar & style pass",
  rewrite: "Rewrite a passage",
  shorten: "Shorten to fit",
  fix_error: "Explain & fix a compile error",
  caption: "Figure / table caption",
  equation: "Equation from a photo",
  draft: "Draft a section",
  outline: "Outline a paper",
  review: "Simulated peer review",
  wizard: "Paper wizard (full first draft)",
};

const PRICING_FAQ: FaqItem[] = [
  {
    q: "What happens when I run out of AI credits?",
    a: "Writing, compiling, compliance checks, literature search and exports keep working. AI actions pause until credits refill at the start of your next billing month, or until you add your own API key.",
  },
  {
    q: "How do Lab seats work?",
    a: "The Lab owner assigns up to five more seats by email from Plan & billing. Members get Lab features and draw from the shared pool of 6,000 credits. Removing a seat takes effect immediately.",
  },
  {
    q: "Do unused credits roll over?",
    a: "No. Credits reset each billing month. Requests made with your own Anthropic or OpenAI key never use credits.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, any time from the billing portal. You keep paid features until the end of the period, then move to Free. Your projects and source files are never deleted when you downgrade.",
  },
];

function CellValue({ value }: { value: Cell }) {
  if (value === true) return <CheckIcon className="mx-auto size-4 text-success" aria-label="Included" />;
  if (value === false) return <MinusIcon className="mx-auto size-4 text-muted-foreground/60" aria-label="Not included" />;
  return <span className="tabular-nums">{value}</span>;
}

export default async function PricingPage({ searchParams }: SearchParamsProps) {
  const params = await searchParams;
  const cancelled = firstParam(params.checkout) === "cancelled";

  return (
    <>
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-14 sm:px-6 sm:py-20">
          <div className="flex max-w-2xl flex-col gap-3">
            <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Pricing</h1>
            <p className="text-lg text-muted-foreground">
              Every plan includes all 10 venue rulebooks, live compliance checks and verified citations. Paid plans add room to grow.
            </p>
          </div>

          {cancelled ? (
            <Alert>
              <InfoIcon />
              <AlertTitle>Checkout cancelled</AlertTitle>
              <AlertDescription>You weren’t charged. You can upgrade whenever you’re ready.</AlertDescription>
            </Alert>
          ) : null}

          <PricingTable />

          <div className="flex flex-col gap-4">
            <h2 className="font-display text-2xl font-semibold tracking-tight">Compare plans</h2>
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[40%] pl-5">Feature</TableHead>
                    {ORDER.map((id) => (
                      <TableHead key={id} className="text-center">
                        {PLANS[id].name}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ROWS.map((row) => (
                    <TableRow key={row.label}>
                      <TableCell className="pl-5 whitespace-normal">{row.label}</TableCell>
                      {ORDER.map((id) => (
                        <TableCell key={id} className="text-center">
                          <CellValue value={row.value(PLANS[id])} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="grid gap-10 lg:grid-cols-2">
            <div className="flex flex-col gap-4">
              <h2 className="font-display text-2xl font-semibold tracking-tight">How AI credits are counted</h2>
              <p className="text-sm text-muted-foreground">
                Each AI action costs a fixed number of credits, whatever its length. Literature search, citation verification, compliance checks
                and Auto-Format never use credits.
              </p>
              <div className="overflow-hidden rounded-2xl border border-border bg-card">
                <Table>
                  <TableBody>
                    {(Object.keys(CREDIT_COSTS) as (keyof typeof CREDIT_COSTS)[]).map((k) => (
                      <TableRow key={k}>
                        <TableCell className="pl-5">{ACTION_LABELS[k]}</TableCell>
                        <TableCell className="pr-5 text-right tabular-nums">
                          {CREDIT_COSTS[k]} credit{CREDIT_COSTS[k] === 1 ? "" : "s"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <h2 className="font-display text-2xl font-semibold tracking-tight">Billing questions</h2>
              <Faq items={PRICING_FAQ} />
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
