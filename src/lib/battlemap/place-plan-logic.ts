// A place's ground plan, written before its map is painted: the question to
// the model that writes it, the one reading of its answer, the drawing the
// painter works from, and the battle board that is already in it. Pure, so
// scripts/test-place-plan.mjs loads it directly. The rim is
// src/lib/dm/place-plan.ts.
//
// The map used to be painted from words alone, and a vision model then had to
// find its walls and tables again before a fight could stand on it
// (place-board-logic.ts). Given a drawn plan, an image model keeps every
// wall, door and table within a fraction of a square (tried on 2026-12-30 on
// seven places), so the board, and the furniture an addon builds, come out of
// the plan and nothing has to be read off the picture.
//
// Everything is measured in squares of five feet on one sheet. Shapes are
// polygons and ovals, never only rectangles: a plan of upright boxes made
// every place look like graph paper (reported from the same try). Houses alone
// are boxes, turned as a whole: given free outlines they came out with walls
// that bend three times (houseSchema).

import { z } from "zod";
import { replyJsonObject } from "../reply-json-logic.ts";
import { stripReasoningArtifacts } from "../story-prompt.ts";
import { largestGround, PLACE_LIGHTS_MAX, type BoardReading, type Grid } from "./place-board-logic.ts";
import { FLOORS_MAX, FURNITURE_KINDS, FURNITURE_MAX, type PlaceFurniture } from "./place-furniture-logic.ts";
import { TERRAIN } from "./types.ts";

export const PLAN_COLUMNS = 24;
export const PLAN_ROWS = 16;
// The sheet the painter is given: the 3:2 picture it answers with.
const SQUARE = 64;
export const PLAN_WIDTH = PLAN_COLUMNS * SQUARE;
export const PLAN_HEIGHT = PLAN_ROWS * SQUARE;

const FLOORS = ["wood", "stone", "cobble", "earth", "grass", "sand", "snow"] as const;
type Floor = (typeof FLOORS)[number];

// What a thing is to a figure on the board: a wall, waist-high, slow going,
// or nothing in the way.
type Bulk = "solid" | "low" | "rough" | "flat";
const BULK: Record<string, Bulk> = {
  table: "rough", "round-table": "rough", bench: "rough", stool: "flat", chair: "flat", barrel: "rough", crate: "rough", chest: "rough",
  cabinet: "solid", drawers: "rough", shelf: "solid", bed: "rough", fireplace: "solid", firepit: "rough", statue: "solid", boulder: "solid",
  stump: "rough", log: "rough", bucket: "flat", basket: "flat", pot: "flat", rug: "flat",
  counter: "low", stall: "low", fence: "low", stairs: "rough", pillar: "solid", well: "solid", cart: "rough", sarcophagus: "rough",
  altar: "low", tree: "solid", bush: "rough", rubble: "rough", bridge: "flat",
};
export const PLAN_KINDS = Object.keys(BULK);
const ROUND = new Set(["round-table", "stool", "barrel", "firepit", "statue", "boulder", "stump", "bucket", "basket", "pot", "pillar", "well", "tree", "bush", "rubble"]);

type Point = [number, number];
export type PlanShape = { points: Point[] };
export type PlanThing = { kind: string; x: number; y: number; w: number; h: number; angle: number };
export type PlacePlan = {
  setting: "indoors" | "street" | "nature" | "cave";
  areas: Array<PlanShape & { floor: Floor }>;
  houses: PlanShape[];
  water: PlanShape[];
  doors: Point[];
  things: PlanThing[];
};

// ---- the question ----

export function planQuestion(place: { name: string; layout: string }): string {
  return `You draw the ground plan of a place in a tabletop RPG, seen from straight above. An illustrator paints over it and figures fight on it, so it has to be exact. The sheet is ${PLAN_COLUMNS} squares wide and ${PLAN_ROWS} high, one square is five feet; x runs from 0 at the left (west) to ${PLAN_COLUMNS} at the right, y from 0 at the top (north) to ${PLAN_ROWS} at the bottom. Fractions are welcome. Answer with exactly one JSON object and nothing else: {"setting":"","areas":[],"houses":[],"water":[],"doors":[],"things":[]}.
setting: "indoors" for rooms, "cave" for caves and tunnels, "street" for a street, square or yard between houses, "nature" for everything else outdoors.
A shape is a list of at least three corners in order, [[x,y],[x,y],[x,y]], or an oval {"at":[x,y],"size":[width,height],"angle":0}.
areas: the ground figures can walk on, each {"floor":"wood","shape":...}. floor is one of ${FLOORS.join(", ")}. Indoors every room is one area, and what is in no area is wall or solid rock: leave exactly one square between two rooms for the wall and one square to the sheet's edge. In nature the areas are the clearings, paths and open ground, and the rest is dense wood or rock. On a street leave areas empty: all of the sheet is paved but the houses.
houses: on a street, each building as {"at":[x,y],"size":[width,height],"angle":0,"parts":[]}: a rectangle by its middle, its size before it is turned and the degrees it is turned clockwise. Many of them run off the sheet. Otherwise []. parts is empty for most; it holds what is built onto a side, each [kind, side, offset, width, depth]: kind is wing (makes the house an L), bay or tower (round), side is north, east, south or west before the house is turned, offset is how far along that side its middle lies from the side's middle, to the right or down. Name one only for a reason.
water: streams, ponds, pools, the sea.
doors: the middle of each door as [x,y]: indoors in the middle of the wall between two rooms or of an outer wall, on a street on a house's outline. Each room has one, and all rooms can be reached.
things: furniture and large objects, each [kind, middle x, middle y, width, height, angle], the size before it is turned, the angle in degrees clockwise. kind is one of ${PLAN_KINDS.join(", ")}. Name each piece by itself: a table with two benches is three things. Sizes are true: a table for four 2 by 1, a bench 2 by 0.4, a stool 0.6, a barrel 0.9, a bed 1.2 by 2, a bar counter 1 deep, a pillar 1, a tree 2 to 3. Things stand on the ground without overlapping, clear of doors, with a square to walk between them. Behind a bar counter lies a strip of free floor at least one square deep, before any shelf, and a gap at one end leads there. A bridge lies over the water it crosses.
Build what the description says, all of it and where it says, and only what belongs in such a place. Give it the shape a real place has: rooms with bays, corners cut off, rounded ends or a wing at an angle, banks and clearings with ten or more uneven corners, tables a little turned and unevenly spaced. Upright rectangles only where the place would truly have them, such as a cellar or a barracks. Houses are plain: straight walls, square corners. Next to each other they stand in a row at nearly the same angle, with narrow gaps or none; a street bends or narrows because the houses along it are turned a few degrees as a whole, never because a wall has a kink.
Indoors draw only the rooms the description is of, at their true size in the middle of the sheet. A door that leads on to another room is an outer door: nothing is drawn behind it.
The place: ${place.name}
${place.layout}`;
}

