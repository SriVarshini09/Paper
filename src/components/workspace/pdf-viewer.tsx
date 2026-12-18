"use client";

import { FileWarningIcon, Loader2Icon, MessageSquarePlusIcon, MinusIcon, PlusIcon, ScanIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type PdfJs = typeof import("pdfjs-dist");
type PdfDoc = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    return m;
  });
  return pdfjsPromise;
}

export interface PdfPin {
  id: string;
  page: number;
  x: number;
  y: number;
  resolved?: boolean;
}

interface Props {
  url: string | null;
  /** Changes whenever a new PDF is compiled. */
  version: number;
  pins?: PdfPin[];
  onPinClick?: (id: string) => void;
  /** When set, a click on a page reports a PDF anchor for a new comment. */
  onAnchor?: (anchor: { page: number; x: number; y: number }) => void;
  emptyMessage?: string;
}

export function PdfViewer({ url, version, pins = [], onPinClick, onAnchor, emptyMessage }: Props) {
  const container = useRef<HTMLDivElement>(null);
  // The loaded document is tagged with the url+version it came from; loading/error state is derived from that.
  const [loaded, setLoaded] = useState<{ key: string; doc: PdfDoc | null; error: string | null } | null>(null);
  const [scale, setScale] = useState<number | "fit">("fit");
  const [width, setWidth] = useState(600);
  const [commentMode, setCommentMode] = useState(false);
  const [page, setPage] = useState(1);
  const key = url ? `${url}|${version}` : null;
  const current = loaded && loaded.key === key ? loaded : null;
  // Keep showing the previous PDF while the next version loads, so recompiles don't flash.
  const doc = url ? (current?.doc ?? loaded?.doc ?? null) : null;
  const error = current?.error ?? null;
  const loading = !!key && !current;

  // pdf.js v6 frees a document through its loading task.
  const taskRef = useRef<ReturnType<PdfJs["getDocument"]> | null>(null);

  useEffect(() => {
    if (!url || !key) return;
    let cancelled = false;
    let resolved = false;
    let task: ReturnType<PdfJs["getDocument"]> | null = null;
    loadPdfJs()
      .then(async (pdfjs) => {
        const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}v=${version}`, { cache: "no-store" });
        if (res.status === 404) throw new Error("not_compiled");
        if (!res.ok) throw new Error(`Could not load the PDF (${res.status})`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;
        const t = pdfjs.getDocument({ data });
        task = t;
        const d = await t.promise;
        resolved = true;
        if (cancelled) {
          void t.destroy();
          return;
        }
        const prev = taskRef.current;
        taskRef.current = t;
        setLoaded({ key, doc: d, error: null });
        // Free the previous document once the new one has replaced it on screen.
        if (prev && prev !== t) setTimeout(() => void prev.destroy(), 2000);
      })
      .catch((err: Error) => {
        if (!cancelled) setLoaded({ key, doc: null, error: err.message === "not_compiled" ? null : err.message });
      });
    return () => {
      cancelled = true;
      if (task && !resolved) void task.destroy();
    };
  }, [url, version, key]);

  useEffect(() => () => void taskRef.current?.destroy(), []);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const onScroll = useCallback(() => {
    const el = container.current;
    if (!el) return;
    const pages = el.querySelectorAll<HTMLElement>("[data-page]");
    const mid = el.scrollTop + el.clientHeight / 3;
    let current = 1;
    pages.forEach((p) => {
      if (p.offsetTop <= mid) current = Number(p.dataset.page);
    });
    setPage(current);
  }, []);

  const zoomOut = () => setScale((s) => Math.max(0.5, (s === "fit" ? 1 : s) - 0.15));
  const zoomIn = () => setScale((s) => Math.min(3, (s === "fit" ? 1 : s) + 0.15));

  return (
    <div className="flex h-full min-h-0 flex-col bg-muted/40">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-background/80 px-2 text-xs">
        <span className="tabular-nums text-muted-foreground" data-testid="pdf-pages">
          {doc ? `Page ${page} / ${doc.numPages}` : "PDF"}
        </span>
        {loading && <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />}
        <div className="ml-auto flex items-center gap-0.5">
          {onAnchor && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant={commentMode ? "secondary" : "ghost"} size="icon-xs" aria-pressed={commentMode} onClick={() => setCommentMode((m) => !m)} aria-label="Comment on the PDF" />
                }
              >
                <MessageSquarePlusIcon />
              </TooltipTrigger>
              <TooltipContent>{commentMode ? "Click a spot on a page to comment" : "Comment on a PDF region"}</TooltipContent>
            </Tooltip>
          )}
          <Button variant="ghost" size="icon-xs" onClick={zoomOut} aria-label="Zoom out">
            <MinusIcon />
          </Button>
          <span className="w-10 text-center tabular-nums text-muted-foreground">{scale === "fit" ? "Fit" : `${Math.round(scale * 100)}%`}</span>
          <Button variant="ghost" size="icon-xs" onClick={zoomIn} aria-label="Zoom in">
            <PlusIcon />
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={() => setScale("fit")} aria-label="Fit width">
            <ScanIcon />
          </Button>
        </div>
      </div>
      <div ref={container} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto scrollbar-thin">
        {!doc && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            {error ? <FileWarningIcon className="size-6 text-destructive" /> : null}
            <p>{error ?? emptyMessage ?? "Compile to see the PDF."}</p>
          </div>
        )}
        {doc && (
          <div className="flex flex-col items-center gap-3 py-3">
            {Array.from({ length: doc.numPages }, (_, i) => (
              <PdfPage
                key={`${version}-${i}`}
                doc={doc}
                pageNumber={i + 1}
                scale={scale}
                containerWidth={width}
                pins={pins.filter((p) => p.page === i + 1)}
                onPinClick={onPinClick}
                commentMode={commentMode}
                onAnchor={(a) => {
                  setCommentMode(false);
                  onAnchor?.(a);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PdfPage({
  doc,
  pageNumber,
  scale,
  containerWidth,
  pins,
  onPinClick,
  commentMode,
  onAnchor,
}: {
  doc: PdfDoc;
  pageNumber: number;
  scale: number | "fit";
  containerWidth: number;
  pins: PdfPin[];
  onPinClick?: (id: string) => void;
  commentMode: boolean;
  onAnchor: (a: { page: number; x: number; y: number }) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 2);

  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel(): void; promise: Promise<unknown> } | null = null;
    (async () => {
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const s = scale === "fit" ? Math.max(0.3, (containerWidth - 32) / base.width) : scale;
      const viewport = page.getViewport({ scale: s });
      if (cancelled) return;
      setSize({ w: viewport.width, h: viewport.height });
      if (!visible || !canvas.current) return;
      const ratio = window.devicePixelRatio || 1;
      const c = canvas.current;
      c.width = Math.floor(viewport.width * ratio);
      c.height = Math.floor(viewport.height * ratio);
      c.style.width = `${viewport.width}px`;
      c.style.height = `${viewport.height}px`;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      renderTask = page.render({ canvas: c, canvasContext: ctx, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      await renderTask.promise.catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [doc, pageNumber, scale, containerWidth, visible]);

  return (
    <div
      ref={wrapper}
      data-page={pageNumber}
      className={cn("relative bg-white shadow-sm ring-1 ring-black/5", commentMode && "cursor-crosshair")}
      style={{ width: size?.w ?? Math.max(200, containerWidth - 32), height: size?.h ?? (Math.max(200, containerWidth - 32) * 11) / 8.5 }}
      onClick={(e) => {
        if (!commentMode) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onAnchor({ page: pageNumber, x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
      }}
    >
      <canvas ref={canvas} aria-label={`Page ${pageNumber}`} />
      {pins.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPinClick?.(p.id);
          }}
          className={cn(
            "absolute -translate-x-1/2 -translate-y-full rounded-full rounded-bl-none px-1.5 py-0.5 text-[10px] font-semibold shadow",
            p.resolved ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
          )}
          style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
          aria-label="Open comment"
        >
          •
        </button>
      ))}
    </div>
  );
}
