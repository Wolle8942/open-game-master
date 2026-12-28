import { z } from "zod";
import { capsFor, isErrorResponse, requireStoryAuthority, requireTableAuthority } from "@/lib/campaign-api";
import { imagesAvailable } from "@/lib/capabilities";
import { getLocation, listKeptMaps, listLocations, setLocationMap, type CampaignLocation } from "@/lib/db/locations";
import { uploadedImageRecord } from "@/lib/dm/images";
import { listMapVersions } from "@/lib/dm/map-versions";
import { enqueueLocationMap } from "@/lib/dm/maps";
import { readPlaceBoard } from "@/lib/dm/place-board";
import { readPlaceScenery } from "@/lib/dm/place-scenery";
import { isShielded } from "@/lib/dm/viewer";
import { publishPersisted } from "@/lib/events";
import { requestT } from "@/lib/request-locale";
import { placesReachedByParty } from "@/lib/overworld/place-visibility";
import { isUploadedImagePath } from "@/lib/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A body naming an uploaded file replaces the map with that file, one naming
// a version puts back a map the place has shown before (GET lists them); an
// empty body asks for a redraw. They are one route because they end the same
// way: the same column written, the same location_map_ready published, so
// the panel and the transcript update live either way.
const bodySchema = z.object({
  imageUrl: z.string().refine(isUploadedImagePath, "That is not an uploaded image.").optional(),
  version: z.string().max(300).optional(),
});

type Params = { params: Promise<{ campaignId: string; locationId: string }> };

// The place, for whoever runs the table. Behind their spoiler shield only one
// the shield already shows: any other is "not found", as it is everywhere.
async function placeForTable(request: Request, { params }: Params) {
  const { campaignId, locationId } = await params;
  const context = await requireTableAuthority(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const location: CampaignLocation | null = getLocation(locationId);
  const kept = isShielded(capsFor(context)) && !placesReachedByParty(listLocations(campaignId)).some((place) => place.id === locationId);
  if (!location || location.campaignId !== campaignId || kept) {
    return Response.json({ error: "Location not found." }, { status: 404 });
  }
  return { context, location };
}

// The maps this place has shown, newest first, to pick one from.
export async function GET(request: Request, params: Params) {
  const found = await placeForTable(request, params);
  if (found instanceof Response) {
    return found;
  }
  const { id, campaignId } = found.location;
  return Response.json({ versions: listMapVersions(campaignId, id).map(({ image, at }) => ({ url: image.url, at })) });
}

// Story authority: re-render an area's map (queued; the client gets
// location_map_ready when it lands), or set it to a picture the DM uploaded.
// A redraw and an earlier map are open behind the spoiler shield too, for a
// place the shield already shows: both show again what the party has seen and
// answer nothing about the place.
export async function POST(request: Request, params: Params) {
  const found = await placeForTable(request, params);
  if (found instanceof Response) {
    return found;
  }
  const { context, location } = found;
  const { id: locationId, campaignId } = location;
  // The redraw path has always taken an empty POST; an unreadable body still
  // means "redraw", so only a body that is present and wrong is refused.
  const raw = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message || "That is not an uploaded image." },
      { status: 400 },
    );
  }

  if (parsed.data.imageUrl) {
    const story = await requireStoryAuthority(campaignId, request);
    if (isErrorResponse(story)) {
      return story;
    }
    const image = uploadedImageRecord(parsed.data.imageUrl, "landscape");
    if (!setLocationMap(locationId, image)) {
      return Response.json({ error: "Location not found." }, { status: 404 });
    }
    publishPersisted(campaignId, "location_map_ready", { locationId, image });
    return Response.json({ ok: true, image });
  }

  const { version } = parsed.data;
  if (version !== undefined) {
    const image = listMapVersions(campaignId, locationId).find((entry) => entry.image.url === version)?.image;
    if (!image) {
      return Response.json({ error: requestT(request)("That map is no longer there.") }, { status: 404 });
    }
    // Between two rooms of one place the other stays put by for the story to
    // go back to; a drawing somebody picked another over does not.
    const keepOld = listKeptMaps(locationId).some((entry) => entry.url === version);
    setLocationMap(locationId, image, { keepOld });
    publishPersisted(campaignId, "location_map_ready", { locationId, image });
    // One from before boards and lights were read off maps.
    void readPlaceBoard(context.campaign, locationId);
    void readPlaceScenery(context.campaign, locationId);
    return Response.json({ ok: true, image });
  }

  // No image backend means the queue would only ever publish "failed"; say
  // so up front, and the panel offers the upload instead.
  if (!(await imagesAvailable(context.campaign.settings))) {
    return Response.json(
      { error: "This server has no image model to draw with. Upload a map instead." },
      { status: 409 },
    );
  }
  void enqueueLocationMap(context.campaign, locationId);
  return Response.json({ ok: true }, { status: 202 });
}

// The third choice beside upload and redraw: no map at all, which shows the
// stand-in plate for the kind of place it is. The same event carries the
// change so every open panel drops the picture together.
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ campaignId: string; locationId: string }> },
) {
  const { campaignId, locationId } = await params;
  const context = await requireStoryAuthority(campaignId);
  if (isErrorResponse(context)) {
    return context;
  }
  const location = getLocation(locationId);
  if (!location || location.campaignId !== campaignId) {
    return Response.json({ error: "Location not found." }, { status: 404 });
  }
  setLocationMap(locationId, null);
  publishPersisted(campaignId, "location_map_ready", { locationId, image: null });
  return Response.json({ ok: true });
}