// ---- the reading ----

const number = z.coerce.number().finite();
const corners = z.array(z.tuple([number, number])).min(3).max(60);
const oval = z.object({ at: z.tuple([number, number]), size: z.tuple([number.pipe(z.number().positive()), number.pipe(z.number().positive())]), angle: number.optional().catch(0) });
const shapeSchema = z.union([corners.transform((points) => ({ points })), oval.transform((read) => ({ points: ovalPoints(read.at, read.size, read.angle ?? 0) }))]);
const SIDES = ["north", "east", "south", "west"] as const;
const partSchema = z.tuple([z.enum(["wing", "bay", "tower"]), z.enum(SIDES), number, number.pipe(z.number().min(0.8)), number.pipe(z.number().min(0.4))]);
// People build with straight walls. Asked for outlines, the model drew the
// bends of the street into the walls themselves, so a house is given as a box
// and what is built onto it; an outline is taken for the box it comes to.
const houseSchema = z.union([
  oval.extend({ parts: z.unknown().optional() }).transform((read) => ({ points: housePoints(read.at, read.size, read.angle ?? 0, list(read.parts, partSchema, 4)) })),
  corners.transform((points) => ({ points: boxed(points) })),
]);
const thingSchema = z.tuple([z.string(), number, number, number, number]).rest(z.unknown());

function list<T>(raw: unknown, schema: z.ZodType<T>, max: number): T[] {
  return (Array.isArray(raw) ? raw : []).slice(0, max).flatMap((entry) => {
    const read = schema.safeParse(entry);
    return read.success ? [read.data] : [];
  });
}

function ovalPoints([x, y]: Point, [w, h]: Point, angle: number): Point[] {
  return Array.from({ length: 28 }, (_, index) => {
    const turn = (index / 28) * Math.PI * 2;
    return turned([x + (Math.cos(turn) * w) / 2, y + (Math.sin(turn) * h) / 2], [x, y], angle);
  });
}

// A house's outline: its box, each part set into the side it is built onto,
// and all of it turned as one.
function housePoints([x, y]: Point, size: Point, angle: number, parts: Array<z.infer<typeof partSchema>>): Point[] {
  const points = SIDES.flatMap((side, index) => {
    const quarter = index * 90;
    const [long, out] = index % 2 ? [size[1], size[0] / 2] : [size[0], size[1] / 2];
    // Seen with this side on top: from its left end to its right.
    const line: Point[] = [[-long / 2, -out]];
    const onSide = parts
      .filter((part) => part[1] === side)
      .map(([kind, , offset, width, depth]) => {
        const half = Math.min(width, long) / 2;
        // To the right or down, which on the south and west sides runs back.
        const middle = Math.min(long / 2 - half, Math.max(half - long / 2, index > 1 ? -offset : offset));
        return { kind, half, middle, depth };
      })
      .sort((a, b) => a.middle - b.middle);
    let reached = -long / 2;
    for (const { kind, half, middle, depth } of onSide) {
      if (middle - half < reached - 0.01) {
        continue;
      }
      reached = middle + half;
      if (kind === "tower") {
        for (let step = 0; step <= 12; step += 1) {
          const turn = (step / 12) * Math.PI;
          line.push([middle - Math.cos(turn) * half, -out - Math.sin(turn) * depth]);
        }
      } else {
        const cut = kind === "bay" ? Math.min(half, depth) * 0.5 : 0;
        line.push([middle - half, -out], [middle - half + cut, -out - depth], [middle + half - cut, -out - depth], [middle + half, -out]);
      }
    }
    return line.map((point) => turned(point, [0, 0], quarter));
  });
  return points.map(([px, py]) => turned([x + px, y + py], [x, y], angle));
}

// The box along an outline's longest wall that covers as much ground as it.
function boxed(points: Point[]): Point[] {
  const next = (index: number) => points[(index + 1) % points.length];
  const longest = points.map((from, index) => ({ from, to: next(index), far: Math.hypot(next(index)[0] - from[0], next(index)[1] - from[1]) })).sort((a, b) => b.far - a.far)[0];
  const angle = (Math.atan2(longest.to[1] - longest.from[1], longest.to[0] - longest.from[0]) * 180) / Math.PI;
  const upright = points.map((point) => turned(point, [0, 0], -angle));
  const [xs, ys] = [upright.map((point) => point[0]), upright.map((point) => point[1])];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const ground = Math.abs(points.reduce((sum, from, index) => sum + from[0] * next(index)[1] - next(index)[0] * from[1], 0)) / 2;
  const share = Math.sqrt(ground / ((right - left) * (bottom - top) || 1));
  return housePoints(turned([(left + right) / 2, (top + bottom) / 2], [0, 0], angle), [(right - left) * share, (bottom - top) * share], angle, []);
}

function turned([x, y]: Point, [cx, cy]: Point, angle: number): Point {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
}

// Corners rounded off twice (Chaikin): a bank or a clearing has none. Where
// the shape runs off the sheet it keeps them, or the edge would show.
function softened(points: Point[]): Point[] {
  const outside = ([x, y]: Point) => x <= 0 || y <= 0 || x >= PLAN_COLUMNS || y >= PLAN_ROWS;
  let soft = points;
  for (let round = 0; round < 2; round += 1) {
    soft = soft.flatMap((from, index) => {
      const to = soft[(index + 1) % soft.length];
      const cut = (share: number): Point => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
      return [outside(from) ? from : cut(0.25), outside(to) ? to : cut(0.75)];
    });
  }
  return soft;
}

