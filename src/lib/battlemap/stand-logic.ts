// Where the story has everyone as a fight opens, on the squares of its board.
//
// A fight opened with the party just inside some door and the enemies near
// them, whatever had been told: the heroes who had ducked behind the bar and
// the men who came in by the front door all stood in a knot at the stairs
// (reported from play on 2026-12-30). The storyteller now says it with the
// call that starts the fight ("Mira behind counter", "enemies at entrance"),
// and the board says where its counter, its doors and its stairs are.
//
// Pure, for scripts/test-stand-logic.mjs.
import { TERRAIN, tileIndex } from "@/lib/battlemap/types";
import { largestGround } from "@/lib/battlemap/place-board-logic";
import { namesPattern, words } from "@/lib/language/text-logic";

type XY = { x: number; y: number };
type Ground = { terrain: string; width: number; height: number };

// A thing on the board one can stand at. `outer`: a door that leads off it.
export type Landmark = { label: string; tiles: XY[]; outer?: boolean };
export type Stander = { id: string; name: string; side: "party" | "enemies"; at: XY };
type Relation = "behind" | "at" | "front";
type Stand = { who: Stander[]; relation: Relation; target: string; said: string };

// What a thing may be called, by one key; German beside English, because a
// storyteller telling in German now and then answers in it.
const THINGS: Array<[RegExp, string]> = [
  [/\bcounter\b|\bbar\b|tresen|theke/iu, "counter"],
  [/\bstair\w*|\bsteps\b|treppe/iu, "stairs"],
  [/\bdoor\w*|\bentrance\b|\bentry\w*|\bthreshold\b|\bgate\b|\bexit\b|tür|eingang|ausgang/iu, "door"],
  [/\bfire\s?place\b|\bhearth\b|kamin/iu, "fireplace"],
  [/table\b|tisch/iu, "table"],
  [/\bbarrels?\b|\bcasks?\b|fass|fässer/iu, "barrel"],
  [/\bcrates?\b|kiste/iu, "crate"],
  [/\bbench(?:es)?\b|\bpews?\b/iu, "bench"],
  [/\bshel(?:f|ves)\b|\bbookcases?\b|regal/iu, "shelf"],
  [/\bpillars?\b|\bcolumns?\b|säule/iu, "pillar"],
  [/\bcarts?\b|\bwagons?\b|karren|wagen/iu, "cart"],
  [/\bsarcophag\w*|\btombs?\b|\bcoffins?\b/iu, "sarcophagus"],
  [/\bwell\b|brunnen/iu, "well"],
];
export function thingKey(word: string): string {
  return THINGS.find(([pattern]) => pattern.test(word))?.[1] ?? word.trim().toLowerCase().replace(/^(?:the|an?|der|die|das|dem|den)\s+/, "");
}

const PLACING = /^(.*?)\s+(behind|hinter|in front of|vor|at|by|near|beside|on|in|an|am|bei|neben|auf)\s+(.+)$/iu;
const relationOf = (word: string): Relation => (/^(?:behind|hinter)$/iu.test(word) ? "behind" : /^(?:in front of|vor)$/iu.test(word) ? "front" : "at");
const PARTY = /\b(?:party|heroes|everyone|gruppe|helden)\b/iu;
const ENEMIES = /\b(?:enem(?:y|ies)|foes?|attackers?|gegner|feinde|angreifer)\b/iu;

