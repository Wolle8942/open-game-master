// Reads the battle board off a place's painted map (the why and the pure
// half are in src/lib/battlemap/place-board-logic.ts). It is read when a fight
// starts on the map, not when the map is painted: a table paints many maps and
// fights on few of them, and every read costs it model calls. The first fight
// there opens at once on a generated board and moves onto the painted one when
// it is read (laterPlaceBoard); a later fight finds it kept with the picture
// and opens on it. A map painted over a ground plan brings its board along and
// is not read at all (place-plan.ts). A picture nothing can be read from, or a model that takes
// no pictures, leaves the fight the generated board it always had.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  FRAME_PROMPT,
  SHOWN_WIDTH,
  asPainted,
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
import { getBattleMapForEncounter, listTokens, setBattleMapBackdrop } from "@/lib/db/battle-maps";
import { getActiveEncounter, listEnemies } from "@/lib/db/encounters";
import { getCurrentLocation, getLocation, setMapBoard } from "@/lib/db/locations";
import { listSheets } from "@/lib/db/sheets";
import { trackUtilityCall } from "@/lib/dm/call-tracker";
import { readFurniture, wantsFurniture } from "@/lib/dm/place-furniture";
import { moveOntoPlaceBoard, onPlacesGround, type FightOpening } from "@/lib/dm/map-tools";
import { requestDmMessage } from "@/lib/dm/model";
import { runningDmJob } from "@/lib/dm/queue";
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
// is tried again at a later fight, this often.
const TRIES_MAX = 3;
// More of the picture than this is not a few people taken out of it.
const PEOPLE_SHARE = 0.35;

// How long the table is told that a map is on its way to a fight that opened.
const ANNOUNCED_MS = 180_000;
const LOOK_AGAIN_MS = 500;

export function pictureFile(url: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", url);
}

// Called as a fight opens on the place's own ground. Nobody waits: it opens
// on a generated board, and the painted one takes that board's place when it
// is read, as long as nobody has acted. Once somebody has, squares and walls
// stay what they were, and the reading serves the next fight there.
export async function laterPlaceBoard(campaign: Campaign, encounterId: string, opening: FightOpening): Promise<void> {
  const place = getCurrentLocation(campaign.id);
  if (!place?.mapImage || !onPlacesGround(campaign.id, opening)) {
    return;
  }
  const opened = fightAsItStands(campaign.id, encounterId);
  // A prepared fight lays its own board in this same breath.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const start = fightAsItStands(campaign.id, encounterId);
  if (!opened || !start || start.ground !== opened.ground) {
    return;
  }
  if (place.mapImage.board === undefined) {
    // As long as the map still can come: once somebody acted, or longer than
    // that, it is not announced. A view may stand back for it until then.
    await trackUtilityCall(campaign.id, "board", () => withinTime(Promise.race([readPlaceBoard(campaign, place.id).then(() => untilSwapped(campaign, encounterId, opening, start)), untilActed(campaign.id, encounterId, start)]), ANNOUNCED_MS));
  }
  await emptyPlaceBoard(campaign, encounterId);
  const board = parsePlaceBoard(getCurrentLocation(campaign.id)?.mapImage?.board);
  if (board && getBattleMapForEncounter(encounterId)?.backdrop?.path === board.path) {
    await readPlaceFurniture(campaign, place.id);
  }
}

type Standing = { ground: string; places: Map<string, string>; bodies: string; turn: string | null; spent: string; clear: boolean };

// What an action in the fight would change.
function fightAsItStands(campaignId: string, encounterId: string): Standing | null {
  const encounter = getActiveEncounter(campaignId);
  const map = encounter?.id === encounterId ? getBattleMapForEncounter(encounterId) : null;
  if (!encounter || !map) {
    return null;
  }
  return {
    ground: `${map.id} ${map.width} ${map.terrain} ${map.backdrop?.path ?? ""} ${JSON.stringify(map.zones)}`,
    places: new Map(listTokens(map.id).map((token) => [token.refId, `${token.x},${token.y}`])),
    bodies: JSON.stringify([listEnemies(encounterId).map((enemy) => [enemy.id, enemy.currentHp, enemy.status, enemy.conditions]), listSheets(campaignId).map((sheet) => [sheet.id, sheet.currentHp, sheet.conditions])]),
    turn: encounter.orderReady ? `${encounter.round} ${encounter.turnIndex}` : null,
    spent: JSON.stringify([encounter.turnBudget, encounter.targets.pairs]),
    // The light a fight opens in lies on the board as zones (fight-light.ts)
    // and goes with it onto the painted map.
    clear: map.zones.every((zone) => zone.kind === "light") && !map.spellZones.length,
  };
}

