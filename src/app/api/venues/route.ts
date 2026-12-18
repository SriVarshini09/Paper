import { json, route } from "@/lib/api";
import { VENUES } from "@/lib/venues";

export const GET = route(async () =>
  json({
    venues: VENUES.map((v) => ({
      id: v.id,
      name: v.name,
      shortName: v.shortName,
      family: v.family,
      description: v.description,
      notes: v.notes,
      page: v.page,
      font: v.font,
      limits: v.limits,
      citationStyle: v.citationStyle,
      blindReview: v.blindReview,
      aiDisclosure: v.aiDisclosure,
      guidelinesUrl: v.guidelinesUrl,
      requiredSections: v.requiredSections,
    })),
  }),
);
