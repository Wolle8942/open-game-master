// What a place's painted map should show once a turn has been told: the
// question to the reader and the one reading of its answer. Pure, so
// scripts/test-map-read.mjs loads it directly. The rim is map-read.ts.
//
// The map used to be painted from the layout the narrator sent with its
// move_party, before it had written a word of the scene, so the picture and
// the telling disagreed. Every later change to the layout painted a whole new
// picture, so a door that opened moved the walls. And a scene that went
// indoors with no location call kept the picture of the front door for as
// long as the narrator forgot to say so (all three reported from play on
// 2026-12-26).
//
// Then every room the party walked into was a new picture that took the last
// one's place, and walking back painted that one again too (reported from
// play on 2026-12-27). So a floor is one map with blank paper around it that
// the next rooms are added to, and every map painted is kept and shown again
// when the story returns there.

import { z } from "zod";
import { replyJsonObject } from "../reply-json-logic.ts";
import { containsPhrase } from "../language/text-logic.ts";
import { MAP_MARGIN, MAP_NO_TEXT } from "../art-direction.ts";
import { stripReasoningArtifacts } from "../story-prompt.ts";

export type MapReading =
  | { map: "keep" }
  // They stand in the dark: there is nothing to map.
  | { map: "none" }
  // One lasting thing about the place is different: the picture is edited.
  | { map: "change"; change: string }
  // They stepped into an adjoining room the map leaves blank paper for: it is
  // added there. `layout` is that room alone, for a picture that has no place
  // for it after all.
  | { map: "add"; change: string; layout: string; people: string; moved: string }
  // They are where another map already painted shows, by its number.
  | { map: "other"; which: number; moved: string }
  // No map shows the space, or there is none yet: painted new. `inside`: a
  // building or a dungeon, whose next rooms want blank paper.
  | { map: "draw"; layout: string; people: string; inside: boolean; moved: string };

// The readings that ask for a picture.
export type MapOrder = Extract<MapReading, { map: "change" | "add" | "draw" }>;

// What a render was asked to do, waiting for its turn on the media queue.
export type MapPlan = {
  layout?: string;
  people?: string;
  inside?: boolean;
  changes: string[];
  // What to paint when an added room does not fit on the picture.
  instead?: { layout: string; people: string };
};

export const MAP_READ_START = "You keep the painted top-down map of a tabletop RPG scene true to the story";

function systemPrompt(people: boolean): string {
  return `${MAP_READ_START}. A map is painted once and then stays: the players know it. You get the place on record, what the map in front of the players shows, the other maps already painted, and the passage the players were just told, in any language. The place on record may have just got a new name while the map in front of the players already shows it: judge the space itself, not the name. A spot or thing people stand at (a well, a counter, a catwalk, an archway) is part of the space around it, even if the place on record is named for it or a map does not mention it; only the inside of it, once they have gone in or down, is a space of its own. Work out where the characters stand at the end of the passage and answer with exactly one JSON object and nothing else: {"map":"keep"|"change"|"add"|"other"|"draw"|"none","moved":"...","which":0,"inside":true|false,"change":"...","layout":"..."${people ? ',"people":"..."' : ""}}.
map, the first of these that fits:
- "keep": the characters are in a space the map in front of the players shows, any room or corner of it, and nothing lasting about it changed. This is the usual answer. Talk, movement within what the map shows, people coming and going, mood, light, sounds, small objects, and details the map left out or shows differently from the passage are all "keep". So is anything you are unsure of.
  The inside of a building on an outdoor map is not a space that map shows, even if it is drawn there: once they have gone in, it is "other" or "draw".
- "change": they are in a space that map shows, and the passage changed something fixed in it that is visible from above: a closed door now stands open, a wall is broken through, a table is overturned, a bridge has fallen, a fire has burned a corner out.
- "other": they went to a space that one of the other maps shows. which is its number. Look through all of them before you answer "add" or "draw".
- "add": they went into a room or passage on the same floor of the same building or dungeon, no map shows it, and the map in front of the players is marked as having blank paper left.
- "draw": they went to a space no map shows and "add" does not fit (outdoors, another building, another floor), or there is no map yet and they can see where they are. Never because a map differs from the passage.
- "none": they are in a space no map shows and it is too dark for them to see where they are.
Only a space they are really in now counts, never one they only see, plan or talk about.
moved: for "add", "other" and "draw", the words of the passage, copied exactly, that tell them going there or being there now. Otherwise "".
inside: for "draw", true when the space is a room or passage of a building, ship, cellar or dungeon, false outdoors.
change: for "change", one or two English sentences saying exactly what is different and where on the map it is. For "add", one or two English sentences saying what room to add, on which side of what the map shows, joined by which door, and what stands in it. Otherwise "".
layout: for "draw" and "add", 2 to 5 English sentences describing the space the characters are in now, as seen from straight above: its shape, exits, furniture and landmarks, and where they lie. Take the passage first and fill the rest from the record; where they disagree the passage is right. Use the record only if it is about this same space. For "draw" inside, name the adjoining rooms the characters have already seen or been in as well. Never name anything the passage treats as hidden, secret or unnoticed. Otherwise "".${
    people
      ? '\npeople: for "draw" and "add", in English, who the passage shows openly in sight there, how many and where, without the player characters. "" for nobody, and otherwise.'
      : ""
  }`;
}

