// Reads off a place's painted board where its furniture stands, for addon
// board views that build the room in 3D (the pure half is in
// src/lib/battlemap/place-furniture-logic.ts). Asked behind a fight that has started, after
// the board itself was read (place-board.ts), and only on a server where a
// view that asks for it (addon.json readsFurniture) is switched on: nobody else would see the answer.
import { readFile } from "node:fs/promises";
import { offeredContributions } from "@/lib/addons/offered";
import { FURNITURE_PROMPT, parseFurniture } from "@/lib/battlemap/place-furniture-logic";
import { SHOWN_WIDTH, asPainted, parsePlaceBoard, withRuler } from "@/lib/battlemap/place-board-logic";
import type { Campaign } from "@/lib/db/campaigns";
import { getLocation, setMapBoard } from "@/lib/db/locations";
import { askOfPicture, pictureFile } from "@/lib/dm/place-board";
import { publishEphemeral } from "@/lib/events";
import { imageSize } from "@/lib/image-format";
import { decodePicture, encodePng } from "@/lib/image-variants";

export function wantsFurniture(locationId: string): boolean {
  const board = parsePlaceBoard(getLocation(locationId)?.mapImage?.board);
  return Boolean(board && board.furniture === undefined) && offeredContributions().boardViews.some((view) => view.readsFurniture);
}

export async function readFurniture(campaign: Campaign, locationId: string): Promise<void> {
  const image = getLocation(locationId)?.mapImage;
  const board = parsePlaceBoard(image?.board);
  if (!image || !board) {
    return;
  }
  const bytes = await readFile(pictureFile(board.path));
  const full = imageSize(bytes);
  const shown = await decodePicture(bytes, { width: SHOWN_WIDTH, height: Math.round((full.height * SHOWN_WIDTH) / full.width) });
  const furniture = await askOfPicture(campaign, asPainted(FURNITURE_PROMPT, image.prompt), await encodePng(withRuler(shown)), (reply) => parseFurniture(reply, shown, board));
  // The people may have been painted out of the board while it was read: the
  // furniture goes on the board that hangs there now.
  const now = getLocation(locationId)?.mapImage;
  const current = now?.url === image.url ? parsePlaceBoard(now.board) : null;
  if (!current) {
    return;
  }
  setMapBoard(campaign.id, image.url, { ...current, furniture });
  console.log(`[place-board] ${furniture?.things.length ?? 0} pieces of furniture read off a map`);
  publishEphemeral(campaign.id, "battle_map_updated", {});
}
