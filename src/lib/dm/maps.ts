import { editStoryImage, generateStoryImage, imageEditsReady } from "@/lib/image-generate";
import { getLocation, getLocationPeople, replaceMapPicture, setLocationMap, setMapBoard, setLocationMapFailed, setLocationMapPending } from "@/lib/db/locations";
import { presetFor } from "@/lib/worlds/preset";
// The realm the party is in may carry its own world pack and look (issue 1352).
import { settingHere } from "@/lib/realms/realm-here";
import { publishPersisted } from "@/lib/events";
import { pictureFailureReason, publishMediaStatus } from "@/lib/dm/images";
import { mapPeopleOn } from "@/lib/dm/map-people";
import { paintFromPlan } from "@/lib/dm/place-plan";
import { readPlaceScenery } from "@/lib/dm/place-scenery";
import { mapChangePrompt, plannedWith, withChanges, type MapOrder, type MapPlan } from "@/lib/dm/map-read-logic";
import { patchedPicture } from "@/lib/picture-patch";
import { isGeneratedImagePath } from "@/lib/uploads";
import { enqueueMediaJob } from "@/lib/media-queue";
import { toEnglishForImage } from "@/lib/image-english";
import { getCampaignById, type Campaign } from "@/lib/db/campaigns";
import type { GeneratedImage } from "@/lib/types";
import { MAP_NEGATIVE, artDirection, locationMapPrompt, typedStyle } from "@/lib/art-direction";

// The place as stored, to every client: its map failure is part of the row.
function publishLocation(campaignId: string, locationId: string) {
  const location = getLocation(locationId);
  if (location) {
    publishPersisted(campaignId, "location_updated", { location });
  }
}

declare global {
  var __odmMapPlans: Map<string, MapPlan> | undefined;
  var __odmMapPaints: Map<string, { running: boolean; done: Promise<void> }> | undefined;
}

function plans(): Map<string, MapPlan> {
  return (globalThis.__odmMapPlans ??= new Map());
}

// What a place's next render was asked for and has not painted yet.
export function waitingMapPlan(locationId: string): MapPlan | undefined {
  return plans().get(locationId);
}

// Settles once a place's picture is no longer about to change: at once when
// nothing is being painted. A plan leaves the list as its render starts and
// the picture is stored as it ends, so a map read in between saw neither and
// had the same room painted a second time. `queued` waits for a render that
// has not started too, for who cannot read its plan.
export async function mapPainted(locationId: string, { queued = false } = {}): Promise<void> {
  const paint = globalThis.__odmMapPaints?.get(locationId);
  if (paint && (paint.running || queued)) {
    await paint.done;
  }
}

// Says a place's map is on its way, before what it shows is settled.
export function announceLocationMap(campaignId: string, locationId: string) {
  if (setLocationMapPending(locationId)) {
    publishLocation(campaignId, locationId);
  }
  publishMediaStatus(campaignId, "map", locationId, "queued");
}

// Whether a painted map can be changed in place. ComfyUI repaints one fixed
// region of a picture, which is not where the door is.
export function mapEditsReady(settings: Campaign["settings"]): boolean {
  return settings.imageBackend !== "comfyui" && imageEditsReady(settings);
}

// How much of the picture one change, or one room more, may take up. Past it
// the model painted another map.
const CHANGE_SHARE = 0.35;
const ADDED_SHARE = 0.5;

