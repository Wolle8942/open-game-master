// The place's painted map, settled once a turn is told: painted, changed or
// left alone by what the table was actually told (map-read-logic.ts has the
// why). It runs behind the turn, so neither the narration nor its voice
// waits for it.
import { readFile } from "node:fs/promises";
import type { Campaign } from "@/lib/db/campaigns";
import { getCampaignById } from "@/lib/db/campaigns";
import type { DmTurn } from "@/lib/db/dm-turns";
import { getActiveEncounter } from "@/lib/db/encounters";
import { getCurrentLocation, getLocation, listKeptMaps, listLocations, setLocationMap, setLocationPeople, setMapWords, type CampaignLocation } from "@/lib/db/locations";
import { imagesAvailable } from "@/lib/capabilities";
import { mapPeopleOn } from "@/lib/dm/map-people";
import { OTHER_MAPS_MAX, mapLookPrompt, mapReadMessages, parseMapLook, parseMapReading, shownAfter, toldInPassage, trueToMap, withSpaceSeen, type MapReading } from "@/lib/dm/map-read-logic";
import { announceLocationMap, enqueueLocationMap, mapPainted, waitingMapPlan } from "@/lib/dm/maps";
import { SHOWN_WIDTH } from "@/lib/battlemap/place-board-logic";
import { askOfPicture, pictureFile } from "@/lib/dm/place-board";
import { readPlaceScenery } from "@/lib/dm/place-scenery";
import { utilityOnAgentProgram } from "@/lib/dm/model";
import { askReader } from "@/lib/dm/reader-call";
import { turnCalls } from "@/lib/dm/turn-context";
import { textKey } from "@/lib/language/text-logic";
import { publishPersisted } from "@/lib/events";
import { imageProducerReady } from "@/lib/image-generate";
import { imageSize } from "@/lib/image-format";
import { decodePicture, encodePng } from "@/lib/image-variants";
import type { GeneratedImage } from "@/lib/types";
import { isGeneratedImagePath, isUploadedImagePath } from "@/lib/uploads";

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
  // A map from before lights were read, or whose read failed.
  void readPlaceScenery(campaign, place.id);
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
  const front = place.mapImage ?? lent;
  const others = otherMaps(campaignId, locationId, front?.url);
  const people = mapPeopleOn(campaign);
  // A failed render is not tried again each turn, only when a turn asks.
  const reply =
    !asked && place.mapFailed
      ? null
      : await askReader(
          campaign.settings,
          mapReadMessages({
            name: place.name,
            layout: place.layoutDescription,
            shown: shownAfter(front?.prompt ?? "", plan),
            others: others.map(({ name, image }) => ({ name, shown: image.prompt })),
            narration,
            people,
          }),
          { task: "map_read" },
          (answer) => parseMapReading(answer) !== null,
        );
  const read = reply === null ? null : parseMapReading(reply);
  // A place with a map of its own leaves it only on the passage's own words.
  let reading: MapReading | null = read && "moved" in read && place.mapImage && !toldInPassage(narration, read.moved) ? { map: "keep" } : read;
  const known = reading?.map === "other" ? others[reading.which - 1] : undefined;
  if (known) {
    // A room still waiting to be painted lands first, or it would come up
    // over the one they are back in.
    await mapPainted(locationId, { queued: true });
    show(campaignId, locationId, known.image);
    return;
  }
  if (reading?.map === "draw") {
    const look = await drawnAlready(campaign, place, front, reading);
    if (look.on) {
      if (look.on.url !== place.mapImage?.url) {
        await mapPainted(locationId, { queued: true });
        show(campaignId, locationId, look.on);
      }
      return;
    }
    reading = trueToMap(reading, look);
  }
  if (lent && (reading?.map === "keep" || reading?.map === "change")) {
    show(campaignId, locationId, lent);
    if (reading.map !== "keep") {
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

function show(campaignId: string, locationId: string, image: GeneratedImage) {
  if (setLocationMap(locationId, image, { keepOld: true })) {
    publishPersisted(campaignId, "location_map_ready", { locationId, image });
  }
}

// The maps looked at for one new space, all at once, so the wait stays that of
// one question.
const LOOKS_MAX = 4;

// The indoor map that shows the space already, though its words do not say so:
// the one in front of the table, that of the bigger place this one is part of,
// or those of the same house, the last visited first. A kitchen seen from its
// yard was entered by the stairs, from a map that does not show it, and was
// painted a second time another way round (the evening of 2026-12-31). On an
// outdoor map a building is small, so it is painted by itself, by what that
// map shows of it: `where` for a room drawn open, `outside` for a building
// whose roof is on or the door that leads to a room next to it. A picture
// nobody could look at leaves the reading as it was.
async function drawnAlready(campaign: Campaign, place: CampaignLocation, front: GeneratedImage | null, { layout, moved }: { layout: string; moved: string }): Promise<{ on: GeneratedImage | null; where: string; outside: string }> {
  const places = listLocations(campaign.id).filter((one) => one.id !== place.id);
  const around = place.parentName ? places.find((one) => textKey(one.name) === textKey(place.parentName!))?.mapImage : null;
  const seen = new Set<string>();
  const images = [front, around, ...places.filter((one) => isNear(place, one)).map((one) => one.mapImage)]
    .filter((image): image is GeneratedImage => Boolean(image && (isGeneratedImagePath(image.url) || isUploadedImagePath(image.url)) && !seen.has(image.url) && seen.add(image.url)))
    .slice(0, LOOKS_MAX);
  const looks = await Promise.all(
    images.map(async (image) => {
      try {
        const bytes = await readFile(pictureFile(image.url));
        const full = imageSize(bytes);
        const shown = await decodePicture(bytes, { width: SHOWN_WIDTH, height: Math.round((full.height * SHOWN_WIDTH) / full.width) });
        return { image, look: await askOfPicture(campaign, mapLookPrompt({ name: place.name, layout, moved }), await encodePng(shown), parseMapLook) };
      } catch (error) {
        console.error("[map-read] a map was not looked at", error);
        return { image, look: null };
      }
    }),
  );
  const found = looks.find(({ look }) => look?.drawn);
  if (found?.look?.outdoors) {
    console.log("[map-read] the space is drawn small on an outdoor map; its own map follows that");
    return { on: null, where: found.look.where, outside: "" };
  }
  if (found?.look) {
    console.log("[map-read] the space is drawn on a map there is; it gets no map of its own");
    const seenOn = { ...found.image, prompt: withSpaceSeen(found.image.prompt, found.look.where) };
    setMapWords(campaign.id, found.image.url, seenOn.prompt);
    return { on: seenOn, where: "", outside: "" };
  }
  const outside = [...new Set(looks.flatMap(({ look }) => (look?.outside ? [look.outside] : [])))];
  if (outside.length) {
    console.log("[map-read] a map there is shows the way in or the outside of the space; its own map follows that");
  }
  return { on: null, where: "", outside: outside.join(" ") };
}

// The maps already painted that are not the one in front: this place's own
// earlier ones, then those of the same house or grounds, then the rest, the
// last visited first. The yard around a well was past the end of the list
// after an evening indoors, and the well was painted as a new place.
function otherMaps(campaignId: string, locationId: string, frontUrl: string | undefined): Array<{ name: string; image: GeneratedImage }> {
  const places = listLocations(campaignId);
  const here = places.find((place) => place.id === locationId);
  const seen = new Set([frontUrl]);
  const near = places.filter((place) => here && isNear(here, place));
  return [
    ...(here ? listKeptMaps(here.id).map((image) => ({ name: here.name, image })) : []),
    ...[...near, ...places.filter((place) => !near.includes(place))].flatMap((place) => (place.id !== locationId && place.mapImage ? [{ name: place.name, image: place.mapImage }] : [])),
  ]
    .filter(({ image }) => isGeneratedImagePath(image.url) && !seen.has(image.url) && Boolean(seen.add(image.url)))
    .slice(0, OTHER_MAPS_MAX);
}

// Under the same bigger place, or one of the two is the other's.
function isNear(here: CampaignLocation, place: CampaignLocation): boolean {
  const names = [here.name, here.parentName].filter(Boolean).map((name) => textKey(name!));
  return [place.name, place.parentName].some((name) => Boolean(name) && names.includes(textKey(name!)));
}
