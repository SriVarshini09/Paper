"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { VENUES } from "@/lib/venues";
import { cn } from "@/lib/utils";

const CONFERENCES = ["ieee", "acm-sigconf", "neurips", "springer-lncs"];
const JOURNALS = ["elsevier", "nature"];
const STYLES = ["apa7", "mla9", "arxiv", "thesis"];

function group(ids: string[]) {
  return ids.map((id) => VENUES.find((v) => v.id === id)).filter((v): v is (typeof VENUES)[number] => Boolean(v));
}

const GROUPS = [
  { label: "Conferences", venues: group(CONFERENCES) },
  { label: "Journals", venues: group(JOURNALS) },
  { label: "Style guides & preprints", venues: group(STYLES) },
];
// Any venue added later that is not in a group above still shows up.
const OTHER = VENUES.filter((v) => ![...CONFERENCES, ...JOURNALS, ...STYLES].includes(v.id));
if (OTHER.length) GROUPS.push({ label: "Other", venues: OTHER });

export const AUTO_VENUE = "auto";

/** Venue picker shared by the New paper and Import flows. `allowAuto` adds "decide later" (the importer then uses arXiv rules). */
export function VenueSelect({
  id,
  value,
  onChange,
  allowAuto = false,
  className,
}: {
  id?: string;
  value: string;
  onChange: (venueId: string) => void;
  allowAuto?: boolean;
  className?: string;
}) {
  const items = [
    ...(allowAuto ? [{ value: AUTO_VENUE, label: "Decide later (checks use arXiv rules)" }] : []),
    ...VENUES.map((v) => ({ value: v.id, label: `${v.shortName} — ${v.name}` })),
  ];
  return (
    <Select items={items} value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger id={id} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allowAuto ? (
          <>
            <SelectGroup>
              <SelectItem value={AUTO_VENUE}>Decide later (checks use arXiv rules)</SelectItem>
            </SelectGroup>
            <SelectSeparator />
          </>
        ) : null}
        {GROUPS.map((g) => (
          <SelectGroup key={g.label}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.venues.map((v) => (
              <SelectItem key={v.id} value={v.id}>
                <span className="font-medium">{v.shortName}</span>
                <span className="truncate text-muted-foreground">{v.name}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
