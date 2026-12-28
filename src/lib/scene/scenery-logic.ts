// What of a place's painted map gives light or moves: its flames, its
// chimneys, its water, what glows by itself, and whether the place lies under
// a roof. The TV's place view (TvMood.tsx) lets them flicker and glitter.
// Nothing recorded any of it: a map is a picture, and the game only knows
// what kind of place it hangs in. So a vision model is asked, once per
// picture. Pure, so scripts/test-tv-mood.mjs loads it directly.
// The rim is src/lib/dm/place-scenery.ts.

import { z } from "zod";
import { replyJsonObject } from "../reply-json-logic.ts";
import { stripReasoningArtifacts } from "../story-prompt.ts";

export const LIGHT_KINDS = ["candle", "lamp", "fire"] as const;
export const GLOW_COLOURS = ["violet", "blue", "green", "red", "white"] as const;

// Kept on the picture (types.ts GeneratedImage). Every place is a fraction of
// the picture's width or height, so it holds at whatever size it is shown.
export type Scenery = {
  // Null: the picture does not settle it.
  inside: boolean | null;
  lights: { x: number; y: number; kind: (typeof LIGHT_KINDS)[number] }[];
  chimneys: { x: number; y: number }[];
  water: { left: number; top: number; right: number; bottom: number }[];
  glows: { x: number; y: number; colour: (typeof GLOW_COLOURS)[number] }[];
};

const MOST = { lights: 16, chimneys: 4, water: 12, glows: 8 };

export const SCENERY_PROMPT = `The picture is a top-down map from a tabletop RPG. The numbers along its edges are pixels, counted from the picture's top left corner. A screen will let its lights flicker and its water glitter. Say where they are painted. Answer with exactly one JSON object and nothing else: {"inside":null,"lights":[],"chimneys":[],"water":[],"glows":[]}.
inside: true when the place on the map lies under a roof or under the ground, false when it lies under the open sky, null when you cannot tell. A street or yard with houses around it is false.
lights: up to ${MOST.lights} flames that are painted, the strongest first, as [x,y,"candle"], [x,y,"lamp"] or [x,y,"fire"]. x and y are the middle of the flame. "lamp" is a lantern or a torch, "fire" a fireplace, a brazier or a campfire. A light that is not painted is left out.
chimneys: up to ${MOST.chimneys} chimneys seen from above, as [x,y].
water: up to ${MOST.water} blocks [left,top,right,bottom] that hold open water and nothing else. Leave out piers, boats and banks; several small blocks are better than one that covers land.
glows: up to ${MOST.glows} things that shine by themselves without burning, such as crystals, mushrooms or runes, as [x,y,"colour"], the colour one of ${GLOW_COLOURS.join(", ")}.
A list with nothing to name stays empty.
If you were given no picture, or it is no top-down map, answer {"none":true}.`;

const pixel = z.coerce.number().finite();
const lightSchema = z.tuple([pixel, pixel, z.enum(LIGHT_KINDS)]);
const chimneySchema = z.tuple([pixel, pixel]);
const waterSchema = z.tuple([pixel, pixel, pixel, pixel]);
const glowSchema = z.tuple([pixel, pixel, z.enum(GLOW_COLOURS)]);

// The answer in fractions of a picture shown at `width` by `height`. An entry
// that is malformed or lies off the picture is left out, not the answer.
export function parseScenery(reply: string, width: number, height: number): Scenery | null {
  const raw = replyJsonObject(stripReasoningArtifacts(reply)) as Record<string, unknown> | null;
  if (!raw || "none" in raw) {
    return null;
  }
  const list = <T>(value: unknown, schema: z.ZodType<T>, most: number): T[] =>
    (Array.isArray(value) ? value : []).flatMap((entry) => {
      const read = schema.safeParse(entry);
      return read.success ? [read.data] : [];
    }).slice(0, most);
  const part = (value: number, of: number) => Math.round((value / of) * 1000) / 1000;
  const on = ({ x, y }: { x: number; y: number }) => x >= 0 && y >= 0 && x <= 1 && y <= 1;
  const edge = (value: number) => Math.min(1, Math.max(0, value));
  return {
    inside: typeof raw.inside === "boolean" ? raw.inside : null,
    lights: list(raw.lights, lightSchema, MOST.lights).map(([x, y, kind]) => ({ x: part(x, width), y: part(y, height), kind })).filter(on),
    chimneys: list(raw.chimneys, chimneySchema, MOST.chimneys).map(([x, y]) => ({ x: part(x, width), y: part(y, height) })).filter(on),
    water: list(raw.water, waterSchema, MOST.water)
      .map(([a, b, c, d]) => ({
        left: edge(part(Math.min(a, c), width)),
        top: edge(part(Math.min(b, d), height)),
        right: edge(part(Math.max(a, c), width)),
        bottom: edge(part(Math.max(b, d), height)),
      }))
      .filter((block) => block.right > block.left && block.bottom > block.top),
    glows: list(raw.glows, glowSchema, MOST.glows).map(([x, y, colour]) => ({ x: part(x, width), y: part(y, height), colour })).filter(on),
  };
}
