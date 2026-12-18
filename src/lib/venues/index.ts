/**
 * Venue registry. Rulebooks are static JSON validated at module load, so a malformed
 * rulebook fails fast (build/test time) instead of at compliance-check time.
 * Safe to import from both server and client components (no Node built-ins).
 */
import { RulebookSchema, type Rulebook } from "./types";

import ieee from "./rulebooks/ieee.json";
import acmSigconf from "./rulebooks/acm-sigconf.json";
import neurips from "./rulebooks/neurips.json";
import springerLncs from "./rulebooks/springer-lncs.json";
import elsevier from "./rulebooks/elsevier.json";
import nature from "./rulebooks/nature.json";
import apa7 from "./rulebooks/apa7.json";
import mla9 from "./rulebooks/mla9.json";
import arxiv from "./rulebooks/arxiv.json";
import thesis from "./rulebooks/thesis.json";

export * from "./types";

function load(raw: unknown, file: string): Rulebook {
  const parsed = RulebookSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid venue rulebook ${file}: ${parsed.error.message}`);
  }
  return parsed.data;
}

/** The 10 built-in venues, in the order shown in the product. */
export const VENUES: readonly Rulebook[] = Object.freeze([
  load(ieee, "ieee.json"),
  load(acmSigconf, "acm-sigconf.json"),
  load(neurips, "neurips.json"),
  load(springerLncs, "springer-lncs.json"),
  load(elsevier, "elsevier.json"),
  load(nature, "nature.json"),
  load(apa7, "apa7.json"),
  load(mla9, "mla9.json"),
  load(arxiv, "arxiv.json"),
  load(thesis, "thesis.json"),
]);

export const VENUE_IDS: readonly string[] = Object.freeze(VENUES.map((v) => v.id));

export const DEFAULT_VENUE_ID = "arxiv";

const BY_ID = new Map(VENUES.map((v) => [v.id, v]));

export function getVenue(id: string): Rulebook | undefined {
  return BY_ID.get(id);
}

export function requireVenue(id: string): Rulebook {
  const venue = BY_ID.get(id);
  if (!venue) throw new Error(`Unknown venue "${id}"`);
  return venue;
}

/**
 * Resolve the rulebook for a project. `venueId === "custom"` validates the project's stored
 * custom rulebook (throws on invalid data); unknown ids fall back to the arXiv rulebook.
 */
export function resolveRulebook(venueId: string, custom?: unknown): Rulebook {
  if (venueId === "custom") {
    if (custom == null) throw new Error('Venue "custom" requires a custom rulebook');
    return RulebookSchema.parse(custom);
  }
  return BY_ID.get(venueId) ?? requireVenue(DEFAULT_VENUE_ID);
}
