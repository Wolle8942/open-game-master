// Reads the battle board off a place's painted map (the why and the pure
// half are in src/lib/battlemap/place-board-logic.ts). It runs behind the
// turn, once per picture, so the board is there when a fight starts
// (map-tools.ts createBattleMapForEncounter) and no fight waits for it. A
// picture nothing can be read from, or a model that takes no pictures,
// leaves the place with the generated board it always had.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  FRAME_PROMPT,
  SHOWN_WIDTH,
  boardPrompt,
  cutToBoard,
  gridFor,
  parseBoard,
  parseFrame,
  parsePlaceBoard,
  scaledGrid,
  withGrid,
  withRuler,
  type BoardReading,
  type Grid,
  type PlaceBoard,
} from "@/lib/battlemap/place-board-logic";
import { MAP_NEGATIVE } from "@/lib/art-direction";
import type { Campaign } from "@/lib/db/campaigns";
import { getBattleMapForEncounter, setBattleMapBackdrop } from "@/lib/db/battle-maps";
import { getCurrentLocation, getLocation, setMapBoard } from "@/lib/db/locations";
import { readFurniture, wantsFurniture } from "@/lib/dm/place-furniture";
import { requestDmMessage } from "@/lib/dm/model";
import { publishEphemeral } from "@/lib/events";
import { editStoryImage, imageEditsReady } from "@/lib/image-generate";
import { imageSize } from "@/lib/image-format";
import { decodePicture, encodePng, scheduleImageVariants } from "@/lib/image-variants";
import { recordMediaFile } from "@/lib/media-access";
import { enqueueMediaJob } from "@/lib/media-queue";
import { patchedPicture } from "@/lib/picture-patch";
import { replyJsonObject } from "@/lib/reply-json-logic";
import type { GeneratedImage } from "@/lib/types";
import { isGeneratedImagePath, isUploadedImagePath } from "@/lib/uploads";

declare global {
  var __odmBoardReads: Map<string, { tries: number; running: Promise<void> | null }> | undefined;
}

// A read that failed on the way (the model was busy, the program signed out)
// is tried again on a later turn, this often.
const TRIES_MAX = 3;
// More of the picture than this is not a few people taken out of it.
const PEOPLE_SHARE = 0.35;

export function pictureFile(url: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", url);
}

export function readPlaceBoard(campaign: Campaign, locationId: string): Promise<void> {
  const image = getLocation(locationId)?.mapImage;
  if (!campaign.gameSettings.mapsEnabled || !image || (image.board !== undefined && !wantsFurniture(locationId)) || !(isGeneratedImagePath(image.url) || isUploadedImagePath(image.url))) {
    return Promise.resolve();
  }
  const reads = (globalThis.__odmBoardReads ??= new Map());
  const read = reads.get(image.url) ?? { tries: 0, running: null };
  if (read.running || read.tries >= TRIES_MAX) {
    return read.running ?? Promise.resolve();
  }
  reads.set(image.url, read);
  read.tries += 1;
  read.running = (image.board === undefined ? readBoard(campaign, image) : Promise.resolve())
    .then(() => (wantsFurniture(locationId) ? readFurniture(campaign, locationId) : undefined))
    .catch((error: unknown) => console.error("[place-board] the map was not read", error))
    .finally(() => {
      read.running = null;
    });
  return read.running;
}

async function readBoard(campaign: Campaign, image: GeneratedImage): Promise<void> {
  const bytes = await readFile(pictureFile(image.url));
  const full = imageSize(bytes);
  const shown = await decodePicture(bytes, { width: SHOWN_WIDTH, height: Math.round((full.height * SHOWN_WIDTH) / full.width) });
  const framed = await askOfPicture(campaign, FRAME_PROMPT, await encodePng(withRuler(shown)), parseFrame);
  const grid = framed && gridFor(framed, shown.width, shown.height);
  const reading = grid && (await askOfPicture(campaign, boardPrompt(grid), await encodePng(withGrid(shown, grid)), (reply) => parseBoard(reply, grid)));
  if (!grid || !reading) {
    console.warn("[place-board] no board could be read off a map; its fights get a generated one");
    setMapBoard(campaign.id, image.url, null);
    return;
  }
  const fullGrid = scaledGrid(grid, full.width / shown.width);
  const board = await boardOf(image.url, fullGrid, reading);
  if (reading.people) {
    board.peopled = { grid: fullGrid, column: reading.column, row: reading.row };
  }
  setMapBoard(campaign.id, image.url, board);
  console.log(`[place-board] ${reading.width}x${reading.height} squares read off a map`);
}

