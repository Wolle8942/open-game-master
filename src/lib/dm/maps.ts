import { editStoryImage, generateStoryImage, imageEditsReady } from "@/lib/image-generate";
import { getLocation, getLocationPeople, setLocationMap, setLocationMapFailed, setLocationMapPending } from "@/lib/db/locations";
import { presetFor } from "@/lib/worlds/preset";
// The realm the party is in may carry its own world pack and look (issue 1352).
import { settingHere } from "@/lib/realms/realm-here";
import { publishPersisted } from "@/lib/events";
import { pictureFailureReason, publishMediaStatus } from "@/lib/dm/images";
import { mapPeopleOn } from "@/lib/dm/map-people";
import { mapChangePrompt, plannedWith, withChanges, type MapOrder, type MapPlan } from "@/lib/dm/map-read-logic";
import { isGeneratedImagePath } from "@/lib/uploads";
import { enqueueMediaJob } from "@/lib/media-queue";
import { toEnglishForImage } from "@/lib/image-english";
import { getCampaignById, type Campaign } from "@/lib/db/campaigns";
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
function mapEditsReady(settings: Campaign["settings"]): boolean {
  return settings.imageBackend !== "comfyui" && imageEditsReady(settings);
}

// Renders a top-down map of a location on the serial media
// queue (never blocks narration; one GPU job at a time machine-wide).
//
// `reading` is what the told scene asks of it (map-read.ts): a new picture of
// the space it describes, or one change to the picture there is, which is
// edited so that everything else stays where the table saw it. Without one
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
      let image;
      if (source && plan && !plan.layout) {
        // Somebody hung their own map while this waited: it stays.
        if (!isGeneratedImagePath(source.url)) {
          publishPersisted(campaign.id, "location_map_ready", { locationId, image: source });
          return;
        }
        const edited = await editStoryImage(current.settings, {
          source,
          prompt: mapChangePrompt(plan.changes),
          mode: current.settings.imageMode,
          aspect: "landscape",
          negative: MAP_NEGATIVE,
        });
        // The next read compares the story with what the map shows, which the
        // edit's own words do not say.
        image = { ...edited, prompt: withChanges(source.prompt, plan.changes) };
      } else {
        const look = artDirection(current.settings, presetFor(settingHere(current)));
        const typed = typedStyle(current.settings, "map");
        const people = mapPeopleOn(current) ? (plan?.people ?? getLocationPeople(location.id)) : "";
        // The reader answers in English already; the record is in the
        // table's language.
        const place = plan?.layout
          ? { ...(await toEnglishForImage(campaign, { name: location.name, style: typed })), layout: plan.layout, people }
          : await toEnglishForImage(campaign, { name: location.name, layout: location.layoutDescription, style: typed, people });
        const layout = [place.layout, ...(plan?.changes ?? [])].filter(Boolean).join(" ");
        image = await generateStoryImage(current.settings, {
          prompt: locationMapPrompt(typed ? place.style : look.map, { ...place, layout }),
          mode: current.settings.imageMode,
          aspect: "landscape",
          negative: MAP_NEGATIVE,
        });
      }
      if (!setLocationMap(location.id, image)) {
        return;
      }
      publishPersisted(campaign.id, "location_map_ready", {
        locationId: location.id,
        image,
      });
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
