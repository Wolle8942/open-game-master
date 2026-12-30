// Reads off a place's painted map what the TV lets flicker and glitter (the
// why and the pure half are in src/lib/scene/scenery-logic.ts). Unlike the
// battle board (place-board.ts), which waits for a fight, it runs behind the turn, once per picture; a
// map nothing can be read from simply stands still.
import { readFile } from "node:fs/promises";
import { SHOWN_WIDTH, withRuler } from "@/lib/battlemap/place-board-logic";
import type { Campaign } from "@/lib/db/campaigns";
import { getLocation, setMapScenery } from "@/lib/db/locations";
import { askOfPicture, pictureFile } from "@/lib/dm/place-board";
import { publishPersisted } from "@/lib/events";
import { imageSize } from "@/lib/image-format";
import { decodePicture, encodePng } from "@/lib/image-variants";
import { SCENERY_PROMPT, parseScenery } from "@/lib/scene/scenery-logic";
import { isGeneratedImagePath, isUploadedImagePath } from "@/lib/uploads";

declare global {
  var __odmSceneryReads: Map<string, { tries: number; running: Promise<void> | null }> | undefined;
}

// As place-board.ts: a read the model was too busy for is tried again on a
// later turn, this often.
const TRIES_MAX = 3;

export function readPlaceScenery(campaign: Campaign, locationId: string): Promise<void> {
  const image = getLocation(locationId)?.mapImage;
  if (!campaign.gameSettings.mapsEnabled || !image || image.scenery !== undefined || !(isGeneratedImagePath(image.url) || isUploadedImagePath(image.url))) {
    return Promise.resolve();
  }
  const reads = (globalThis.__odmSceneryReads ??= new Map());
  const read = reads.get(image.url) ?? { tries: 0, running: null };
  if (read.running || read.tries >= TRIES_MAX) {
    return read.running ?? Promise.resolve();
  }
  reads.set(image.url, read);
  read.tries += 1;
  read.running = readScenery(campaign, locationId, image.url)
    .catch((error: unknown) => console.error("[place-scenery] the map was not read", error))
    .finally(() => {
      read.running = null;
    });
  return read.running;
}

async function readScenery(campaign: Campaign, locationId: string, url: string): Promise<void> {
  const bytes = await readFile(pictureFile(url));
  const full = imageSize(bytes);
  const shown = await decodePicture(bytes, { width: SHOWN_WIDTH, height: Math.round((full.height * SHOWN_WIDTH) / full.width) });
  const scenery = await askOfPicture(campaign, SCENERY_PROMPT, await encodePng(withRuler(shown)), (reply) => parseScenery(reply, shown.width, shown.height));
  setMapScenery(campaign.id, url, scenery);
  // The map may have been painted anew while this one was read.
  const image = getLocation(locationId)?.mapImage;
  if (scenery && image?.url === url) {
    publishPersisted(campaign.id, "location_map_ready", { locationId, image });
  }
}
