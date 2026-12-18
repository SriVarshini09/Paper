# PaperForge

**Write, format and submit research papers — a full replacement for OpenAI Prism (shutting down January 1, 2027).**

PaperForge is a calm, academic writing studio for LaTeX and Typst. It imports your Prism or Overleaf projects in one click, knows the formatting rules of the major venues, checks your compiled PDF against them as you write, only lets AI cite papers that actually exist, and never changes your manuscript without showing you a diff first.

---

## Features

| Area | What you get |
| --- | --- |
| **1-click import** | Upload a Prism / Overleaf / arXiv source ZIP. The main `.tex`/`.typ`, `.bib` files and assets are detected, the folder structure is kept, junk (`__MACOSX`, `.aux`, …) is dropped and a preview compiles immediately. Compile errors get an **AI Fix Error** button that proposes a minimal diff. |
| **Venue rulebooks** | JSON rulebooks + LaTeX/Typst templates for IEEE, ACM SIGCONF, NeurIPS/ICML, Springer LNCS, Elsevier, Nature/Science, APA 7, MLA 9, arXiv and Thesis/Product reports. |
| **Live compliance** | A sidebar scores the paper (Pass / Warning / Fail) on paper size, margins, fonts, columns, page and word limits, anonymity (authors, emails, self-references, acknowledgments, PDF metadata), references, required sections and AI disclosure — measured on the compiled PDF, with jump-to-line. |
| **Auto-Format to Venue** | Switch venue and the preamble, front matter, citation commands and bibliography style are rebuilt for the target template — as a reviewable diff, with a snapshot taken first. |
| **Custom rules** | Paste a call for papers (or upload its PDF) and get a rulebook with the evidence sentence for every extracted rule. |
| **Literature** | Live search across OpenAlex, arXiv, Semantic Scholar and Crossref; PDF import; Insert Citation writes verified BibTeX fetched by DOI/arXiv id. **Guardrail:** AI output may only cite keys in your `.bib` or found by live search — anything else becomes `[CITATION NEEDED]`. |
| **AI Co-Author** | Polish / rewrite / shorten / caption / draft, equation from photo, CSV/JSON → booktabs tables and pgfplots/SVG charts, a guided paper wizard grounded in real literature. Every edit is a diff you accept or reject **hunk by hunk**. |
| **Simulated reviewer** | A venue-aware peer review with scores and comments anchored to file and line numbers (quotes re-verified against your source). |
| **Transparency** | An AI audit log of every request and decision, and a 1-click publisher-specific AI-use disclosure statement (Elsevier, Springer Nature, IEEE, ACM, NeurIPS/ICML, APA, MLA, arXiv). |
| **Collaboration** | Owner / Editor / Commenter roles, comments anchored to source lines or PDF regions, snapshots with restore. |
| **Exports** | Submission PDF, LaTeX/Typst source `.zip`, `.docx`, and a Compliance Certificate PDF with source/PDF fingerprints. |
| **Billing** | Stripe Checkout, Billing Portal and webhooks. Free, Pro ($20/mo) and Lab ($99/mo, 6 seats with seat management and pooled monthly AI credits). Bring-your-own AI key on any plan. |

## Architecture

```
Next.js 16 (App Router, React 19, TypeScript, Tailwind 4, shadcn/ui on Base UI)
├── UI: CodeMirror 6 (LaTeX / Typst / BibTeX / Markdown, lint markers, Visual live-preview mode),
│       pdf.js viewer with PDF-region comments, diff cards, AI drawer
├── Route handlers (src/app/api/**) — auth, projects/files, compile, compliance, AI, literature,
│   sharing, snapshots, exports, billing, Stripe webhook
├── Prisma + PostgreSQL — users, accounts, sessions, subscriptions, projects, project_files,
│   citations, compliance_reports, ai_audit_logs, project_members, comments, snapshots, …
├── Better Auth — email/password, Google and GitHub OAuth
├── Storage — local disk (dev) or any S3-compatible store (AWS S3, Cloudflare R2, MinIO)
├── Typst previews compiled in-process (typst.ts) for instant feedback
└── services/compiler — FastAPI microservice in a locked-down container:
      TeX Live 2025 (pdflatex / xelatex / lualatex + bibtex / biber) and Typst,
      --no-shell-escape, per-job CPU / memory / process / output limits, timeouts,
      read-only root FS, no capabilities, no network
```

AI is provider-agnostic: `ANTHROPIC_API_KEY` (default model `claude-opus-5-5`, with Anthropic server-side refusal fallbacks enabled) or `OPENAI_API_KEY`, plus per-user BYOK keys encrypted with AES-256-GCM. `AI_PROVIDER=mock` gives a deterministic offline provider for tests and demos.

## Quick start (local development)

Requirements: Node.js ≥ 20.19, Docker.

```bash
npm install
cp .env.example .env          # then fill BETTER_AUTH_SECRET, ENCRYPTION_KEY, COMPILER_TOKEN

# PostgreSQL
docker run -d --name paperforge-db -p 5544:5432 \
  -e POSTGRES_USER=paperforge -e POSTGRES_PASSWORD=paperforge_dev -e POSTGRES_DB=paperforge postgres:16-alpine

# Sandboxed compiler (TeX Live + Typst)
docker build -t paperforge-compiler services/compiler
docker run -d --name paperforge-compiler -p 127.0.0.1:8088:8080 --read-only \
  --tmpfs /jobs:rw,uid=10001,gid=10001,mode=0700,size=1g --tmpfs /tmp:rw,size=256m \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 3g \
  -e COMPILER_TOKEN=<same value as in .env> paperforge-compiler

npm run db:migrate:dev
npm run dev                   # http://localhost:3000
```

Or run the whole stack with Docker Compose:

```bash
cp .env.example .env          # fill the secrets
docker compose up --build
```

### Configuration

All settings are documented in [`.env.example`](.env.example). Billing, OAuth, email, AI and S3 storage are optional — the app detects what is configured and hides or explains features that are not.

**Stripe:** create monthly prices for Pro ($20) and Lab ($99), set `STRIPE_PRICE_PRO` / `STRIPE_PRICE_LAB`, and point a webhook at `/api/stripe/webhook` with the `checkout.session.completed`, `customer.subscription.*` and `invoice.*` events.

## Testing

```bash
npm run lint
npm run typecheck
npm test                       # unit tests (vitest)
npm run build

# End-to-end acceptance run against a running server (needs the compiler service):
AI_PROVIDER=mock npm run dev   # in one terminal
npm run test:e2e               # in another
```

The end-to-end script signs up a throwaway account and walks the acceptance path over the real API: import a sample Prism-style ZIP → compile → switch the venue from arXiv to IEEE two-column via Auto-Format and accept the diff → confirm the compliance checker fails a page-limit and a blind-review violation → insert a real arXiv citation (resolved live) → accept an AI diff → export a compiled PDF and source ZIP.

Compiler-service tests run inside its image: `docker run --rm -e COMPILER_TOKEN=test paperforge-compiler python -m pytest -q`.

## Security notes

- LaTeX runs only in the compiler container with `--no-shell-escape`, `openin_any/openout_any=p`, resource limits and timeouts; uploaded paths are validated against traversal.
- User API keys are encrypted at rest (AES-256-GCM); they are never returned to the browser.
- Uploaded files are served with a restrictive content type and sandbox CSP.
- Optimistic concurrency (per-file versions) prevents silent overwrites between collaborators; AI hunks that no longer match the file are refused.
- Venue rulebooks encode published author guidelines as of late 2026 — always check the current call for papers before submitting.

## License

[MIT](LICENSE)
