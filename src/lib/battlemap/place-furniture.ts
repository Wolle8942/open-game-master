// The furniture read off the painted map a fight is fought on
// (src/lib/dm/place-furniture.ts), as far as this viewer knows the board.
import { isPlaceBackdrop } from "@/lib/battlemap/backdrop";
import { parsePlaceBoard } from "@/lib/battlemap/place-board-logic";
import { knownFurniture, type PlaceFurniture } from "@/lib/battlemap/place-furniture-logic";
import type { BattleMap } from "@/lib/db/battle-maps";
import { getCurrentLocation } from "@/lib/db/locations";

export function furnitureOn(map: Pick<BattleMap, "campaignId" | "backdrop" | "width">, explored: ReadonlySet<number>): PlaceFurniture | null {
  if (!map.backdrop || !isPlaceBackdrop(map.backdrop.path)) {
    return null;
  }
  const board = parsePlaceBoard(getCurrentLocation(map.campaignId)?.mapImage?.board);
  return board?.furniture && board.path === map.backdrop.path ? knownFurniture(board.furniture, map.width, explored) : null;
}
