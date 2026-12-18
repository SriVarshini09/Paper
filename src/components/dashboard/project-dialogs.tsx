"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { FileUpIcon, LoaderCircleIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { ImportZipForm } from "@/components/import/import-zip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { getVenue } from "@/lib/venues";
import { cn } from "@/lib/utils";
import { VenueSelect } from "./venue-select";

type Engine = "latex" | "typst";

const ENGINES: { id: Engine; label: string; hint: string }[] = [
  { id: "latex", label: "LaTeX", hint: "Official venue class files" },
  { id: "typst", label: "Typst", hint: "Fast, modern markup" },
];

export function NewProjectDialog({ triggerClassName, label = "New paper" }: { triggerClassName?: string; label?: string }) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [venueId, setVenueId] = useState("arxiv");
  const [engine, setEngine] = useState<Engine>("latex");
  const [blind, setBlind] = useState(false);
  const [pending, setPending] = useState(false);
  const venue = getVenue(venueId);

  function changeVenue(id: string) {
    setVenueId(id);
    setBlind(getVenue(id)?.blindReview === "double");
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    try {
      const { project } = await api<{ project: { id: string } }>("/api/projects", {
        method: "POST",
        body: { title: title.trim() || "Untitled paper", venueId, engine, blind },
      });
      setOpen(false);
      router.push(`/projects/${project.id}`);
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError && err.code === "project_limit") {
        toast.error("Project limit reached", {
          description: err.message,
          action: { label: "Upgrade", onClick: () => router.push("/settings/billing") },
        });
      } else {
        toast.error("Could not create the paper", { description: errorMessage(err) });
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPending(false);
      }}
    >
      <DialogTrigger
        render={
          <Button className={triggerClassName}>
            <PlusIcon data-icon="inline-start" />
            {label}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Start a new paper</DialogTitle>
            <DialogDescription>We’ll set up the venue’s official template with sections, a bibliography and Blind Mode if the venue needs it.</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-title`}>Title</Label>
            <Input
              id={`${uid}-title`}
              autoFocus
              placeholder="Untitled paper"
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-9"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-venue`}>Venue</Label>
            <VenueSelect id={`${uid}-venue`} value={venueId} onChange={changeVenue} className="h-9" />
            {venue ? (
              <p className="text-xs text-muted-foreground">
                {venue.page.size === "a4" ? "A4" : "US Letter"} · {venue.page.columns}-column · {venue.font.sizePt}pt
                {venue.limits.mainPagesMax ? ` · ${venue.limits.mainPagesMax} pages + references` : ""}
                {venue.limits.totalPagesMax ? ` · ${venue.limits.totalPagesMax} pages total` : ""}
                {venue.limits.mainWordsMax ? ` · ${venue.limits.mainWordsMax.toLocaleString()} words` : ""}
              </p>
            ) : null}
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Engine</legend>
            <div role="radiogroup" aria-label="Engine" className="grid grid-cols-2 gap-2">
              {ENGINES.map((en) => (
                <button
                  key={en.id}
                  type="button"
                  role="radio"
                  aria-checked={engine === en.id}
                  onClick={() => setEngine(en.id)}
                  className={cn(
                    "flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    engine === en.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
                  )}
                >
                  <span className="text-sm font-medium">{en.label}</span>
                  <span className="text-xs text-muted-foreground">{en.hint}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={`${uid}-blind`}>Blind Mode</Label>
              <span className="text-xs text-muted-foreground">
                {venue?.blindReview === "double"
                  ? `${venue.shortName} is double-blind, so author names are hidden in the submission PDF.`
                  : "Hide author names, acknowledgments and identifying links in the PDF."}
              </span>
            </div>
            <Switch id={`${uid}-blind`} checked={blind} onCheckedChange={setBlind} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <LoaderCircleIcon className="animate-spin" /> : null}
              Create paper
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ImportDialog({ triggerClassName, label = "Import ZIP" }: { triggerClassName?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" className={triggerClassName}>
            <FileUpIcon data-icon="inline-start" />
            {label}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-lg">Import a project</DialogTitle>
          <DialogDescription>
            Upload the source .zip from OpenAI Prism, Overleaf or arXiv. Your files come across unchanged, and you can Auto-Format to a venue
            afterwards.
          </DialogDescription>
        </DialogHeader>
        <ImportZipForm compact onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
