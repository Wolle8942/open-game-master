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
  scaledGrid,
  withGrid,
  withRuler,
  type BoardReading,
  type Grid,
  type PlaceBoard,
} from "@/lib/battlemap/place-board-logic";
import { MAP_NEGATIVE } from "@/lib/art-direction";
import type { Campaign } from "@/lib/db/campaigns";
import { getLocation, setMapBoard } from "@/lib/db/locations";
import { requestDmMessage } from "@/lib/dm/model";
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

function fileOf(url: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", url);
}

export function readPlaceBoard(campaign: Campaign, locationId: string): Promise<void> {
  const image = getLocation(locationId)?.mapImage;
  if (!campaign.gameSettings.mapsEnabled || !image || image.board !== undefined || !(isGeneratedImagePath(image.url) || isUploadedImagePath(image.url))) {
    return Promise.resolve();
  }
  const reads = (globalThis.__odmBoardReads ??= new Map());
  const read = reads.get(image.url) ?? { tries: 0, running: null };
  if (read.running || read.tries >= TRIES_MAX) {
    return read.running ?? Promise.resolve();
  }
  reads.set(image.url, read);
  read.tries += 1;
  read.running = readBoard(campaign, image)
    .catch((error: unknown) => console.error("[place-board] the map was not read", error))
    .finally(() => {
      read.running = null;
    });
  return read.running;
}

async function readBoard(campaign: Campaign, image: GeneratedImage): Promise<void> {
  const bytes = await readFile(fileOf(image.url));
  const full = imageSize(bytes);
  const shown = await decodePicture(bytes, { width: SHOWN_WIDTH, height: Math.round((full.height * SHOWN_WIDTH) / full.width) });
  const framed = await ask(campaign, FRAME_PROMPT, await encodePng(withRuler(shown)), parseFrame);
  const grid = framed && gridFor(framed, shown.width, shown.height);
  const reading = grid && (await ask(campaign, boardPrompt(grid), await encodePng(withGrid(shown, grid)), (reply) => parseBoard(reply, grid)));
  if (!grid || !reading) {
    console.warn("[place-board] no board could be read off a map; its fights get a generated one");
    setMapBoard(campaign.id, image.url, null);
    return;
  }
  const fullGrid = scaledGrid(grid, full.width / shown.width);
  const board = await boardOf(image.url, fullGrid, reading);
  setMapBoard(campaign.id, image.url, board);
  console.log(`[place-board] ${reading.width}x${reading.height} squares read off a map`);
  // People painted at the tables stay seated while the fight goes on around
  // them, and look like figures nobody can hit.
  if (reading.people && isGeneratedImagePath(image.url) && campaign.settings.imageBackend !== "comfyui" && imageEditsReady(campaign.settings)) {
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
      if (empty) {
        setMapBoard(campaign.id, image.url, await boardOf(empty.url, fullGrid, reading));
      }
    });
  }
}

async function boardOf(url: string, grid: Grid, reading: BoardReading): Promise<PlaceBoard> {
  const cut = cutToBoard(await decodePicture(await readFile(fileOf(url))), grid, reading);
  const saved = `/uploads/place-${crypto.randomUUID()}.png`;
  await writeFile(fileOf(saved), await encodePng(cut));
  scheduleImageVariants(fileOf(saved));
  recordMediaFile(saved);
  const { width, height, terrain, lights } = reading;
  return { path: saved, width, height, terrain, lights };
}

// Asked of the storyteller, the model a table picked for being good, and
// once more when the answer cannot be read. Throws when no answer came, so
// the picture is read on a later turn; null when it holds nothing.
async function ask<T>(campaign: Campaign, prompt: string, png: Uint8Array, parse: (reply: string) => T | null): Promise<T | null> {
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
