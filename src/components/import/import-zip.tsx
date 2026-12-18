"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { CloudUploadIcon, FileArchiveIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { AUTO_VENUE, VenueSelect } from "@/components/dashboard/venue-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/client/api";
import { cn } from "@/lib/utils";

export const MAX_ZIP_BYTES = 150 * 1024 * 1024;

export interface ImportReport {
  engine: "latex" | "typst";
  mainFile: string;
  latexEngine: string;
  detectedSource: "openai-prism" | "overleaf" | "arxiv" | "unknown";
  title?: string;
  bibFiles: string[];
  mainCandidates: string[];
  skipped: { path: string; reason: string }[];
  warnings: string[];
}

interface ImportResponse {
  project: { id: string; title: string };
  report: ImportReport;
}

const SOURCE_LABEL: Record<ImportReport["detectedSource"], string> = {
  "openai-prism": "OpenAI Prism",
  overleaf: "Overleaf",
  arxiv: "arXiv",
  unknown: "source archive",
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** multipart upload with progress (fetch has no upload progress events). */
function uploadWithProgress(form: FormData, onProgress: (fraction: number) => void): Promise<ImportResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/projects/import");
    xhr.responseType = "text";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, "Network error, check your connection and try again."));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as ImportResponse);
      else {
        const b = (body ?? {}) as { error?: string; code?: string; details?: unknown };
        reject(new ApiError(xhr.status, b.error ?? `Import failed (${xhr.status})`, b.code, b.details));
      }
    };
    xhr.send(form);
  });
}

function describeError(err: unknown): { title: string; description?: string; upgrade?: boolean } {
  if (err instanceof ApiError) {
    if (err.status === 401) return { title: "Your session expired", description: "Sign in again and retry the import." };
    if (err.code === "project_limit" || err.status === 402) return { title: "Project limit reached", description: err.message, upgrade: true };
    if (err.status === 413 || err.code === "too_large") return { title: "That zip is too large", description: "Imports are limited to 150 MB. Remove large datasets or videos and try again." };
    if (err.status === 429) return { title: "Too many imports", description: "Please wait a minute before importing again." };
    if (err.code === "import_failed") return { title: "We couldn’t import that archive", description: err.message };
    return { title: "Import failed", description: err.message };
  }
  return { title: "Import failed", description: err instanceof Error ? err.message : undefined };
}

export function ImportZipForm({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const router = useRouter();
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [venueId, setVenueId] = useState(AUTO_VENUE);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  function pick(f: File | null | undefined) {
    setError(null);
    if (!f) return;
    if (!/\.zip$/i.test(f.name) && f.type !== "application/zip" && f.type !== "application/x-zip-compressed") {
      setError("Choose a .zip file. Download your project’s source as a zip first.");
      return;
    }
    if (f.size > MAX_ZIP_BYTES) {
      setError(`That file is ${formatBytes(f.size)}. Imports are limited to 150 MB.`);
      return;
    }
    setFile(f);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) {
      setError("Choose a .zip file to import.");
      return;
    }
    const form = new FormData();
    form.append("file", file);
    if (title.trim()) form.append("title", title.trim());
    if (venueId !== AUTO_VENUE) form.append("venueId", venueId);
    setProgress(0);
    setError(null);
    try {
      const { project, report } = await uploadWithProgress(form, setProgress);
      const notes = [
        ...report.warnings,
        ...(report.skipped.length ? [`${report.skipped.length} file(s) skipped: ${report.skipped.slice(0, 3).map((s) => s.path).join(", ")}${report.skipped.length > 3 ? "…" : ""}`] : []),
      ];
      const headline = `Imported from ${SOURCE_LABEL[report.detectedSource]}: ${project.title}`;
      if (notes.length) {
        toast.warning(headline, { description: notes.slice(0, 4).join(" · "), duration: 12_000 });
      } else {
        toast.success(headline, { description: `Main file ${report.mainFile} · ${report.engine === "typst" ? "Typst" : report.latexEngine}` });
      }
      onDone?.();
      router.push(`/projects/${project.id}?imported=1`);
    } catch (err) {
      setProgress(null);
      const d = describeError(err);
      setError(d.description ? `${d.title}. ${d.description}` : d.title);
      toast.error(d.title, {
        description: d.description,
        action: d.upgrade ? { label: "Upgrade", onClick: () => router.push("/settings/billing") } : undefined,
      });
    }
  }

  const busy = progress !== null;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div
        role="button"
        tabIndex={0}
        aria-describedby={`${uid}-hint`}
        onClick={() => !busy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !busy) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy) pick(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 text-center transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          compact ? "py-8" : "py-12",
          dragging ? "border-primary bg-primary/5" : "border-border bg-muted/30 hover:border-primary/50 hover:bg-muted/50",
          busy && "cursor-progress opacity-80",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {file ? (
          <>
            <FileArchiveIcon className="size-8 text-primary" aria-hidden />
            <div className="flex items-center gap-2">
              <span className="max-w-[16rem] truncate text-sm font-medium">{file.name}</span>
              <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>
              {!busy ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Remove file"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFile(null);
                  }}
                >
                  <XIcon />
                </Button>
              ) : null}
            </div>
            <span className="text-xs text-muted-foreground">Click or drop to replace</span>
          </>
        ) : (
          <>
            <CloudUploadIcon className="size-8 text-muted-foreground" aria-hidden />
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">Drop your project .zip here, or click to browse</span>
              <span id={`${uid}-hint`} className="text-xs text-muted-foreground">
                OpenAI Prism, Overleaf or arXiv source, up to 150 MB
              </span>
            </div>
          </>
        )}
      </div>

      <div className={cn("grid gap-4", !compact && "sm:grid-cols-2")}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-title`}>Title (optional)</Label>
          <Input id={`${uid}-title`} placeholder="Taken from \title{…} if empty" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-venue`}>Target venue (optional)</Label>
          <VenueSelect id={`${uid}-venue`} value={venueId} onChange={setVenueId} allowAuto />
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {busy ? (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(4, Math.round((progress ?? 0) * 100))}%` }} />
          </div>
          <span className="text-xs text-muted-foreground">
            {progress !== null && progress < 1 ? `Uploading… ${Math.round(progress * 100)}%` : "Unpacking and analysing your project…"}
          </span>
        </div>
      ) : null}

      <Button type="submit" size="lg" className="w-full sm:w-auto sm:self-end" disabled={!file || busy}>
        {busy ? <LoaderCircleIcon className="animate-spin" /> : null}
        {busy ? "Importing…" : "Import project"}
      </Button>
    </form>
  );
}