// Every line that names somebody in the fight and a place. A later one
// overrules an earlier one, and a name overrules its whole side.
function readStands(lines: readonly string[], people: readonly Stander[]): Stand[] {
  const named = new Map<string, Stand>();
  const sided = new Map<string, Stand>();
  for (const line of lines) {
    const read = PLACING.exec(line.trim());
    if (!read) {
      continue;
    }
    const [, who, placing, target] = read;
    const own = people.filter((person) => namesPattern([person.name, words(person.name)[0] ?? person.name], "iu").test(who));
    // "goblins" is every Goblin there is.
    const kind = own.length ? own : people.filter((person) => person.side === "enemies" && textStem(who) !== "" && textStem(person.name) === textStem(who));
    const side = kind.length ? null : PARTY.test(who) ? "party" : ENEMIES.test(who) ? "enemies" : null;
    const stand = { relation: relationOf(placing), target, said: line.trim() };
    for (const person of kind.length ? kind : people.filter((entry) => entry.side === side)) {
      (kind.length ? named : sided).set(person.id, { ...stand, who: [person] });
    }
  }
  const all = people.flatMap((person) => named.get(person.id) ?? sided.get(person.id) ?? []);
  return [...new Set(all.map((stand) => stand.said))].map((said) => {
    const same = all.filter((stand) => stand.said === said);
    return { ...same[0], who: same.flatMap((stand) => stand.who) };
  });
}
const textStem = (name: string) => name.toLowerCase().replace(/^the\s+/, "").replace(/\s*\d+$/, "").replace(/s$/, "").trim();

const STANDABLE = new Set<string>([TERRAIN.floor, TERRAIN.difficult]);
const WALKED = new Set<string>([TERRAIN.floor, TERRAIN.difficult, TERRAIN.door, TERRAIN.water]);

// The ground behind a bar is walled in by it on a board that shows no flap:
// whoever stood there could never leave. The end of the bar is made one to
// squeeze past. Only a strip that small; a fenced field stays fenced.
const POCKET_MAX = 14;
export function withWayBehind<G extends Ground>(ground: G): G {
  const { width, height } = ground;
  const tiles = [...ground.terrain];
  const around = (index: number) => {
    const x = index % width;
    return [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width].filter((next) => next >= 0 && next < width * height);
  };
  const seen = new Set<number>();
  for (let from = 0; from < tiles.length; from += 1) {
    const main = seen.has(from) || !WALKED.has(tiles[from]) ? null : largestGround(tiles, width, height);
    if (!main || main.has(from)) {
      continue;
    }
    const pocket = new Set([from]);
    for (const index of pocket) {
      seen.add(index);
      around(index).filter((next) => WALKED.has(tiles[next])).forEach((next) => pocket.add(next));
    }
    if (pocket.size > POCKET_MAX) {
      continue;
    }
    const low = new Set([...pocket].flatMap(around).filter((index) => tiles[index] === TERRAIN.lowwall && around(index).some((next) => main.has(next))));
    const neighbours = (index: number) => around(index).filter((next) => tiles[next] === TERRAIN.lowwall).length;
    const [end] = [...low].sort((a, b) => neighbours(a) - neighbours(b) || a - b);
    if (end !== undefined) {
      tiles[end] = TERRAIN.difficult;
    }
  }
  return { ...ground, terrain: tiles.join("") };
}

// The doors on a board, those that lead off it first and the one nearest its
// edge before the others.
export function doorsOf({ terrain, width, height }: Ground): Landmark[] {
  const walked = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && WALKED.has(terrain[tileIndex(width, x, y)]);
  const edge = ({ x, y }: XY) => Math.min(x, y, width - 1 - x, height - 1 - y);
  return [...terrain]
    .flatMap((ch, index) => (ch === TERRAIN.door ? [{ x: index % width, y: Math.floor(index / width) }] : []))
    .map((spot) => ({ spot, outer: !(walked(spot.x - 1, spot.y) && walked(spot.x + 1, spot.y)) && !(walked(spot.x, spot.y - 1) && walked(spot.x, spot.y + 1)) }))
    .sort((a, b) => Number(b.outer) - Number(a.outer) || edge(a.spot) - edge(b.spot))
    .map(({ spot, outer }) => ({ label: "door", tiles: [spot], outer }));
}

