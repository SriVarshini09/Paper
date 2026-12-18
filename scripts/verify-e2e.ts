/**
 * End-to-end verification against a running PaperForge server (`npm run dev` or `npm start`).
 *
 *   BASE_URL=http://localhost:3000 npm run test:e2e
 *
 * Walks the acceptance path from the product spec over the real HTTP API:
 *   1. sign up a throwaway test account
 *   2. import a sample arXiv-style LaTeX ZIP (Prism/Overleaf layout) and compile it
 *   3. switch the venue from arXiv to IEEE two-column via Auto-Format, accept the diff, recompile
 *   4. confirm the compliance checker catches a page-limit and a blind-review violation
 *   5. insert a real arXiv citation (resolved live from arXiv)
 *   6. request an AI edit and accept its diff (server needs an AI provider; AI_PROVIDER=mock works offline)
 *   7. export the compiled submission PDF and the source ZIP
 *
 * The LaTeX steps need the sandboxed compiler service (COMPILER_URL). Exit code is non-zero on failure.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sampleZip } from "../tests/fixtures/sample";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT_DIR = process.env.E2E_OUT_DIR ?? join(process.cwd(), "test-results");
const ARXIV_ID = process.env.E2E_ARXIV_ID ?? "2005.14165"; // Brown et al., "Language Models are Few-Shot Learners"

let cookie = "";
let failures = 0;
const results: { step: string; ok: boolean; detail: string }[] = [];

function log(step: string, ok: boolean, detail = "") {
  results.push({ step, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? ` — ${detail}` : ""}`);
}

function skip(step: string, why: string) {
  results.push({ step, ok: true, detail: `skipped: ${why}` });
  console.log(`SKIP  ${step} — ${why}`);
}

async function http(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("origin", BASE);
  if (cookie) headers.set("cookie", cookie);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(BASE + path, { ...init, headers, body, redirect: "manual" });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) {
    const jar = new Map(cookie.split("; ").filter(Boolean).map((c) => [c.split("=")[0], c] as const));
    for (const c of set) {
      const pair = c.split(";")[0];
      jar.set(pair.split("=")[0], pair);
    }
    cookie = [...jar.values()].join("; ");
  }
  return res;
}

async function jsonOf<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
}

async function expectOk<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${what} failed: HTTP ${res.status} ${text.slice(0, 400)}`);
  }
  return jsonOf<T>(res);
}

interface Hunk {
  id: string;
  oldStart: number;
  oldLines: string[];
  newLines: string[];
}
interface Proposal {
  id: string;
  hunks: Hunk[];
  filePath: string;
  actionType: string;
}
interface Check {
  id: string;
  status: string;
  message: string;
}
interface Compliance {
  venueId: string;
  score: number;
  verdict: string;
  checks: Check[];
}
interface CompileRes {
  ok: boolean;
  pages?: number;
  hasPdf: boolean;
  diagnostics: { severity: string; message: string; file?: string; line?: number }[];
  compliance: Compliance;
}

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

async function getFile(pid: string, path: string) {
  return (await expectOk<{ file: { content: string; version: number } }>(await http(`/api/projects/${pid}/files/${enc(path)}`), `read ${path}`)).file;
}

async function putFile(pid: string, path: string, content: string) {
  const f = await getFile(pid, path);
  await expectOk(await http(`/api/projects/${pid}/files/${enc(path)}`, { method: "PUT", json: { content, expectedVersion: f.version } }), `save ${path}`);
}

async function compile(pid: string): Promise<CompileRes> {
  return expectOk<CompileRes>(await http(`/api/projects/${pid}/compile?full=1`, { method: "POST" }), "compile");
}

async function acceptAll(pid: string, p: Proposal) {
  return expectOk<{ status: string }>(await http(`/api/projects/${pid}/ai/proposals/${p.id}`, { method: "POST", json: { acceptedHunkIds: p.hunks.map((h) => h.id) } }), "accept proposal");
}

const check = (c: Compliance, id: string) => c.checks.find((x) => x.id === id);

async function main() {
  console.log(`PaperForge end-to-end verification against ${BASE}\n`);
  mkdirSync(OUT_DIR, { recursive: true });

  // 0. Server + capabilities
  const venues = await expectOk<{ venues: { id: string }[] }>(await http("/api/venues"), "list venues");
  log("Server reachable, venue rulebooks loaded", venues.venues.length >= 10, `${venues.venues.length} venues`);

  // 1. Throwaway test account (generated here; never printed)
  const email = `e2e-${randomBytes(6).toString("hex")}@paperforge.test`;
  const password = randomBytes(18).toString("base64url");
  const signup = await http("/api/auth/sign-up/email", { method: "POST", json: { name: "E2E Tester", email, password } });
  if (!signup.ok) throw new Error(`sign-up failed: HTTP ${signup.status} ${(await signup.text()).slice(0, 200)}`);
  if (!cookie.includes("session_token")) {
    await expectOk(await http("/api/auth/sign-in/email", { method: "POST", json: { email, password } }), "sign in");
  }
  const me = await expectOk<{ capabilities: { ai: boolean; latex: boolean }; plan: { id: string } }>(await http("/api/me"), "me");
  log("Signed up test account", true, `plan ${me.plan.id}; AI ${me.capabilities.ai ? "on" : "off"}; LaTeX service ${me.capabilities.latex ? "on" : "off"}`);

  // 2. Import sample ZIP
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(await sampleZip())], { type: "application/zip" }), "prism-export.zip");
  form.append("venueId", "arxiv");
  const imported = await expectOk<{ project: { id: string; venueId: string }; report: { mainFile: string; bibFiles: string[]; files: number; skipped: unknown[] } }>(
    await http("/api/projects/import", { method: "POST", body: form }),
    "import",
  );
  const pid = imported.project.id;
  const detail = await expectOk<{ project: { mainFile: string; venueId: string }; files: { path: string }[] }>(await http(`/api/projects/${pid}`), "project");
  const paths = detail.files.map((f) => f.path).sort();
  log(
    "Imported sample ZIP (main .tex, .bib and assets detected, folders kept)",
    detail.project.mainFile === "main.tex" && paths.includes("references.bib") && paths.includes("sections/method.tex") && paths.includes("figures/overview.png"),
    `${paths.length} files: ${paths.join(", ")}`,
  );

  if (!me.capabilities.latex) {
    skip("LaTeX compile / venue switch / page checks", "COMPILER_URL is not configured on the server");
  } else {
    const first = await compile(pid);
    log("Compiled imported paper (arXiv preprint)", first.ok && first.hasPdf, `${first.pages ?? "?"} pages`);
    if (!first.ok) console.log(first.diagnostics.slice(0, 5));

    // 3. Switch venue arXiv → IEEE two-column via Auto-Format
    const af = await expectOk<{ proposal: Proposal; warnings: string[] }>(await http(`/api/projects/${pid}/autoformat`, { method: "POST", json: { venueId: "ieee" } }), "auto-format");
    await acceptAll(pid, af.proposal);
    const main = await getFile(pid, "main.tex");
    const ieee = await compile(pid);
    const columns = check(ieee.compliance, "layout.columns");
    log(
      "Switched venue arXiv → IEEE 2-column (Auto-Format diff accepted, recompiled)",
      /\\documentclass\[conference\]\{IEEEtran\}/.test(main.content) && ieee.ok && ieee.compliance.venueId === "ieee" && columns?.status === "pass",
      `${af.proposal.hunks.length} hunks; ${ieee.pages} pages; columns ${columns?.status}; score ${ieee.compliance.score}`,
    );
    writeFileSync(join(OUT_DIR, "e2e-ieee-preview.pdf"), Buffer.from(await (await http(`/api/projects/${pid}/pdf`)).arrayBuffer()));

    // 4a. Page-limit violation: pad the paper past IEEE's 8 pages
    const method = await getFile(pid, "sections/method.tex");
    await putFile(pid, "sections/method.tex", method.content + "\n" + "\\clearpage\\null\n".repeat(9));
    const long = await compile(pid);
    const pagesCheck = check(long.compliance, "length.total-pages");
    log("Compliance catches page-limit violation", pagesCheck?.status === "fail" && long.compliance.verdict === "fail", `${long.pages} pages → ${pagesCheck?.status}: ${pagesCheck?.message}`);
    await putFile(pid, "sections/method.tex", method.content);
  }

  // 4b. Blind-review violation: enable double-blind on a paper that names its authors
  await expectOk(await http(`/api/projects/${pid}`, { method: "PATCH", json: { blindMode: true } }), "enable blind mode");
  const blind = await expectOk<{ compliance: Compliance }>(await http(`/api/projects/${pid}/compliance`), "compliance");
  const authors = check(blind.compliance, "anonymity.authors");
  const ack = check(blind.compliance, "anonymity.acknowledgments");
  log("Compliance catches blind-review violation", authors?.status === "fail", `authors ${authors?.status}; acknowledgments ${ack?.status}`);
  await expectOk(await http(`/api/projects/${pid}`, { method: "PATCH", json: { blindMode: false } }), "disable blind mode");

  // 5. Insert a real arXiv citation (metadata fetched live from arXiv by the server)
  const cite = await http(`/api/projects/${pid}/citations`, { method: "POST", json: { identifier: `arXiv:${ARXIV_ID}` } });
  if (!cite.ok) {
    log("Inserted real arXiv citation", false, `HTTP ${cite.status} ${(await cite.text()).slice(0, 200)}`);
  } else {
    const added = await jsonOf<{ key: string; insertText: string; record: { title: string; arxivId?: string } }>(cite);
    const main = await getFile(pid, "main.tex");
    await putFile(pid, "main.tex", main.content.replace("set strong baselines for retrieval.", `set strong baselines for retrieval, and large language models are few-shot learners ${added.insertText}.`));
    const bib = await getFile(pid, "references.bib");
    const lib = await expectOk<{ citations: { citeKey: string; verified: boolean; arxivId: string | null }[] }>(await http(`/api/projects/${pid}/citations`), "library");
    const entry = lib.citations.find((c) => c.citeKey === added.key);
    log(
      "Inserted real arXiv citation (verified BibTeX appended)",
      !!entry?.verified && entry.arxivId === ARXIV_ID && bib.content.includes(`{${added.key},`),
      `${added.key}: “${added.record.title}”`,
    );
  }

  // 6. AI edit → reviewable diff → accept
  if (!me.capabilities.ai) {
    skip("Accept an AI diff", "no AI provider on the server (set ANTHROPIC_API_KEY / OPENAI_API_KEY, or AI_PROVIDER=mock)");
  } else {
    const main = await getFile(pid, "main.tex");
    const sentence = "We utilize sparse routing in order to save a very large amount of memory.";
    const updated = main.content.replace("\\section{Conclusion}\n", `\\section{Conclusion}\n${sentence}\n`);
    await putFile(pid, "main.tex", updated);
    const line = updated.split("\n").findIndex((l) => l === sentence) + 1;
    const edit = await expectOk<{ proposal: Proposal }>(
      await http(`/api/projects/${pid}/ai/edit`, { method: "POST", json: { action: "grammar", filePath: "main.tex", range: { startLine: line, endLine: line } } }),
      "AI edit",
    );
    const before = (await getFile(pid, "main.tex")).content;
    const unchanged = before === updated; // nothing is applied until accepted
    await acceptAll(pid, edit.proposal);
    const after = (await getFile(pid, "main.tex")).content;
    const audit = await expectOk<{ logs: { actionType: string; accepted: boolean }[] }>(await http(`/api/projects/${pid}/audit`), "audit log");
    log(
      "AI edit arrived as a diff, applied only after accepting",
      unchanged && edit.proposal.hunks.length > 0 && after !== updated && !after.includes(sentence) && audit.logs.some((l) => l.actionType === "grammar" && l.accepted),
      `${edit.proposal.hunks.length} hunk(s); new line: ${after.split("\n")[line - 1]}`,
    );
  }

  // 7. Exports
  if (me.capabilities.latex) {
    const pdfRes = await http(`/api/projects/${pid}/export?format=pdf`);
    const pdf = Buffer.from(await pdfRes.arrayBuffer());
    const pdfOk = pdfRes.ok && pdf.subarray(0, 5).toString() === "%PDF-";
    writeFileSync(join(OUT_DIR, "e2e-submission.pdf"), pdf);
    log("Exported compiled submission PDF", pdfOk, `${(pdf.length / 1024).toFixed(0)} KB → ${join(OUT_DIR, "e2e-submission.pdf")}`);
    if (!pdfOk) console.log(pdf.toString("utf8").slice(0, 500));
  }
  const zipRes = await http(`/api/projects/${pid}/export?format=zip`);
  const zip = Buffer.from(await zipRes.arrayBuffer());
  log("Exported LaTeX source ZIP", zipRes.ok && zip.subarray(0, 2).toString() === "PK", `${(zip.length / 1024).toFixed(0)} KB`);
  const docx = await http(`/api/projects/${pid}/export?format=docx`);
  if (me.plan.id === "FREE") {
    const body = await jsonOf<{ code?: string }>(docx);
    log("Plan gating: .docx export requires Pro", docx.status === 402 && body.code === "upgrade_required", `HTTP ${docx.status}`);
  } else log("Exported .docx", docx.ok, `HTTP ${docx.status}`);

  // Cleanup
  await http(`/api/projects/${pid}`, { method: "DELETE" });

  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  writeFileSync(join(OUT_DIR, "e2e-report.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2));
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(`\nFAIL  ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
