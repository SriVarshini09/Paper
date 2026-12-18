import { z } from "zod";
import { HttpError, json, parseJson, requireProject, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { proposeAutoFormat } from "@/lib/services/autoformat";
import { getVenue } from "@/lib/venues";

export const runtime = "nodejs";
type P = { id: string };

const Schema = z.object({ venueId: z.string().optional(), blindMode: z.boolean().optional() });

/** Switch venue (optional) and propose a 1-click re-format of the manuscript as a reviewable diff. */
export const POST = route<P>(async (req, { params }) => {
  const { id } = await params;
  const { project, user } = await requireProject(id, "EDITOR");
  const body = await parseJson(req, Schema);
  let target = project;
  if (body.venueId && body.venueId !== project.venueId) {
    if (body.venueId !== "custom") {
      const venue = getVenue(body.venueId);
      if (!venue) throw new HttpError(400, "Unknown venue", "unknown_venue");
      target = await prisma.project.update({
        where: { id },
        data: { venueId: venue.id, blindMode: body.blindMode ?? venue.blindReview === "double" },
      });
    } else if (!project.customRulebook) {
      throw new HttpError(400, "Create a custom rulebook first", "no_custom_rulebook");
    } else {
      target = await prisma.project.update({ where: { id }, data: { venueId: "custom" } });
    }
  } else if (body.blindMode !== undefined && body.blindMode !== project.blindMode) {
    target = await prisma.project.update({ where: { id }, data: { blindMode: body.blindMode } });
  }
  const result = await proposeAutoFormat(target, user.id);
  return json(result, 201);
});
