"use client";

import { BotIcon, HistoryIcon, MessageSquareIcon, PenLineIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CoAuthorTab } from "./coauthor-tab";
import { CommentsTab } from "./comments-tab";
import { HistoryTab } from "./history-tab";
import { ReviewerTab } from "./reviewer-tab";

type Tab = "coauthor" | "reviewer" | "comments" | "history";

const TABS: { id: Tab; label: string; icon: typeof BotIcon }[] = [
  { id: "coauthor", label: "Co-Author", icon: PenLineIcon },
  { id: "reviewer", label: "Reviewer", icon: BotIcon },
  { id: "comments", label: "Comments", icon: MessageSquareIcon },
  { id: "history", label: "History", icon: HistoryIcon },
];

export function AssistantDrawer({
  tab,
  setTab,
  pendingAnchor,
  clearAnchor,
  onCommentsChanged,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  pendingAnchor: { page: number; x: number; y: number } | null;
  clearAnchor: () => void;
  onCommentsChanged: () => void;
}) {
  return (
    <aside className="absolute top-9 right-0 bottom-0 z-20 flex w-[340px] max-w-full flex-col border-l bg-card shadow-2xl 2xl:static 2xl:shrink-0 2xl:shadow-none" aria-label="AI Co-Author and Reviewer">
      <nav className="grid grid-cols-4 border-b" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted-foreground hover:text-foreground",
              tab === t.id && "text-primary shadow-[inset_0_-2px_0_var(--primary)]",
            )}
          >
            <t.icon className="size-4" />
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {tab === "coauthor" && <CoAuthorTab />}
        {tab === "reviewer" && <ReviewerTab />}
        {tab === "comments" && <CommentsTab pendingAnchor={pendingAnchor} clearAnchor={clearAnchor} onChanged={onCommentsChanged} />}
        {tab === "history" && <HistoryTab />}
      </div>
    </aside>
  );
}
