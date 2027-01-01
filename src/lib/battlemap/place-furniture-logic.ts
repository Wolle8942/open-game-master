// What stands on a place's painted board, as rectangles: the question a
// vision model is asked and the one reading of its answer. Pure, so
// scripts/test-place-board.mjs loads it directly. The rim is
// src/lib/dm/place-furniture.ts.
//
// The board's squares say only that a table is in the way (place-board-logic
// .ts). An addon's board view that builds the room in 3D had to leave every
// table and bench flat on the floor, since nothing told it where they are.
// Looks alone: no rule reads any of this.

import { z } from "zod";
import { replyJsonObject } from "../reply-json-logic.ts";
import { stripReasoningArtifacts } from "../story-prompt.ts";

export const FURNITURE_KINDS = [
  "table", "round-table", "bench", "stool", "chair", "barrel", "crate", "chest", "cabinet", "drawers", "shelf", "bed",
  "fireplace", "firepit", "statue", "boulder", "stump", "log", "bucket", "basket", "pot", "rug",
] as const;
export const FLOOR_KINDS = ["wood", "stone", "earth"] as const;
export const FURNITURE_MAX = 120;
export const FLOORS_MAX = 16;

const rectangle = { x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() };

export const placeFurnitureSchema = z.object({
  // In squares of the board, fractions allowed. `turn`: the side the front
  // looks to, in quarter turns from the foot of the map: 1 right, 2 up, 3 left.
  // `lean`: how many degrees clockwise it is turned past that around its
  // middle, known where the map was painted from a plan (place-plan-logic.ts).
  things: z.array(z.object({ kind: z.enum(FURNITURE_KINDS), ...rectangle, turn: z.number().int().min(0).max(3), lean: z.number().min(-45).max(45).optional() })).max(FURNITURE_MAX),
  floors: z.array(z.object({ kind: z.enum(FLOOR_KINDS), ...rectangle })).max(FLOORS_MAX),
});
export type PlaceFurniture = z.infer<typeof placeFurnitureSchema>;

export const FURNITURE_PROMPT = `The picture is a top-down map from a tabletop RPG. The numbers along its edges are pixels, counted from the picture's top left corner. The furniture on it will be built as solid pieces in the same places. Answer with exactly one JSON object and nothing else: {"things":[],"floors":[]}.
things: every piece of furniture and every large loose object, each as [kind, left, top, right, bottom, front], measured in pixels around the piece alone, without its shadow, the people at it or its neighbours. Name each piece by itself: a table with two benches is three things. At most ${FURNITURE_MAX}, the largest first.
kind is one of: ${FURNITURE_KINDS.join(", ")}. Leave out what fits none of them, and leave out walls, doors, stairs, bar counters, food and dishes.
front: which way the piece faces, "down", "right", "up" or "left": the opening of a fireplace, the doors of a cupboard, the lap of a chair, the foot of a bed. "down" when it has no front.
floors: what the ground of each room or yard is made of, as [kind, left, top, right, bottom], from wall to wall. kind is one of: ${FLOOR_KINDS.join(", ")}. Leave out grass, water, snow and any other ground.
If you were given no picture, or it is no top-down map, answer {"none":true}.`;

const FRONTS: Record<string, number> = { down: 0, right: 1, up: 2, left: 3 };
const pixel = z.coerce.number().finite();
const thing = z.tuple([z.enum(FURNITURE_KINDS), pixel, pixel, pixel, pixel]).rest(z.unknown());
const floor = z.tuple([z.enum(FLOOR_KINDS), pixel, pixel, pixel, pixel]).rest(z.unknown());

// `shown` is the picture the model saw, in pixels; `board` its size in
// squares. Null when the reply holds no reading at all.
export function parseFurniture(reply: string, shown: { width: number; height: number }, board: { width: number; height: number }): PlaceFurniture | null {
  const raw = replyJsonObject(stripReasoningArtifacts(reply)) as Record<string, unknown> | null;
  if (!raw || "none" in raw || !Array.isArray(raw.things)) {
    return null;
  }
  const rounded = (value: number) => Math.round(value * 100) / 100;
  const squares = ([left, top, right, bottom]: number[]) => {
    const across = (value: number) => (Math.min(shown.width, Math.max(0, value)) * board.width) / shown.width;
    const down = (value: number) => (Math.min(shown.height, Math.max(0, value)) * board.height) / shown.height;
    const [x, y] = [across(Math.min(left, right)), down(Math.min(top, bottom))];
    return { x: rounded(x), y: rounded(y), w: rounded(across(Math.max(left, right)) - x), h: rounded(down(Math.max(top, bottom)) - y) };
  };
  const things = raw.things.flatMap((entry) => {
    const read = thing.safeParse(entry);
    if (!read.success) {
      return [];
    }
    const [kind, left, top, right, bottom, front] = read.data;
    const at = squares([left, top, right, bottom]);
    // A sliver, or a "table" as large as the room, is a misreading.
    const fits = at.w >= 0.15 && at.h >= 0.15 && at.w * at.h <= (kind === "rug" ? 60 : 24);
    return fits ? [{ kind, ...at, turn: FRONTS[String(front)] ?? 0 }] : [];
  });
  const floors = (Array.isArray(raw.floors) ? raw.floors : []).flatMap((entry) => {
    const read = floor.safeParse(entry);
    if (!read.success) {
      return [];
    }
    const [kind, left, top, right, bottom] = read.data;
    const at = squares([left, top, right, bottom]);
    return at.w >= 0.5 && at.h >= 0.5 ? [{ kind, ...at }] : [];
  });
  return { things: things.slice(0, FURNITURE_MAX), floors: floors.slice(0, FLOORS_MAX) };
}

// Only what lies on a square the viewer has explored.
export function knownFurniture(furniture: PlaceFurniture, width: number, explored: ReadonlySet<number>): PlaceFurniture {
  const known = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => {
    for (let row = Math.floor(y); row < y + h; row += 1) {
      for (let column = Math.floor(x); column < x + w; column += 1) {
        if (column < width && explored.has(row * width + column)) {
          return true;
        }
      }
    }
    return false;
  };
  return { things: furniture.things.filter(known), floors: furniture.floors.filter(known) };
}