const PASSAGE_MAX = 6000;
const SHOWN_BASE = 2400;
const SHOWN_TAIL = 1200;

// A map changed many times carries every change behind its first words: both
// ends are kept, the first picture and what is newest about it.
function shownWords(text: string): string {
  return text.length <= SHOWN_BASE + SHOWN_TAIL ? text : `${text.slice(0, SHOWN_BASE)} … ${text.slice(-SHOWN_TAIL)}`;
}

// What a map is of, without the words about how it is drawn.
function subject(words: string): string {
  const at = words.indexOf(MAP_NO_TEXT);
  return at < 0 ? words : words.slice(at + MAP_NO_TEXT.length).replace(/^[\s,]+/, "");
}

const ADDED = "Added beside it: ";
// Past these the sheet is full and the next room gets a sheet of its own.
const ADDED_MAX = 4;

export function hasBlankPaper(words: string): boolean {
  return words.includes(MAP_MARGIN) && words.split(ADDED).length - 1 < ADDED_MAX;
}

export const OTHER_MAPS_MAX = 8;
const OTHER_WORDS = 420;

export function mapReadMessages(input: {
  name: string;
  layout: string;
  // The words the map was painted from, "" while there is none.
  shown: string;
  // The other maps the table has, by the place that holds each.
  others: ReadonlyArray<{ name: string; shown: string }>;
  narration: string;
  // The table's maps show people (map-people.ts).
  people: boolean;
}) {
  // Roll cards and other markup are the transcript's, not the story's. The
  // end of a long passage is where the party now stands.
  const told = input.narration.replace(/\[[a-z]+:[^\]]*\]/gi, "").trim().slice(-PASSAGE_MAX);
  return [
    { role: "system" as const, content: systemPrompt(input.people) },
    {
      role: "user" as const,
      content: [
        `Place on record: ${input.name}`,
        `Layout on record: ${input.layout.trim() || "none"}`,
        input.shown
          ? `The map in front of the players shows: ${shownWords(subject(input.shown))}\n(${hasBlankPaper(input.shown) ? "It has blank paper left around it for adjoining rooms." : "It has no blank paper left."})`
          : "There is no map in front of the players yet.",
        input.others.length
          ? `Other maps already painted:\n${input.others.map((map, index) => `${index + 1}. ${map.name}: ${inShort(subject(map.shown))}`).join("\n")}`
          : "Other maps already painted: none",
        `Passage:\n${told}`,
      ].join("\n\n"),
    },
  ];
}

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim().slice(0, max));
const replySchema = z.object({
  map: z.enum(["keep", "change", "add", "other", "draw", "none"]),
  which: z.coerce.number().int().nullish().catch(null),
  inside: z.boolean().nullish().catch(null),
  moved: text(400),
  change: text(400),
  layout: text(1500),
  people: text(400),
});

// The reader's answer, or null when it is not one: a change or a new map
// that does not say what to paint is no answer either.
export function parseMapReading(reply: string): MapReading | null {
  const parsed = replySchema.safeParse(replyJsonObject(stripReasoningArtifacts(reply)));
  if (!parsed.success) {
    return null;
  }
  const { map, which, inside, moved, change, layout, people } = parsed.data;
  if (map === "change") {
    return change ? { map, change } : null;
  }
  if (map === "add") {
    return change && layout ? { map, change, layout, people, moved } : null;
  }
  if (map === "other") {
    return which && which > 0 ? { map, which, moved } : null;
  }
  if (map === "draw") {
    return layout ? { map, layout, people, inside: inside === true, moved } : null;
  }
  return { map };
}

// A picture the table knows is only left on the passage's own words that the
// party went somewhere. Quotation marks and line breaks come back changed.
export function toldInPassage(narration: string, moved: string): boolean {
  return containsPhrase(narration, moved);
}

// ---- a second look, at the picture itself ----
//
// The reader above goes by the words a map was painted from, and a painter
// shows more than its words: a garden "with a cottage at its south end" had
// the cottage drawn open, hearth, table and bed in sight. The party went in,
// the words said another building, and the cottage was painted a second time
// with its bed on the other side (reported from play on 2026-12-31). So before
// a space gets a picture of its own, the maps at hand are looked at. A room
// already on an indoor map stays there. A building on an outdoor map gets its
// own, where the table can see it large, built as it was drawn small.