// What a board can say of itself: its doors, what was kept with it, and,
// where nobody named one, the longest waist-high thing as its counter.
export function landmarksOf(ground: Ground, kept: ReadonlyArray<{ label: string; tiles: XY[] }>, indoors: boolean): Landmark[] {
  const { terrain, width, height } = ground;
  const known = kept
    .map(({ label, tiles }) => ({ label: thingKey(label), tiles: tiles.filter((tile) => tile.x >= 0 && tile.y >= 0 && tile.x < width && tile.y < height) }))
    .filter((mark) => mark.tiles.length && mark.label !== "door");
  const marks: Landmark[] = [...doorsOf(ground), ...known];
  if (indoors && !known.some((mark) => mark.label === "counter")) {
    let best: XY[] = [];
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      for (let index = 0; index < terrain.length; index += 1) {
        const run: XY[] = [];
        for (let [x, y] = [index % width, Math.floor(index / width)]; x < width && y < height && terrain[tileIndex(width, x, y)] === TERRAIN.lowwall; x += dx, y += dy) {
          run.push({ x, y });
        }
        best = run.length > best.length ? run : best;
      }
    }
    if (best.length >= 2) {
      marks.push({ label: "counter", tiles: best });
    }
  }
  return marks;
}

const COMPASS: Array<[RegExp, (tile: XY, ground: Ground) => number]> = [
  [/\bnorth|\bnord|\bnörd/iu, (tile) => tile.y],
  [/\bsouth|\bsüd/iu, (tile, ground) => ground.height - tile.y],
  [/\bwest/iu, (tile) => tile.x],
  [/\beast|\bost|\böst/iu, (tile, ground) => ground.width - tile.x],
];

function landmarkFor(target: string, marks: readonly Landmark[], ground: Ground): Landmark | null {
  const key = thingKey(target);
  const same = marks.filter((mark) => mark.label === key);
  const toward = COMPASS.filter(([pattern]) => pattern.test(target));
  const how = (mark: Landmark) => toward.reduce((sum, [, measure]) => sum + measure(mark.tiles[0], ground), 0);
  return (toward.length ? [...same].sort((a, b) => how(a) - how(b)) : same)[0] ?? null;
}

const gap = (tiles: readonly XY[], spot: XY) => Math.min(...tiles.map((tile) => Math.hypot(tile.x - spot.x, tile.y - spot.y)));

// The two sides of a counter, the keeper's first: the one with less room
// before the next wall.
function sidesOf(mark: Landmark, { terrain, width, height }: Ground): [XY[], XY[]] {
  const rows = new Set(mark.tiles.map((tile) => tile.y)).size;
  const columns = new Set(mark.tiles.map((tile) => tile.x)).size;
  const [dx, dy] = columns >= rows ? [0, 1] : [1, 0];
  const own = new Set(mark.tiles.map((tile) => tileIndex(width, tile.x, tile.y)));
  const side = (sign: number) => {
    const reach = mark.tiles.map((tile) => {
      const run: XY[] = [];
      for (let [x, y] = [tile.x + dx * sign, tile.y + dy * sign]; run.length < 6 && x >= 0 && y >= 0 && x < width && y < height; x += dx * sign, y += dy * sign) {
        const index = tileIndex(width, x, y);
        if (own.has(index) || !WALKED.has(terrain[index])) break;
        run.push({ x, y });
      }
      return run;
    });
    return reach.flat();
  };
  const [one, other] = [side(-1), side(1)];
  return one.length <= other.length ? [one, other] : [other, one];
}

export type Stood = { spots: Map<string, XY>; lines: string[]; unknown: string[] };

