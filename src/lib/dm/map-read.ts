// The place's painted map, settled once a turn is told: painted, changed or
// left alone by what the table was actually told (map-read-logic.ts has the
// why). It runs behind the turn, so neither the narration nor its voice
// waits for it.
import type { Campaign } from "@/lib/db/campaigns";
import { getCampaignById } from "@/lib/db/campaigns";
import type { DmTurn } from "@/lib/db/dm-turns";
import { getActiveEncounter } from "@/lib/db/encounters";
import { getCurrentLocation, getLocation, setLocationMap, setLocationPeople } from "@/lib/db/locations";
import { imagesAvailable } from "@/lib/capabilities";
import { mapPeopleOn } from "@/lib/dm/map-people";
import { mapReadMessages, parseMapReading, shownAfter } from "@/lib/dm/map-read-logic";
import { announceLocationMap, enqueueLocationMap, mapPainted, waitingMapPlan } from "@/lib/dm/maps";
import { utilityOnAgentProgram } from "@/lib/dm/model";
import { askReader } from "@/lib/dm/reader-call";
import { turnCalls } from "@/lib/dm/turn-context";
import { publishPersisted } from "@/lib/events";
import { imageProducerReady } from "@/lib/image-generate";
import { isGeneratedImagePath } from "@/lib/uploads";

declare global {
  var __odmMapReads: Map<string, Promise<void>> | undefined;
  var __odmMapInFront: Map<string, string> | undefined;
}

// Whether the turn's own location call says there is something to map.
function mapAsked(turn: DmTurn): boolean {
  return turnCalls(turn.conversation, []).some(
    (call) =>
      (call.name === "move_party" || call.name === "update_location") &&
      Boolean(call.result) &&
      !("error" in (call.result ?? {})) &&
      String((call.args as { visionClear?: unknown }).visionClear) === "true",
  );
}

// Every turn is read where the readers run beside the narrator (an agent
// program), since a scene that moves with no location call is the one whose
// map stood still. A local model reads one prompt at a time, and a question
// more each turn would push the narrator's out of its cache: there only a
// turn that made a location call is read. A fight is played on its own board,
// so its turns are not.
export function settleTurnMap(campaign: Campaign, turn: DmTurn, narration: string): Promise<void> {
  if (!campaign.gameSettings.mapsEnabled || !imageProducerReady(campaign.settings)) {
    return Promise.resolve();
  }
  // The place this passage ends in, taken now: the party may have moved on
  // by the time an earlier passage's read is back.
  const place = getCurrentLocation(campaign.id);
  if (!place) {
    return Promise.resolve();
  }
  // Whose map the table looked at until this turn. The narrator gives a new
  // name to a corner of the same room, or names a room only after the map
  // already followed the party in; painted again, the same room would look
  // different.
  const front = (globalThis.__odmMapInFront ??= new Map());
  const before = front.get(campaign.id);
  front.set(campaign.id, place.id);
  const asked = mapAsked(turn);
  if (!asked && (!utilityOnAgentProgram(campaign.settings) || getActiveEncounter(campaign.id))) {
    return Promise.resolve();
  }
  // One read at a time per table, so each sees what the last one asked for.
  const reads = (globalThis.__odmMapReads ??= new Map());
  const next = (reads.get(campaign.id) ?? Promise.resolve())
    .then(() => readMap(campaign.id, place.id, before === place.id ? undefined : before, narration, asked))
    .catch((error: unknown) => console.error("[map-read] the place's map was left as it was", error))
    .finally(() => {
      if (reads.get(campaign.id) === next) {
        reads.delete(campaign.id);
      }
    });
  reads.set(campaign.id, next);
  return next;
}

async function readMap(campaignId: string, locationId: string, beforeId: string | undefined, narration: string, asked: boolean): Promise<void> {
  const campaign = getCampaignById(campaignId);
  let place = getLocation(locationId);
  // A map somebody uploaded is theirs, and is never painted over.
  if (!campaign || !place || (place.mapImage && !isGeneratedImagePath(place.mapImage.url)) || !(await imagesAvailable(campaign.settings))) {
    return;
  }
  // An arrival waits for its picture from here on: the narration shows it.
  const owed = asked && !place.mapImage;
  if (owed) {
    announceLocationMap(campaignId, locationId);
  }
  // The story is compared with the picture the table will have, not with the
  // one a render under way is about to replace. That render holds the painter,
  // so nothing asked for here could start before it is done.
  await mapPainted(locationId);
  place = getLocation(locationId);
  if (place && !place.mapImage && !waitingMapPlan(locationId) && beforeId) {
    await mapPainted(beforeId, { queued: true });
    place = getLocation(locationId);
  }
  // Somebody may have hung their own map in the meantime.
  if (!place || (place.mapImage && !isGeneratedImagePath(place.mapImage.url))) {
    return;
  }
  const plan = waitingMapPlan(locationId);
  // The map still in front of the table, for a place with none of its own.
  const lent = !place.mapImage && !plan && beforeId ? (getLocation(beforeId)?.mapImage ?? null) : null;
  const people = mapPeopleOn(campaign);
  // A failed render is not tried again each turn, only when a turn asks.
  const reply =
    !asked && place.mapFailed
      ? null
      : await askReader(
          campaign.settings,
          mapReadMessages({ name: place.name, layout: place.layoutDescription, shown: shownAfter((place.mapImage ?? lent)?.prompt ?? "", plan), narration, people }),
          { task: "map_read" },
          (answer) => parseMapReading(answer) !== null,
        );
  const reading = reply === null ? null : parseMapReading(reply);
  if (lent && (reading?.map === "keep" || reading?.map === "change")) {
    if (setLocationMap(locationId, lent)) {
      publishPersisted(campaignId, "location_map_ready", { locationId, image: lent });
    }
    if (reading.map === "change") {
      void enqueueLocationMap(campaign, locationId, reading);
    }
    return;
  }
  const drawing = Boolean(place.mapImage) || place.mapPending;
  if (reading?.map === "draw" || (reading?.map === "change" && drawing)) {
    if (reading.map === "draw" && people) {
      setLocationPeople(locationId, reading.people);
    }
    void enqueueLocationMap(campaign, locationId, reading);
  } else if (owed) {
    // Nothing usable was read: the layout on record, as before.
    void enqueueLocationMap(campaign, locationId);
  }
}