// A fight has started on a map with people painted on it. They would stay
// seated while it goes on around them and look like figures nobody can hit,
// so they are painted out: only now, since most places never see a fight,
// and once, for every later fight on the same map. The fight does not wait:
// it stands on the map as it is, and the empty one takes its place when it
// is painted. A paint that fails leaves the people, and the next fight tries.
export async function emptyPlaceBoard(campaign: Campaign, encounterId: string): Promise<void> {
  const image = getCurrentLocation(campaign.id)?.mapImage;
  const board = parsePlaceBoard(image?.board);
  const fought = getBattleMapForEncounter(encounterId);
  if (!image || !board?.peopled || fought?.backdrop?.path !== board.path) {
    return;
  }
  if (!isGeneratedImagePath(image.url) || campaign.settings.imageBackend === "comfyui" || !imageEditsReady(campaign.settings)) {
    return;
  }
  const { grid, column, row } = board.peopled;
  try {
    await enqueueMediaJob(`board ${image.url}`, async () => {
      const edited = await editStoryImage(campaign.settings, {
        source: image,
        prompt:
          "Take every person and animal out of this top-down map and paint the floor or furniture that was under them. Change nothing else: every wall, door, table and object stays exactly where it is, in the same style and light.",
        mode: campaign.settings.imageMode,
        aspect: "landscape",
        negative: MAP_NEGATIVE,
      });
      const empty = await patchedPicture(image, edited, PEOPLE_SHARE);
      if (!empty) {
        return;
      }
      const cleared = await boardOf(empty.url, grid, { ...board, column, row });
      // Read off the map while the painter was at it, perhaps.
      const furniture = parsePlaceBoard(getCurrentLocation(campaign.id)?.mapImage?.board)?.furniture ?? board.furniture;
      setMapBoard(campaign.id, image.url, { ...cleared, ...(furniture === undefined ? {} : { furniture }) });
      // Somebody may have put another picture under the fight since.
      const map = getBattleMapForEncounter(encounterId);
      if (map?.backdrop?.path === board.path) {
        setBattleMapBackdrop(map.id, cleared.path, map.backdrop.transform);
        publishEphemeral(campaign.id, "battle_map_updated", {});
      }
    });
  } catch (error) {
    console.error("[place-board] the people stay on the board", error);
  }
}

async function boardOf(url: string, grid: Grid, reading: Omit<BoardReading, "people">): Promise<PlaceBoard> {
  const cut = cutToBoard(await decodePicture(await readFile(pictureFile(url))), grid, reading);
  const saved = `/uploads/place-${crypto.randomUUID()}.png`;
  await writeFile(pictureFile(saved), await encodePng(cut));
  scheduleImageVariants(pictureFile(saved));
  recordMediaFile(saved);
  const { width, height, terrain, lights, setting } = reading;
  return { path: saved, width, height, terrain, lights, ...(setting ? { setting } : {}) };
}

// Asked of the storyteller, the model a table picked for being good, and
// once more when the answer cannot be read. Throws when no answer came, so
// the picture is read on a later turn; null when it holds nothing.
export async function askOfPicture<T>(campaign: Campaign, prompt: string, png: Uint8Array, parse: (reply: string) => T | null): Promise<T | null> {
  const url = `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
  for (let tries = 0; tries < 2; tries += 1) {
    const result = await requestDmMessage(
      campaign.settings,
      [{ role: "user", content: [{ type: "image_url", image_url: { url } }, { type: "text", text: prompt }] }],
      { meta: { task: "place_board" }, thinking: false, temperature: 0, maxOutputTokens: 6_000 },
    );
    if (result.error) {
      throw new Error(`the model gave no answer (${result.error.status})`);
    }
    const reply = String(result.message?.content ?? "");
    const read = parse(reply);
    if (read || (replyJsonObject(reply) as { none?: unknown } | null)?.none === true) {
      return read;
    }
  }
  return null;
}