export function parsePlan(reply: string): PlacePlan | null {
  const raw = replyJsonObject(stripReasoningArtifacts(reply)) as Record<string, unknown> | null;
  const setting = z.enum(["indoors", "street", "nature", "cave"]).safeParse(raw?.setting);
  if (!raw || !setting.success) {
    return null;
  }
  const wild = setting.data === "nature" || setting.data === "cave";
  const shaped = <S extends PlanShape>(shape: S, soft: boolean): S => (soft && shape.points.length < 28 ? { ...shape, points: softened(shape.points) } : shape);
  const areas = list(raw.areas, z.object({ floor: z.enum(FLOORS).catch(wild ? "earth" : "stone"), shape: shapeSchema }), 30).map(({ floor, shape }) => shaped({ floor, ...shape }, wild));
  const plan: PlacePlan = {
    setting: setting.data,
    areas,
    houses: setting.data === "street" ? list(raw.houses, houseSchema, 20) : [],
    water: list(raw.water, shapeSchema, 8).map((shape) => shaped(shape, setting.data !== "indoors")),
    doors: list(raw.doors, z.tuple([number, number]), 24),
    things: [],
  };
  for (const [kind, x, y, w, h, angle] of list(raw.things, thingSchema, FURNITURE_MAX)) {
    if (!(kind in BULK) || !(w > 0.1 && h > 0.1 && w <= PLAN_COLUMNS && h <= PLAN_COLUMNS)) {
      continue;
    }
    const degrees = number.safeParse(angle);
    const thing = { kind, x, y, w, h, angle: degrees.success ? degrees.data : 0 };
    // What stands in a wall would be painted there and stand in nobody's way.
    if (isOpen(plan, x, y)) {
      plan.things.push(thing);
    }
  }
  return planBoard(plan) ? plan : null;
}

// ---- where a point lies ----

function inside(points: readonly Point[], x: number, y: number): boolean {
  let odd = false;
  for (let index = 0, last = points.length - 1; index < points.length; last = index, index += 1) {
    const [ax, ay] = points[index];
    const [bx, by] = points[last];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      odd = !odd;
    }
  }
  return odd;
}

// The nearest spot on a shape's outline, and which way the outline runs there.
function nearest(points: readonly Point[], x: number, y: number): { x: number; y: number; far: number; angle: number } {
  let best = { x, y, far: Infinity, angle: 0 };
  for (let index = 0, last = points.length - 1; index < points.length; last = index, index += 1) {
    const [ax, ay] = points[last];
    const [dx, dy] = [points[index][0] - ax, points[index][1] - ay];
    const along = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const [px, py] = [ax + dx * along, ay + dy * along];
    const far = Math.hypot(x - px, y - py);
    if (far < best.far) {
      best = { x: px, y: py, far, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
    }
  }
  return best;
}

function onThing(thing: PlanThing, x: number, y: number): boolean {
  const [px, py] = turned([x, y], [thing.x, thing.y], -thing.angle);
  const [across, down] = [(px - thing.x) / (thing.w / 2), (py - thing.y) / (thing.h / 2)];
  return ROUND.has(thing.kind) ? across * across + down * down <= 1 : Math.abs(across) <= 1 && Math.abs(down) <= 1;
}

function isOpen(plan: PlacePlan, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= PLAN_COLUMNS || y >= PLAN_ROWS) {
    return false;
  }
  return plan.setting === "street" ? !plan.houses.some((house) => inside(house.points, x, y)) : [...plan.areas, ...plan.water].some((area) => inside(area.points, x, y));
}

// Where a door stands and which way its wall runs: across the way from one
// room to the next, or along the house it is set in.
function doorway(plan: PlacePlan, [x, y]: Point): { x: number; y: number; angle: number; sides: Point[] } | null {
  const outlines = (plan.setting === "street" ? plan.houses : plan.areas).map((shape) => ({ ...nearest(shape.points, x, y), shape })).filter((side) => side.far < 1.8).sort((a, b) => a.far - b.far);
  const first = outlines[0];
  if (!first) {
    return null;
  }
  if (plan.setting === "street") {
    return { x: first.x, y: first.y, angle: first.angle, sides: [] };
  }
  const second = outlines.find((side) => side.shape !== first.shape && side.far < 1.3);
  // An outer door: the wall's other face lies as far beyond.
  const other: Point = second ? [second.x, second.y] : [first.x + (x - first.x) * 2, first.y + (y - first.y) * 2];
  const middle: Point = [(first.x + other[0]) / 2, (first.y + other[1]) / 2];
  const angle = (Math.atan2(other[1] - first.y, other[0] - first.x) * 180) / Math.PI + 90;
  return { x: middle[0], y: middle[1], angle: Number.isFinite(angle) ? angle : 0, sides: second ? [[first.x, first.y], other] : [[first.x, first.y]] };
}

// ---- the board ----

const PROBES = [0.1, 0.3, 0.5, 0.7, 0.9];
const BULK_CHARS: Record<Bulk, string> = { solid: TERRAIN.wall, low: TERRAIN.lowwall, rough: TERRAIN.difficult, flat: TERRAIN.floor };

function pointChar(plan: PlacePlan, x: number, y: number): string {
  if (!isOpen(plan, x, y)) {
    return TERRAIN.wall;
  }
  let ch: string = plan.water.some((shape) => inside(shape.points, x, y)) ? TERRAIN.water : TERRAIN.floor;
  for (const thing of plan.things) {
    if (onThing(thing, x, y)) {
      // A rug under a table hides nothing of it, a bridge lifts out of the water.
      ch = BULK[thing.kind] !== "flat" ? BULK_CHARS[BULK[thing.kind]] : thing.kind === "bridge" ? TERRAIN.floor : ch;
    }
  }
  return ch;
}