// The square everyone opens on. `apart`: how far the sides stand from each
// other, in squares, where the story placed only one of them. Nobody stands
// on a square somebody else holds or one the rest of the board cannot reach.
export function standAsTold(told: readonly string[], ground: Ground, marks: readonly Landmark[], people: readonly Stander[], apart: number): Stood {
  const { terrain, width, height } = ground;
  const spots = new Map<string, XY>();
  const [lines, unknown]: [string[], string[]] = [[], []];
  const reached = largestGround(terrain, width, height);
  const open = [...reached].filter((index) => STANDABLE.has(terrain[index])).map((index) => ({ x: index % width, y: Math.floor(index / width), slow: terrain[index] === TERRAIN.difficult ? 1.5 : 0 }));
  const free = () => {
    const held = new Set([...spots.values()].map((spot) => tileIndex(width, spot.x, spot.y)));
    return open.filter((spot) => !held.has(tileIndex(width, spot.x, spot.y)));
  };
  const put = (person: Stander, from: ReadonlyArray<XY & { slow: number }>, cost: (spot: XY) => number) => {
    const [best] = [...from].map((spot) => ({ spot, cost: cost(spot) + spot.slow })).sort((a, b) => a.cost - b.cost || a.spot.y - b.spot.y || a.spot.x - b.spot.x);
    if (best) {
      spots.set(person.id, { x: best.spot.x, y: best.spot.y });
    }
  };
  for (const stand of readStands(told, people)) {
    const mark = landmarkFor(stand.target, marks, ground);
    if (!mark) {
      unknown.push(stand.said);
      continue;
    }
    const blocks = mark.tiles.some((tile) => !WALKED.has(terrain[tileIndex(width, tile.x, tile.y)]));
    const [back, front] = blocks && stand.relation !== "at" ? sidesOf(mark, ground) : [[], []];
    const side = new Set((stand.relation === "behind" ? back : front).map((tile) => tileIndex(width, tile.x, tile.y)));
    let there = 0;
    for (const person of stand.who) {
      const onSide = free().filter((spot) => side.has(tileIndex(width, spot.x, spot.y)));
      there += onSide.length || !side.size ? 1 : 0;
      put(person, onSide.length ? onSide : free(), (spot) => gap(mark.tiles, spot));
    }
    const how = stand.relation === "behind" && (!side.size || !there) ? "by (there is no room behind it)" : stand.relation === "behind" ? "behind" : stand.relation === "front" ? "in front of" : "at";
    lines.push(`${stand.who.map((person) => `${person.name} (${spots.get(person.id)?.x},${spots.get(person.id)?.y})`).join(", ")} ${how} the ${mark.label}`);
  }
  if (!spots.size) {
    return { spots, lines, unknown };
  }
  // The rest: beside those of their side the story placed, or, where it
  // placed only the other side, that far from it.
  for (const side of ["party", "enemies"] as const) {
    const mine = people.filter((person) => person.side === side);
    for (const person of mine.filter((entry) => !spots.has(entry.id))) {
      const mates = mine.flatMap((entry) => spots.get(entry.id) ?? []);
      const foes = people.filter((entry) => entry.side !== side).flatMap((entry) => spots.get(entry.id) ?? []);
      put(person, free(), (spot) =>
        mates.length
          ? gap(mates, spot) + (foes.length && gap(foes, spot) < 2 ? 4 : 0)
          : Math.abs(gap(foes, spot) - apart) * 10 + Math.hypot(spot.x - person.at.x, spot.y - person.at.y) / 10,
      );
    }
  }
  return { spots, lines, unknown };
}

// What the board holds, for a storyteller who did not say where anybody
// stands or named what is not there.
export function landmarksLine(marks: readonly Landmark[], ground: Ground): string {
  const seen = new Map<string, string>();
  for (const mark of marks) {
    if (!seen.has(mark.label) && seen.size < 6) {
      const [tile] = mark.tiles;
      const [behind] = mark.label === "counter" ? sidesOf(mark, ground)[0].filter((spot) => STANDABLE.has(ground.terrain[tileIndex(ground.width, spot.x, spot.y)])) : [];
      seen.set(mark.label, `${mark.label} (${tile.x},${tile.y})${behind ? `, behind it (${behind.x},${behind.y})` : ""}`);
    }
  }
  return [...seen.values()].join("; ");
}