// Renders a top-down map of a location on the serial media
// queue (never blocks narration; one GPU job at a time machine-wide).
//
// `reading` is what the told scene asks of it (map-read.ts): a new picture of
// the space it describes, or one change to the picture there is, of which
// only the changed spot is taken (picture-patch-logic.ts). Without one
// the map is painted from the layout on record (a person's redraw).
//
// A failure is recorded on the place as well as announced: the
// "Charting the area..." placeholder under the narration reads the place,
// so after a reload it would otherwise wait for a map that is not coming.
// So is the render being on its way, which is all that placeholder charts
// for; a restart that drops the queue turns it into the failure
// (src/lib/dm/restart-recovery.ts). Queuing a new render clears a failure.
export function enqueueLocationMap(campaign: Campaign, locationId: string, reading?: MapOrder) {
  if (reading?.map === "change" && getLocation(locationId)?.mapImage && !mapEditsReady(campaign.settings) && !waitingMapPlan(locationId)?.layout) {
    // Painted anew, the whole room would change for the sake of one door.
    return Promise.resolve();
  }
  if (reading) {
    plans().set(locationId, plannedWith(waitingMapPlan(locationId), reading));
  } else {
    plans().delete(locationId);
  }
  announceLocationMap(campaign.id, locationId);
  const paints = (globalThis.__odmMapPaints ??= new Map());
  const paint = { running: false, done: Promise.resolve() };
  paint.done = enqueueMediaJob(`map ${locationId}`, async () => {
    paint.running = true;
    const plan = waitingMapPlan(locationId);
    plans().delete(locationId);
    try {
      const location = getLocation(locationId);
      if (!location) {
        return;
      }
      publishMediaStatus(campaign.id, "map", locationId, "generating");
      // The campaign as it is now: a style picked since the map was queued
      // is the one a redraw asked for.
      const current = getCampaignById(campaign.id) ?? campaign;
      const source = location.mapImage;
      let layout = plan?.layout;
      let people = plan?.people;
      let changes = plan?.changes ?? [];
      if (source && plan && !layout) {
        // Somebody hung their own map while this waited: it stays.
        const image = isGeneratedImagePath(source.url)
          ? await changedMap(current, source, plan).catch((error: unknown) => {
              if (!plan.instead) {
                throw error;
              }
              return null;
            })
          : null;
        if (image) {
          for (const place of replaceMapPicture(campaign.id, source.url, image)) {
            publishPersisted(campaign.id, "location_map_ready", { locationId: place, image });
          }
          void readPlaceScenery(current, locationId);
          return;
        }
        if (!plan.instead || !isGeneratedImagePath(source.url)) {
          // The map stays as it was, and every screen stops waiting for one.
          publishPersisted(campaign.id, "location_map_ready", { locationId, image: source });
          return;
        }
        // The room more found no place on the sheet: it gets its own.
        layout = plan.instead.layout;
        people = plan.instead.people;
        changes = [];
      }
      const look = artDirection(current.settings, presetFor(settingHere(current)));
      const typed = typedStyle(current.settings, "map");
      const inSight = mapPeopleOn(current) ? (people ?? getLocationPeople(location.id)) : "";
      // The reader answers in English already; the record is in the
      // table's language.
      const place = layout
        ? { ...(await toEnglishForImage(campaign, { name: location.name, style: typed })), layout, people: inSight }
        : await toEnglishForImage(campaign, { name: location.name, layout: location.layoutDescription, style: typed, people: inSight });
      const drawable = mapEditsReady(current.settings);
      const margin = Boolean(plan?.inside && drawable);
      const shows = [place.layout, ...changes].filter(Boolean).join(" ");
      const words = locationMapPrompt(typed ? place.style : look.map, { ...place, layout: shows, margin });
      const planned = drawable ? await paintFromPlan(current, { name: place.name, layout: shows, margin, people: Boolean(inSight) }, words) : null;
      const image = planned?.image ?? await generateStoryImage(current.settings, {
        prompt: words,
        mode: current.settings.imageMode,
        aspect: "landscape",
        negative: MAP_NEGATIVE,
      });
      // A new room's picture puts the last one by; a person's redraw is
      // there to be rid of it.
      if (!setLocationMap(location.id, image, { keepOld: Boolean(layout) })) {
        return;
      }
      if (planned?.board) {
        setMapBoard(campaign.id, image.url, planned.board);
      }
      publishPersisted(campaign.id, "location_map_ready", {
        locationId: location.id,
        image,
      });
      void readPlaceScenery(current, location.id);
    } catch (error) {
      const reason = pictureFailureReason(error);
      publishMediaStatus(campaign.id, "map", locationId, "failed", reason);
      if (setLocationMapFailed(locationId, reason)) {
        publishLocation(campaign.id, locationId);
      }
      throw error;
    } finally {
      // A newer render of the same place may be waiting behind this one.
      if (paints.get(locationId) === paint) {
        paints.delete(locationId);
      }
    }
  });
  paints.set(locationId, paint);
  return paint.done;
}

// The map with its changes in it and every other spot as it was, or null
// when the model gave back a map of its own instead.
async function changedMap(campaign: Campaign, source: GeneratedImage, plan: MapPlan): Promise<GeneratedImage | null> {
  const edited = await editStoryImage(campaign.settings, {
    source,
    prompt: mapChangePrompt(plan.changes),
    mode: campaign.settings.imageMode,
    aspect: "landscape",
    negative: MAP_NEGATIVE,
  });
  const patched = await patchedPicture(source, edited, plan.instead ? ADDED_SHARE : CHANGE_SHARE);
  // The next read compares the story with what the map shows, which the
  // edit's own words do not say.
  return patched && { ...patched, prompt: withChanges(source.prompt, plan.changes) };
}
