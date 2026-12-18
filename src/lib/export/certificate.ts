import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { ComplianceResult } from "@/lib/compliance";

export interface CertificateInput {
  appName: string;
  appUrl: string;
  reportId: string;
  projectTitle: string;
  result: ComplianceResult;
  sourceSha256: string;
  pdfSha256?: string;
  pdfPages?: number;
  compiledAt?: string;
  ai: { acceptedEdits: number; tools: string[]; disclosurePresent: boolean };
}

/** Standard PDF fonts only cover WinAnsi; map common typography and drop the rest. */
export function winAnsi(s: string): string {
  return s
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/≤/g, "<=")
    .replace(/≥/g, ">=")
    .replace(/×/g, "x")
    .replace(/→/g, "->")
    .replace(/±/g, "+/-")
    .replace(/≈/g, "~")
    .replace(/[   ]/g, " ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e\n]/g, "");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = winAnsi(text).split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

const STATUS_COLOR = {
  pass: rgb(0.09, 0.5, 0.27),
  warning: rgb(0.75, 0.47, 0.03),
  fail: rgb(0.75, 0.13, 0.13),
  info: rgb(0.35, 0.38, 0.45),
} as const;

export async function buildCertificate(input: CertificateInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${input.appName} Compliance Certificate — ${winAnsi(input.projectTitle)}`);
  pdf.setProducer(input.appName);
  pdf.setCreator(input.appName);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const W = 612;
  const H = 792;
  const M = 54;
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;

  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
  };
  const ensure = (h: number) => {
    if (y - h < M + 30) newPage();
  };
  const textAt = (t: string, x: number, size: number, font = regular, color = rgb(0.1, 0.1, 0.12)) => page.drawText(winAnsi(t), { x, y, size, font, color });

  // Header band
  page.drawRectangle({ x: 0, y: H - 110, width: W, height: 110, color: rgb(0.11, 0.16, 0.27) });
  page.drawText(winAnsi(input.appName.toUpperCase()), { x: M, y: H - 50, size: 11, font: bold, color: rgb(0.75, 0.82, 0.95) });
  page.drawText("Venue Compliance Certificate", { x: M, y: H - 80, size: 22, font: bold, color: rgb(1, 1, 1) });
  y = H - 140;

  const r = input.result;
  textAt(input.projectTitle.slice(0, 110), M, 14, bold);
  y -= 20;
  textAt(`Target venue: ${r.venueName}`, M, 11);
  y -= 16;
  textAt(`Checked: ${new Date(r.generatedAt).toUTCString()}   ·   Report ID: ${input.reportId}`.replace("·", "|"), M, 9, regular, rgb(0.35, 0.38, 0.45));
  y -= 30;

  // Score box
  const verdictColor = r.verdict === "pass" ? STATUS_COLOR.pass : r.verdict === "warning" ? STATUS_COLOR.warning : STATUS_COLOR.fail;
  page.drawRectangle({ x: M, y: y - 56, width: W - 2 * M, height: 64, borderColor: verdictColor, borderWidth: 1.5, color: rgb(0.98, 0.98, 0.99) });
  page.drawText(`${r.score}`, { x: M + 18, y: y - 38, size: 34, font: bold, color: verdictColor });
  page.drawText("/ 100", { x: M + 18 + bold.widthOfTextAtSize(`${r.score}`, 34) + 6, y: y - 36, size: 12, font: regular, color: rgb(0.35, 0.38, 0.45) });
  const verdictLabel = r.verdict === "pass" ? "READY TO SUBMIT" : r.verdict === "warning" ? "SUBMITTABLE WITH WARNINGS" : "NOT COMPLIANT";
  page.drawText(verdictLabel, { x: M + 150, y: y - 22, size: 13, font: bold, color: verdictColor });
  page.drawText(winAnsi(`${r.counts.pass} passed · ${r.counts.warning} warnings · ${r.counts.fail} failed`).replace(/·/g, "|"), {
    x: M + 150,
    y: y - 40,
    size: 10,
    font: regular,
    color: rgb(0.2, 0.2, 0.25),
  });
  y -= 84;

  // Fingerprints
  textAt("Fingerprints", M, 11, bold);
  y -= 15;
  textAt(`Source SHA-256: ${input.sourceSha256}`, M, 8, mono);
  y -= 12;
  if (input.pdfSha256) {
    textAt(`PDF SHA-256:    ${input.pdfSha256}`, M, 8, mono);
    y -= 12;
    textAt(`PDF: ${input.pdfPages ?? "?"} page(s), compiled ${input.compiledAt ? new Date(input.compiledAt).toUTCString() : "n/a"}${r.basedOnCompile ? "" : " (layout checks estimated from source)"}`, M, 8, regular);
    y -= 12;
  } else {
    textAt("No compiled PDF: page/font checks were estimated from source.", M, 8, regular);
    y -= 12;
  }
  y -= 6;
  textAt("AI assistance", M, 11, bold);
  y -= 15;
  const aiLine = input.ai.acceptedEdits
    ? `${input.ai.acceptedEdits} AI-suggested edit(s) accepted by the authors (${input.ai.tools.join(", ")}). Disclosure statement ${input.ai.disclosurePresent ? "present" : "NOT found"}.`
    : "No AI-generated text was accepted into this manuscript.";
  for (const l of wrap(aiLine, regular, 9, W - 2 * M)) {
    textAt(l, M, 9);
    y -= 12;
  }
  y -= 10;

  // Checks table
  textAt("Checks", M, 11, bold);
  y -= 8;
  const colStatus = M;
  const colLabel = M + 62;
  const colMsg = M + 210;
  const msgWidth = W - M - colMsg;
  const order = { fail: 0, warning: 1, pass: 2, info: 3 } as const;
  const checks = [...r.checks].sort((a, b) => order[a.status] - order[b.status]);
  for (const c of checks) {
    const msgLines = wrap(c.message, regular, 8, msgWidth);
    const labelLines = wrap(c.label, bold, 8, colMsg - colLabel - 8);
    const h = Math.max(msgLines.length, labelLines.length) * 10 + 8;
    ensure(h);
    y -= 4;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.4, color: rgb(0.85, 0.86, 0.9) });
    y -= 9;
    page.drawText(c.status.toUpperCase(), { x: colStatus, y, size: 8, font: bold, color: STATUS_COLOR[c.status] });
    labelLines.forEach((l, i) => page.drawText(l, { x: colLabel, y: y - i * 10, size: 8, font: bold, color: rgb(0.1, 0.1, 0.12) }));
    msgLines.forEach((l, i) => page.drawText(l, { x: colMsg, y: y - i * 10, size: 8, font: regular, color: rgb(0.2, 0.2, 0.25) }));
    y -= (Math.max(msgLines.length, labelLines.length) - 1) * 10;
  }

  // Footer on every page
  const pages = pdf.getPages();
  pages.forEach((pg, i) => {
    const note = winAnsi(
      `Automated pre-submission check by ${input.appName} against its ${r.venueName} rulebook. Not an endorsement by the publisher; always confirm the venue's current call for papers.`,
    );
    const lines = wrap(note, regular, 7, W - 2 * M - 60);
    lines.forEach((l, k) => pg.drawText(l, { x: M, y: 34 - k * 9, size: 7, font: regular, color: rgb(0.45, 0.47, 0.52) }));
    pg.drawText(`${i + 1}/${pages.length}`, { x: W - M - 20, y: 34, size: 7, font: regular, color: rgb(0.45, 0.47, 0.52) });
  });
  return pdf.save();
}
