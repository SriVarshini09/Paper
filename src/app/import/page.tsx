import type { Metadata } from "next";
import { CircleCheckIcon, InfoIcon } from "lucide-react";
import { ImportZipForm } from "@/components/import/import-zip";
import { AppHeader } from "@/components/site/header";
import { requirePageUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Import from OpenAI Prism",
  description: "Move a paper from OpenAI Prism, Overleaf or arXiv in one click: upload the source zip and keep writing.",
};

const SOURCES = [
  { name: "OpenAI Prism", how: "Open the project and download its source files as a .zip. Do this for every paper before January 1, 2027." },
  { name: "Overleaf", how: "Menu → Download → Source. The zip contains your .tex, .bib, figures and class files." },
  { name: "arXiv", how: "From the abstract page, choose “TeX Source” (or “Other formats → Download source”)." },
];

const KEPT = [
  "Every .tex / .typ file and the folder structure",
  "Bibliographies (.bib), entries added to your citation library",
  "Figures, data files and every other asset",
  "Custom class (.cls) and style (.sty / .bst) files",
];

export default async function ImportPage() {
  const user = await requirePageUser("/import");
  return (
    <>
      <AppHeader user={user} />
      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold tracking-wide text-primary uppercase">1-Click Import</p>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Bring your paper over from OpenAI Prism</h1>
            <p className="max-w-2xl text-muted-foreground">
              Upload the project’s source zip. We find the main file, the engine and the bibliography, and open the paper in the editor with a
              report of anything we couldn’t use. Overleaf and arXiv archives work too.
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <ImportZipForm />
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Importing never changes your files. To retarget the paper, choose a venue and run Auto-Format in the editor: every change is shown as
            a diff you accept or reject.
          </p>
        </div>

        <aside className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold">Where to get the zip</h2>
            <ol className="flex flex-col gap-3">
              {SOURCES.map((s) => (
                <li key={s.name} className="rounded-xl border border-border bg-card p-3.5">
                  <p className="text-sm font-medium">{s.name}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.how}</p>
                </li>
              ))}
            </ol>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold">What comes across</h2>
            <ul className="flex flex-col gap-2">
              {KEPT.map((k) => (
                <li key={k} className="flex gap-2 text-sm">
                  <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  <span>{k}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Build artefacts (.aux, .log, .synctex…), system folders such as __MACOSX and .git, and single files over 40 MB are skipped and listed in the import report.
            </p>
          </section>
        </aside>
      </main>
    </>
  );
}