// Tells whether the fight still stands as it opened. The turn order may be
// rolled in the meantime.
function untouched(campaignId: string, encounterId: string, start: Standing): () => boolean {
  let turn = start.turn;
  return () => {
    const now = fightAsItStands(campaignId, encounterId);
    turn ??= now?.turn ?? null;
    return Boolean(now?.clear) && now?.ground === start.ground && now.bodies === start.bodies && now.turn === turn && now.spent === start.spent && ![...start.places].some(([who, at]) => now.places.get(who) !== at);
  };
}

async function untilActed(campaignId: string, encounterId: string, start: Standing): Promise<void> {
  const still = untouched(campaignId, encounterId, start);
  for (const until = Date.now() + ANNOUNCED_MS; Date.now() < until && still(); await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS)));
}

// Waits out a storyteller at work, who is told where everyone stands as its
// turn begins, then lays the painted map. Ends without it once somebody acted.
async function untilSwapped(campaign: Campaign, encounterId: string, opening: FightOpening, start: Standing): Promise<void> {
  if (!parsePlaceBoard(getCurrentLocation(campaign.id)?.mapImage?.board)) {
    return;
  }
  const still = untouched(campaign.id, encounterId, start);
  for (const until = Date.now() + ANNOUNCED_MS; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))) {
    if (!still()) {
      console.log("[place-board] the fight went on before its map was read; it stays on the generated board");
      return;
    }
    if (!runningDmJob(campaign.id)) {
      const encounter = getActiveEncounter(campaign.id);
      if (encounter && moveOntoPlaceBoard(campaign, encounter, opening)) {
        console.log("[place-board] the fight moved onto the painted map");
      }
      return;
    }
  }
}

async function withinTime(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

async function readPlaceFurniture(campaign: Campaign, locationId: string): Promise<void> {
  if (!wantsFurniture(locationId)) {
    return;
  }
  const url = getLocation(locationId)?.mapImage?.url ?? "";
  await readOnce(`furniture ${url}`, () => readFurniture(campaign, locationId));
}

export function readPlaceBoard(campaign: Campaign, locationId: string): Promise<void> {
  const image = getLocation(locationId)?.mapImage;
  if (!campaign.gameSettings.mapsEnabled || !image || image.board !== undefined || !(isGeneratedImagePath(image.url) || isUploadedImagePath(image.url))) {
    return Promise.resolve();
  }
  return readOnce(image.url, () => readBoard(campaign, image));
}

// One read of a kind at a time, and no more tries than TRIES_MAX.
function readOnce(key: string, work: () => Promise<void>): Promise<void> {
  const reads = (globalThis.__odmBoardReads ??= new Map());
  const read = reads.get(key) ?? { tries: 0, running: null };
  if (read.running || read.tries >= TRIES_MAX) {
    return read.running ?? Promise.resolve();
  }
  reads.set(key, read);
  read.tries += 1;
  read.running = work()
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
  const reading = grid && (await askOfPicture(campaign, asPainted(boardPrompt(grid), image.prompt), await encodePng(withGrid(shown, grid)), (reply) => parseBoard(reply, grid)));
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

export async function boardOf(url: string, grid: Grid, reading: Omit<BoardReading, "people">): Promise<PlaceBoard> {
  const cut = cutToBoard(await decodePicture(await readFile(pictureFile(url))), grid, reading);
  const saved = `/uploads/place-${crypto.randomUUID()}.png`;
  await writeFile(pictureFile(saved), await encodePng(cut));
  scheduleImageVariants(pictureFile(saved));
  recordMediaFile(saved);
  const { width, height, terrain, lights, setting, marks } = reading;
  return { path: saved, width, height, terrain, lights, ...(setting ? { setting } : {}), ...(marks?.length ? { marks } : {}) };
}

// Asked of the storyteller, the model a table picked for being good, and
// once more when the answer cannot be read. Throws when no answer came, so
// the picture is read another time; null when it holds nothing.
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