// A square is what covers half of it, all that is in the way counted
// together, so a table and its two benches are one obstacle.
function squareChar(plan: PlacePlan, column: number, row: number): string {
  const counts = new Map<string, number>();
  for (const dy of PROBES) {
    for (const dx of PROBES) {
      const ch = pointChar(plan, column + dx, row + dy);
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
  }
  const half = PROBES.length ** 2 / 2;
  if ((counts.get(TERRAIN.wall) ?? 0) > half) {
    return TERRAIN.wall;
  }
  if ((counts.get(TERRAIN.floor) ?? 0) > half) {
    return TERRAIN.floor;
  }
  counts.delete(TERRAIN.floor);
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

// The plan's squares, cut to the ground in it and one square around as
// parseBoard does. Null when it is nothing to stand on.
export function planBoard(plan: PlacePlan): Omit<BoardReading, "people"> | null {
  const tiles: string[] = [];
  for (let row = 0; row < PLAN_ROWS; row += 1) {
    for (let column = 0; column < PLAN_COLUMNS; column += 1) {
      tiles.push(squareChar(plan, column, row));
    }
  }
  const at = (x: number, y: number) => Math.min(PLAN_ROWS - 1, Math.max(0, Math.floor(y))) * PLAN_COLUMNS + Math.min(PLAN_COLUMNS - 1, Math.max(0, Math.floor(x)));
  for (const spot of plan.doors) {
    const door = doorway(plan, spot);
    if (!door) {
      continue;
    }
    if (plan.setting === "street") {
      // On the house's side of its outline.
      const turn = ((door.angle - 90) * Math.PI) / 180;
      const index = [0.4, -0.4, 0.9, -0.9].map((step) => at(door.x + Math.cos(turn) * step, door.y + Math.sin(turn) * step)).find((tile) => tiles[tile] === TERRAIN.wall);
      if (index !== undefined) tiles[index] = TERRAIN.door;
      continue;
    }
    const here = at(door.x, door.y);
    // A wall at an angle takes more than one square: what lies between the
    // door and the ground on either side is opened with it.
    for (const side of door.sides) {
      for (const index of wayOut(tiles, here, side)) {
        if (tiles[index] === TERRAIN.wall) tiles[index] = TERRAIN.floor;
      }
    }
    tiles[here] = TERRAIN.door;
  }
  const ground = largestGround(tiles, PLAN_COLUMNS, PLAN_ROWS);
  const walked = tiles.filter((ch) => ch !== TERRAIN.wall && ch !== TERRAIN.lowwall).length;
  // Rooms nobody can reach mean a plan that does not hold together.
  if (ground.size < 24 || ground.size < walked * 0.75) {
    return null;
  }
  const open = tiles.flatMap((ch, index) => (ch === TERRAIN.wall ? [] : [index]));
  const columns = open.map((index) => index % PLAN_COLUMNS);
  const column = Math.max(0, Math.min(...columns) - 1);
  const row = Math.max(0, Math.floor(open[0] / PLAN_COLUMNS) - 1);
  const width = Math.min(PLAN_COLUMNS - 1, Math.max(...columns) + 1) - column + 1;
  const height = Math.min(PLAN_ROWS - 1, Math.floor(open[open.length - 1] / PLAN_COLUMNS) + 1) - row + 1;
  let terrain = "";
  for (let y = row; y < row + height; y += 1) {
    terrain += tiles.slice(y * PLAN_COLUMNS + column, y * PLAN_COLUMNS + column + width).join("");
  }
  const lights = plan.things
    .filter((thing) => thing.kind === "fireplace" || thing.kind === "firepit")
    .slice(0, PLACE_LIGHTS_MAX)
    .map((thing) => ({ x: Math.floor(thing.x) - column, y: Math.floor(thing.y) - row, brightRadius: 4, dimRadius: 8 }));
  // The squares a thing covers, for whoever is said to stand at it.
  const marks = plan.things
    .filter((thing) => BULK[thing.kind] !== "flat")
    .map((thing) => {
      const across = Math.abs(Math.cos((thing.angle * Math.PI) / 180));
      const down = Math.abs(Math.sin((thing.angle * Math.PI) / 180));
      const [w, h] = [thing.w * across + thing.h * down, thing.w * down + thing.h * across];
      const [x, y] = [Math.round(thing.x - w / 2), Math.round(thing.y - h / 2)];
      return { label: thing.kind, x: x - column, y: y - row, w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
    })
    // Counters and stairs first, should there be more than are kept.
    .sort((a, b) => Number(MARKED_FIRST.has(b.label)) - Number(MARKED_FIRST.has(a.label)))
    .slice(0, 40);
  return { width, height, terrain, lights, marks, setting: plan.setting, column, row };
}

const MARKED_FIRST = new Set(["counter", "stairs", "fireplace", "altar"]);

// The squares from a door to the nearest ground on one side of it, one step
// at a time and never corner to corner.
function wayOut(tiles: readonly string[], from: number, [sx, sy]: Point): number[] {
  const [fromX, fromY] = [from % PLAN_COLUMNS, Math.floor(from / PLAN_COLUMNS)];
  let best: { x: number; y: number; far: number } | null = null;
  for (let y = Math.max(0, fromY - 3); y <= Math.min(PLAN_ROWS - 1, fromY + 3); y += 1) {
    for (let x = Math.max(0, fromX - 3); x <= Math.min(PLAN_COLUMNS - 1, fromX + 3); x += 1) {
      const far = Math.hypot(x + 0.5 - sx, y + 0.5 - sy) + 0.1 * Math.hypot(x - fromX, y - fromY);
      const open = tiles[y * PLAN_COLUMNS + x] !== TERRAIN.wall && tiles[y * PLAN_COLUMNS + x] !== TERRAIN.door;
      if (open && y * PLAN_COLUMNS + x !== from && (!best || far < best.far)) {
        best = { x, y, far };
      }
    }
  }
  const way: number[] = [];
  let [x, y] = [fromX, fromY];
  while (best && (x !== best.x || y !== best.y)) {
    if (Math.abs(best.x - x) > Math.abs(best.y - y)) x += Math.sign(best.x - x);
    else y += Math.sign(best.y - y);
    way.push(y * PLAN_COLUMNS + x);
  }
  return way;
}

// The furniture an addon's board view builds, in squares of the cut board.
export function planFurniture(plan: PlacePlan, board: Pick<BoardReading, "column" | "row" | "width" | "height">): PlaceFurniture {
  const rounded = (value: number) => Math.round(value * 100) / 100;
  const things = plan.things.flatMap((thing) => {
    const kind = FURNITURE_KINDS.find((known) => known === thing.kind);
    if (!kind) {
      return [];
    }
    // The nearest quarter turn swaps the sides, the rest is the lean.
    const quarter = Math.round(thing.angle / 90);
    const [w, h] = quarter % 2 ? [thing.h, thing.w] : [thing.w, thing.h];
    const lean = Math.round(thing.angle - quarter * 90);
    return [{ kind, x: rounded(thing.x - w / 2 - board.column), y: rounded(thing.y - h / 2 - board.row), w: rounded(w), h: rounded(h), turn: facing(plan, thing), ...(lean ? { lean } : {}) }];
  });
  const floors = plan.areas.flatMap((area) => {
    const kind = ({ wood: "wood", stone: "stone", cobble: "stone", earth: "earth" } as const)[area.floor as "wood"];
    const [xs, ys] = [area.points.map((point) => point[0]), area.points.map((point) => point[1])];
    const [x, y] = [Math.max(0, Math.min(...xs) - board.column), Math.max(0, Math.min(...ys) - board.row)];
    const [w, h] = [Math.min(board.width, Math.max(...xs) - board.column) - x, Math.min(board.height, Math.max(...ys) - board.row) - y];
    return kind && w >= 0.5 && h >= 0.5 ? [{ kind, x: rounded(x), y: rounded(y), w: rounded(w), h: rounded(h) }] : [];
  });
  return { things: things.slice(0, FURNITURE_MAX), floors: floors.slice(0, FLOORS_MAX) };
}

const WALLED = new Set(["fireplace", "cabinet", "drawers", "shelf", "bed", "chest"]);

// A cupboard or a fireplace looks away from the wall it stands at: down 0,
// right 1, up 2, left 3.
function facing(plan: PlacePlan, thing: PlanThing): number {
  if (!WALLED.has(thing.kind)) {
    return 0;
  }
  const upright = Math.round(thing.angle / 90) % 2 !== 0;
  const [w, h] = upright ? [thing.h, thing.w] : [thing.w, thing.h];
  const walled = [
    !isOpen(plan, thing.x, thing.y - h / 2 - 0.6),
    !isOpen(plan, thing.x - w / 2 - 0.6, thing.y),
    !isOpen(plan, thing.x, thing.y + h / 2 + 0.6),
    !isOpen(plan, thing.x + w / 2 + 0.6, thing.y),
  ];
  // In a corner its long side is its back.
  const order = w >= h ? [0, 2, 1, 3] : [1, 3, 0, 2];
  return order.find((side) => walled[side]) ?? 0;
}

// ---- the drawing ----

type Pixels = { data: Uint8ClampedArray; width: number; height: number };
type Color = readonly [number, number, number];

const PAPER: Color = [232, 220, 192];
const WALL: Color = [58, 58, 62];
const LINE: Color = [28, 19, 11];
const FLOOR_COLORS: Record<Floor, Color> = {
  wood: [185, 138, 85], stone: [169, 169, 164], cobble: [185, 178, 162], earth: [172, 142, 96], grass: [143, 174, 98], sand: [222, 200, 142], snow: [236, 240, 244],
};
const THING_COLORS: Record<string, Color> = {
  counter: [107, 61, 26], shelf: [84, 53, 29], cabinet: [84, 53, 29], drawers: [100, 66, 38], bench: [110, 68, 32], stool: [110, 68, 32], chair: [110, 68, 32],
  barrel: [125, 82, 40], crate: [165, 118, 47], chest: [140, 92, 30], bed: [196, 180, 160], fireplace: [106, 106, 110], firepit: [85, 80, 74], statue: [230, 230, 224],
  boulder: [139, 139, 136], stump: [120, 84, 48], log: [93, 59, 28], rug: [140, 59, 59], stall: [200, 85, 61], fence: [120, 84, 48], stairs: [208, 208, 202],
  pillar: [74, 74, 78], well: [119, 119, 122], cart: [210, 176, 76], sarcophagus: [220, 220, 214], altar: [205, 200, 210], tree: [47, 74, 39], bush: [96, 134, 64],
  rubble: [128, 122, 112], bridge: [138, 90, 43], bucket: [150, 110, 60], basket: [190, 150, 90], pot: [160, 90, 60],
};
const FIRE: Color = [255, 138, 30];
const WATER: Color = [79, 143, 192];
const ROOF: Color = [156, 74, 53];
const DOOR: Color = [122, 59, 16];
const WOODS: Color = [38, 58, 32];
const ROCK: Color = [72, 66, 60];

// The plan as the painter sees it: flat colors, dark outlines, no words.
// `bare` leaves out the woods, trees and bushes, whose every leaf is the
// painter's own.
export function drawPlan(plan: PlacePlan, { bare = false } = {}): Pixels {
  const data = new Uint8ClampedArray(PLAN_WIDTH * PLAN_HEIGHT * 4).fill(255);
  const street = plan.setting === "street";
  const base = street ? FLOOR_COLORS.cobble : plan.setting === "nature" ? WOODS : plan.setting === "cave" ? ROCK : PAPER;
  // `color` says what a point inside the box is painted, null for not at all.
  const paint = (box: readonly [number, number, number, number], color: (x: number, y: number) => Color | null) => {
    const [left, top] = [Math.max(0, Math.floor(box[0] * SQUARE)), Math.max(0, Math.floor(box[1] * SQUARE))];
    const [right, bottom] = [Math.min(PLAN_WIDTH, Math.ceil(box[2] * SQUARE)), Math.min(PLAN_HEIGHT, Math.ceil(box[3] * SQUARE))];
    for (let py = top; py < bottom; py += 1) {
      for (let px = left; px < right; px += 1) {
        const ink = color((px + 0.5) / SQUARE, (py + 0.5) / SQUARE);
        if (ink) data.set(ink, (py * PLAN_WIDTH + px) * 4);
      }
    }
  };
  const boxOf = (points: readonly Point[], around = 0) =>
    [Math.min(...points.map((point) => point[0])) - around, Math.min(...points.map((point) => point[1])) - around, Math.max(...points.map((point) => point[0])) + around, Math.max(...points.map((point) => point[1])) + around] as const;
  paint([0, 0, PLAN_COLUMNS, PLAN_ROWS], () => base);
  // A tree's crown from above: lobed, mottled and with no line around it. Even
  // discs with a dark rim were painted as balls seen from the side, on a trunk.
  const crown = (x: number, y: number, w: number, h: number, angle: number, color: Color) => {
    // Uneven, and the same every time.
    const odd = (salt: number) => Math.abs(Math.sin(x * 12.9898 + y * 78.233 + salt) * 43758.5453) % 1;
    const reach = Math.max(w, h) * 0.6;
    // Lighter and darker tufts, scattered so that no pattern is there to copy.
    const tufts = Array.from({ length: 7 }, (_, index) => {
      const [way, out] = [odd(10 + index) * 6.3, Math.sqrt(odd(20 + index)) * 0.85];
      return { across: Math.cos(way) * out, down: Math.sin(way) * out, size: 0.18 + odd(30 + index) * 0.25, tone: index % 2 ? 1.2 : 0.84 };
    });
    const spin = (angle * Math.PI) / 180;
    paint([x - reach, y - reach, x + reach, y + reach], (px, py) => {
      const [dx, dy] = [px - x, py - y];
      const [across, down] = [(dx * Math.cos(spin) + dy * Math.sin(spin)) / (w / 2), (dy * Math.cos(spin) - dx * Math.sin(spin)) / (h / 2)];
      const way = Math.atan2(down, across);
      const edge = 0.98 + 0.1 * Math.sin(way * 2 + odd(1) * 6.3) + 0.07 * Math.sin(way * 5 + odd(2) * 6.3) + 0.04 * Math.sin(way * 9 + odd(3) * 6.3);
      if (Math.hypot(across, down) > edge) {
        return null;
      }
      const tone = tufts.find((tuft) => Math.hypot(across - tuft.across, down - tuft.down) < tuft.size)?.tone ?? 1;
      return [color[0] * tone, color[1] * tone, color[2] * tone];
    });
  };
  if (plan.setting === "nature" && !bare) {
    for (let row = 0; row < PLAN_ROWS; row += 1) {
      for (let column = 0; column < PLAN_COLUMNS; column += 1) {
        const jitter = (salt: number) => (Math.abs(Math.sin(column * 12.9898 + row * 78.233 + salt) * 43758.5453) % 1) - 0.5;
        const size = 1.3 + jitter(3) * 0.8;
        crown(column + 0.5 + jitter(1) * 0.6, row + 0.5 + jitter(2) * 0.6, size, size, 0, jitter(4) > 0 ? THING_COLORS.tree : [38, 62, 34]);
      }
    }
  }
  if (plan.setting === "indoors") {
    // Half a square of wall around every room; the floors reach to it.
    for (const area of plan.areas) {
      paint(boxOf(area.points, 0.75), (x, y) => (inside(area.points, x, y) || nearest(area.points, x, y).far <= 0.75 ? WALL : null));
    }
  }
  const grown = plan.setting === "indoors" ? 0.25 : 0;
  for (const area of plan.areas) {
    paint(boxOf(area.points, grown), (x, y) => (inside(area.points, x, y) || (grown && nearest(area.points, x, y).far <= grown) ? FLOOR_COLORS[area.floor] : null));
  }
  for (const shape of plan.water) {
    paint(boxOf(shape.points), (x, y) => (inside(shape.points, x, y) ? WATER : null));
  }
  for (const house of plan.houses) {
    const ridge = ridgeOf(house.points);
    paint(boxOf(house.points), (x, y) => (!inside(house.points, x, y) ? null : nearest(house.points, x, y).far < 0.08 || (ridge && nearest(ridge, x, y).far < 0.04) ? [58, 32, 26] : ROOF));
  }
  const slab = (x: number, y: number, w: number, h: number, angle: number, color: Color, line = 0.04) => {
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const reach = Math.hypot(w, h) / 2;
    paint([x - reach, y - reach, x + reach, y + reach], (px, py) => {
      const [across, down] = [Math.abs((px - x) * cos + (py - y) * sin), Math.abs((py - y) * cos - (px - x) * sin)];
      return across > w / 2 || down > h / 2 ? null : across > w / 2 - line || down > h / 2 - line ? LINE : color;
    });
  };
  for (const spot of plan.doors) {
    const door = doorway(plan, spot);
    if (door) {
      if (!street) slab(door.x, door.y, 1, 1, door.angle, [201, 180, 138], 0);
      slab(door.x, door.y, 1, 0.4, door.angle, DOOR);
    }
  }
  // A rug lies under what stands on it, a bridge under who crosses it.
  const lying = (thing: PlanThing) => (thing.kind === "rug" || thing.kind === "bridge" ? 0 : 1);
  for (const thing of [...plan.things].sort((a, b) => lying(a) - lying(b))) {
    const { kind, x, y, w, h, angle } = thing;
    const color = THING_COLORS[kind] ?? [138, 86, 38];
    if (kind === "tree" || kind === "bush") {
      if (!bare) crown(x, y, w, h, angle, color);
      continue;
    }
    if (ROUND.has(kind)) {
      const line = 0.12 / Math.min(w, h);
      const reach = Math.max(w, h) / 2;
      const core: Color | null = kind === "well" ? [40, 85, 122] : kind === "firepit" ? FIRE : kind === "barrel" ? [160, 112, 62] : null;
      const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
      paint([x - reach, y - reach, x + reach, y + reach], (px, py) => {
        const far = Math.hypot(((px - x) * cos + (py - y) * sin) / (w / 2), ((py - y) * cos - (px - x) * sin) / (h / 2));
        return far > 1 ? null : far > 1 - line ? LINE : core && far < 0.55 ? core : color;
      });
      continue;
    }
    slab(x, y, w, h, angle, color);
    const along = (share: number, size: number, ink: Color) => {
      // A stripe across the long side.
      const wide = w >= h;
      const [cx, cy] = turned(wide ? [x - w / 2 + w * share, y] : [x, y - h / 2 + h * share], [x, y], angle);
      slab(cx, cy, wide ? size : w - 0.1, wide ? h - 0.1 : size, angle, ink, 0);
    };
    if (kind === "fireplace") {
      slab(x, y, Math.max(0.2, w - 0.45), Math.max(0.2, h - 0.45), angle, FIRE, 0);
    } else if (kind === "stairs") {
      for (let step = 1; step < 7; step += 1) along(step / 7, 0.05, LINE);
    } else if (kind === "stall") {
      for (const share of [0.25, 0.58, 0.91]) along(share, Math.max(w, h) / 7, [240, 230, 208]);
    } else if (kind === "bridge") {
      for (let plank = 1; plank < 8; plank += 1) along(plank / 8, 0.04, LINE);
    }
  }
  return { data, width: PLAN_WIDTH, height: PLAN_HEIGHT };
}

// A four-cornered house's ridge, along its longer way.
function ridgeOf(points: readonly Point[]): Point[] | null {
  if (points.length !== 4) {
    return null;
  }
  const side = (a: number, b: number) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
  const middle = (a: number, b: number): Point => [(points[a][0] + points[b][0]) / 2, (points[a][1] + points[b][1]) / 2];
  return side(0, 1) + side(2, 3) >= side(1, 2) + side(3, 0) ? [middle(1, 2), middle(3, 0)] : [middle(0, 1), middle(2, 3)];
}

// What the painter is told along with the drawing. `words` is the prompt the
// map would have been painted from without one: its look, its people and what
// the place is.
export function paintedPlanPrompt(plan: PlacePlan, words: string): string {
  const counts = new Map<string, number>();
  for (const thing of plan.things) {
    counts.set(thing.kind, (counts.get(thing.kind) ?? 0) + 1);
  }
  const things = [...counts].map(([kind, count]) => `${count} ${kind.replace("-", " ")}`).join(", ");
  const ground = { indoors: "dark grey bands are the walls, the empty color around them is blank paper", street: "red shapes with a dark line are roofs of houses, their walls straight from corner to corner", nature: "the dark green around the open ground is dense wood", cave: "dark brown is solid rock" }[plan.setting];
  return [
    "Paint this exact ground plan as a finished map. The attached picture is a color-coded construction plan drawn to scale, seen from directly above. Keep its framing and scale to the edge of the sheet: every wall, door, opening and object stays exactly where the plan has it, in the same size, shape and direction, slanted where it is slanted and round where it is round. Add no room, door, wall or large piece of furniture that is not in the plan, and leave none out.",
    "Replace the flat colors with real painted material: worn, irregular edges, uneven stones and boards, light and shadow. Small details such as mugs, papers, cracks, moss and straw may lie on top of what is there.",
    `In the plan ${ground}, small brown bars are doors, orange is a hearth or fire pit, burning unless the place says it is cold, blue is water.`,
    plan.setting === "nature" || counts.has("tree") || counts.has("bush")
      ? "The green patches are trees and bushes. Paint each as an aerial photograph taken from straight overhead shows it: only the crown, a broad irregular canopy whose leafy boughs spread outward from its middle to every side, lightest where the middle rises toward the viewer, with a ragged edge and a soft shadow on the ground around it. No trunk, no bare branches, no roots and no side of a tree can be seen from there; it is not a ball and has no top or bottom."
      : "",
    things ? `Objects in the plan: ${things}.` : "",
    "Paint no living animal or monster anywhere, even if the words below name one: the spot stays empty ground.",
    `The look and the place: ${words}`,
  ]
    .filter(Boolean)
    .join(" ");
}

const FLOOR_LOOKS: Record<Floor, string> = {
  wood: "worn, uneven floorboards with scratches and stains", stone: "worn flagstones, cracked and uneven", cobble: "worn cobblestones with moss and puddles in the joints",
  earth: "trodden earth with stones and roots", grass: "tall uneven grass with wildflowers and bare patches", sand: "rippled sand with stones and driftwood", snow: "deep snow with drifts and trodden tracks",
};
// The dressing a place may be given freely: none of it is in a figure's way.
const DRESSING = {
  indoors: "Small things that belong in such a place lie on the furniture.",
  street: "Ivy, weeds and flower pots grow along the house walls. Of the houses only the roofs can be seen, weathered, with broken and mossy tiles, each filling its outline to the edge.",
  nature: "Crowns in many sizes and many greens overlap irregularly, from nearly black shade to sunlit gold. Ferns, mushrooms and fallen leaves cover the ground between them.",
  cave: "Rough, jagged rock with cracks and mineral veins surrounds the open ground.",
};

const ONE: Record<string, string> = { drawers: "chest of drawers", stairs: "staircase", rubble: "heap of rubble", sarcophagus: "stone sarcophagus" };
const MANY: Record<string, string> = {
  drawers: "chests of drawers", stairs: "staircases", rubble: "heaps of rubble", sarcophagus: "stone sarcophagi",
  bench: "benches", shelf: "shelves", bush: "bushes",
};

// The same order for a painter that reads the picture well and the words
// literally (Qwen Image 2.1, tried on 2027-01-02 on four places): it painted
// every wall, door and person a rule forbade, and a legend's colors as
// things. So only what is there is named, first what stands fixed, then what
// it is made of, and the light.
export function shownPlanPrompt(plan: PlacePlan, place: { name: string; layout: string; look: string; people: string }): string {
  const counts = new Map<string, number>();
  for (const thing of plan.things) {
    counts.set(thing.kind, (counts.get(thing.kind) ?? 0) + 1);
  }
  const named = [...counts].map(([kind, count]) => (count === 1 ? `1 ${ONE[kind] ?? kind.replace("-", " ")}` : `${count} ${MANY[kind] ?? `${kind.replace("-", " ")}s`}`));
  const fixed = [plan.setting === "street" ? "houses, street" : plan.setting === "nature" ? "open ground, edge of the wood" : plan.setting === "cave" ? "rock, open ground" : "walls, rooms", ...(plan.doors.length && plan.setting !== "nature" ? ["doors"] : []), ...(plan.water.length ? ["water"] : []), ...(named.length ? [plan.setting === "indoors" ? "furniture" : "large objects"] : [])].join(", ");
  const floors = [...new Set(plan.areas.map((area) => area.floor))];
  const ground = plan.setting === "street" ? [FLOOR_LOOKS.cobble] : floors.map((floor) => FLOOR_LOOKS[floor]);
  return [
    `Repaint this ground plan as a richly detailed, lived-in hand-painted fantasy battle map of ${place.name}, seen from directly above, orthographic, the camera looking straight down like an architect's plan.`,
    `The ${fixed} keep their exact position, size and direction.`,
    plan.setting === "nature" ? "" : doorWords(plan),
    `The place: ${place.layout}`,
    ground.length ? `The ground: ${ground.join("; ")}.` : "",
    named.length ? `On it stand ${named.join(", ")}.` : "",
    DRESSING[plan.setting],
    place.people ? `Small, seen from directly above: ${place.people}.` : "",
    `${place.look}. Bright, warm light on all of it, soft shadows, intricate texture.`,
  ]
    .filter(Boolean)
    .join(" ");
}

// How many doors there are and, in a single room, which wall each is in.
function doorWords(plan: PlacePlan): string {
  const count = plan.doors.length;
  if (!count) {
    return "";
  }
  const doors = `exactly ${count} ${count === 1 ? "door" : "doors"}`;
  if (plan.setting === "street") {
    return `The houses have ${doors}, at the small brown bars on the edge of the roofs.`;
  }
  if (plan.areas.length !== 1) {
    return `There ${count === 1 ? "is" : "are"} ${doors}, at the small brown bars; the rest of the walls is solid and unbroken.`;
  }
  const points = plan.areas[0].points;
  const [xs, ys] = [points.map((point) => point[0]), points.map((point) => point[1])];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const walls = new Map<string, number>();
  for (const [x, y] of plan.doors) {
    const [wall] = ([["top", Math.abs(y - top)], ["right", Math.abs(x - right)], ["bottom", Math.abs(y - bottom)], ["left", Math.abs(x - left)]] as Array<[string, number]>).sort((a, b) => a[1] - b[1])[0];
    walls.set(wall, (walls.get(wall) ?? 0) + 1);
  }
  const where = [...walls].map(([wall, many]) => `${many} in the ${wall} wall`).join(", ");
  return `The outer wall has ${doors}: ${where}; the rest of it is solid and unbroken.`;
}

// ---- where the painter put it ----

// How the plan lies on the picture that came back: the painter likes to
// enlarge a plan with much blank paper around it by a tenth. The plan's
// outlines are laid over the picture's own at every likely size and place,
// and the one that meets most of them wins. Null when even that meets few:
// the painter went its own way.
const LOOK_WIDTH = 384;
// What a painter that kept to the plan reached at least, and one left to
// paint freely did not, on the thirteen pictures of 2026-12-30.
const SURE = { indoors: 1.7, outside: 0.82 };

export function planOnPicture(plan: PlacePlan, picture: Pixels): Grid | null {
  const from = slopes(shrunk(drawPlan(plan, { bare: true })));
  // A plan that reaches the sheet's edge has nowhere to grow, and a hundred
  // roof tiles or leaves can pass for its outlines at another size.
  const loose = plan.setting === "indoors";
  const onto = slopes(shrunk(picture));
  const { width, height } = onto;
  const edges: Array<[number, number, number, number]> = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const [gx, gy] = [from.gx[y * width + x], from.gy[y * width + x]];
      const steep = Math.hypot(gx, gy);
      if (steep > 24 && (x * 7 + y * 13) % 3 === 0) edges.push([x - width / 2, y - height / 2, gx / steep, gy / steep]);
    }
  }
  const score = (scale: number, dx: number, dy: number, step: number) => {
    let sum = 0;
    for (let index = 0; index < edges.length; index += step) {
      const [ex, ey, nx, ny] = edges[index];
      const x = Math.round(ex * scale + width / 2 + dx);
      const y = Math.round(ey * scale + height / 2 + dy);
      if (x > 0 && y > 0 && x < width - 1 && y < height - 1) {
        sum += Math.abs(onto.gx[y * width + x] * nx + onto.gy[y * width + x] * ny);
      }
    }
    return (sum * step) / Math.max(1, edges.length);
  };
  const step = Math.max(1, Math.floor(edges.length / 500));
  let best = { scale: 1, dx: 0, dy: 0, score: score(1, 0, 0, step) };
  const [least, most, far] = loose ? [0.88, 1.24, 24] : [0.98, 1.02, 6];
  for (let scale = least; scale <= most; scale += 0.01) {
    for (let dy = -far; dy <= far; dy += 3) {
      for (let dx = -far; dx <= far; dx += 3) {
        const found = score(scale, dx, dy, step);
        if (found > best.score) best = { scale, dx, dy, score: found };
      }
    }
  }
  const rough = best;
  for (let scale = rough.scale - 0.01; scale <= rough.scale + 0.0101; scale += 0.0025) {
    for (let dy = rough.dy - 2; dy <= rough.dy + 2; dy += 1) {
      for (let dx = rough.dx - 2; dx <= rough.dx + 2; dx += 1) {
        const found = score(scale, dx, dy, 1);
        if (found > best.score) best = { scale, dx, dy, score: found };
      }
    }
  }
  if (best.score / steepness(onto) < (loose ? SURE.indoors : SURE.outside)) {
    return null;
  }
  const zoom = picture.width / width;
  const [squareWidth, squareHeight] = [(picture.width / PLAN_COLUMNS) * best.scale, (picture.height / PLAN_ROWS) * best.scale];
  return {
    x: picture.width / 2 + best.dx * zoom - (squareWidth * PLAN_COLUMNS) / 2,
    y: picture.height / 2 + best.dy * zoom - (squareHeight * PLAN_ROWS) / 2,
    squareWidth,
    squareHeight,
    columns: PLAN_COLUMNS,
    rows: PLAN_ROWS,
  };
}

// How much the light changes from spot to spot on the whole picture.
function steepness({ gx, gy }: { gx: Float32Array; gy: Float32Array }): number {
  let sum = 0;
  for (let index = 0; index < gx.length; index += 1) sum += Math.hypot(gx[index], gy[index]);
  return sum / gx.length || 1;
}

type Grey = { light: Float32Array; width: number; height: number };

function shrunk(picture: Pixels): Grey {
  const width = LOOK_WIDTH;
  const height = Math.round((LOOK_WIDTH * PLAN_ROWS) / PLAN_COLUMNS);
  const light = new Float32Array(width * height);
  const counts = new Uint32Array(width * height);
  for (let y = 0; y < picture.height; y += 1) {
    const row = Math.floor((y * height) / picture.height) * width;
    for (let x = 0; x < picture.width; x += 1) {
      const index = row + Math.floor((x * width) / picture.width);
      const at = (y * picture.width + x) * 4;
      light[index] += picture.data[at] * 0.4 + picture.data[at + 1] * 0.45 + picture.data[at + 2] * 0.15;
      counts[index] += 1;
    }
  }
  return { light: light.map((sum, index) => sum / Math.max(1, counts[index])), width, height };
}

// How the light changes across and down each spot, a little blurred, so an
// outline painted a hand's breadth off still counts.
function slopes({ light, width, height }: Grey) {
  const soft = blurred(blurred(light, width, height), width, height);
  const gx = new Float32Array(width * height);
  const gy = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = y * width + x;
      gx[at] = soft[at + 1] - soft[at - 1];
      gy[at] = soft[at + width] - soft[at - width];
    }
  }
  return { gx, gy, width, height };
}

function blurred(light: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(light);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = y * width + x;
      out[at] = (light[at] * 4 + (light[at - 1] + light[at + 1] + light[at - width] + light[at + width]) * 2 + light[at - width - 1] + light[at - width + 1] + light[at + width - 1] + light[at + width + 1]) / 16;
    }
  }
  return out;
}