export type MapLook = { drawn: boolean; outdoors: boolean; where: string; outside: string };

export function mapLookPrompt(space: { name: string; layout: string }): string {
  return `The picture is a painted top-down map from a tabletop RPG. The characters are now in this space: ${space.name}. ${space.layout}
Is the inside of that very space already drawn on the picture, so that they could stand in it there? A room counts when its floor and furniture can be seen from above, however small it is and even if its furniture differs from the description. A closed roof, a door or a wall with nothing visible behind it does not count, and neither does another room that is not this one. When you cannot tell, it is not drawn.
Answer with exactly one JSON object and nothing else: {"drawn":true|false,"outdoors":true|false,"where":"...","outside":"..."}.
outdoors: true when the picture as a whole shows open ground (a garden, yard, street, wood) on which buildings stand, false when it is a plan of rooms, passages or caves.
where: when drawn, 2 to 5 English sentences on that space exactly as drawn, up being north: its shape (round, square, corners cut off), the wall each door and window is in, and on which side each piece of furniture stands. Only what is inside it, nothing of what lies around it. Otherwise "".
outside: when not drawn but the picture shows its building from outside, one English sentence with the building's shape and the side its door is on. Otherwise "".`;
}

const lookSchema = z.object({ drawn: z.boolean(), outdoors: z.boolean().catch(false), where: text(900), outside: text(300) });

export function parseMapLook(reply: string): MapLook | null {
  const parsed = lookSchema.safeParse(replyJsonObject(stripReasoningArtifacts(reply)));
  return parsed.success && (!parsed.data.drawn || parsed.data.where) ? parsed.data : null;
}

const SEEN_INSIDE = "Drawn open on it as well: ";

// The map's words with the space found on it, so the next read knows it.
export function withSpaceSeen(words: string, where: string): string {
  return [words, `${SEEN_INSIDE}${where}`].filter(Boolean).join(" ");
}

// The first words of a map that is not in front, and the spaces found on it.
function inShort(words: string): string {
  const at = words.indexOf(SEEN_INSIDE);
  return at < 0 ? words.slice(0, OTHER_WORDS) : `${words.slice(0, Math.min(at, OTHER_WORDS))} … ${words.slice(at, at + OTHER_WORDS)}`;
}

// A space to be painted by itself, true to what the map around it shows: the
// room as it is drawn there, or its building from outside. What was drawn
// comes first and wins, since the table has seen it.
export function trueToMap<T extends MapOrder>(reading: T, look: Pick<MapLook, "where" | "outside">): T {
  if (!("layout" in reading)) {
    return reading;
  }
  if (look.where) {
    return { ...reading, layout: `The players have already seen this room drawn small on another map, and it has to match: ${look.where} Shape, doors and furniture stand on exactly those sides. What follows only adds to that, and where it disagrees it is wrong: ${reading.layout}` };
  }
  return look.outside ? { ...reading, layout: `${reading.layout} Seen from outside: ${look.outside}` } : reading;
}

// What the media queue still owes a place, with one more reading. A newer
// render takes a waiting one's place in the queue, so a change that waits is
// carried along rather than lost; a new picture leaves the old one's changes
// behind.
export function plannedWith(plan: MapPlan | undefined, reading: MapOrder): MapPlan {
  if (reading.map === "draw") {
    return { layout: reading.layout, people: reading.people, inside: reading.inside, changes: [] };
  }
  if (reading.map === "add") {
    return { ...plan, changes: [...(plan?.changes ?? []), `${ADDED}${reading.change}`], instead: { layout: reading.layout, people: reading.people } };
  }
  return { ...plan, changes: [...(plan?.changes ?? []), reading.change] };
}

// What the map will show once everything asked for is painted.
export function shownAfter(painted: string, plan: MapPlan | undefined): string {
  return withChanges(plan?.layout ? `${plan.inside ? `${MAP_MARGIN}, ` : ""}${MAP_NO_TEXT}, ${plan.layout}` : painted, plan?.changes ?? []);
}

const CHANGED = "Changed since: ";

export function withChanges(words: string, changes: readonly string[]): string {
  return [words, ...changes.map((change) => `${CHANGED}${change}`)].filter(Boolean).join(" ");
}

export function mapChangePrompt(changes: readonly string[]): string {
  const added = changes.filter((change) => change.startsWith(ADDED)).map((change) => change.slice(ADDED.length));
  const altered = changes.filter((change) => !change.startsWith(ADDED));
  return [
    "Keep this exact top-down map: the same view from directly above, framing, scale, walls, rooms, furniture, colors and drawing style. Nothing already in it moves, appears or disappears, and no text or lettering is added.",
    altered.length ? `Change only this: ${altered.join(" ")}` : "",
    added.length ? `Draw this on the blank paper beside the rooms, joined to them, at the same scale and in the same style, and leave the rest of the paper blank: ${added.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
