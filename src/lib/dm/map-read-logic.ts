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

import { z } from "zod";
import { replyJsonObject } from "../reply-json-logic.ts";
import { stripReasoningArtifacts } from "../story-prompt.ts";

export type MapReading =
  | { map: "keep" }
  // They stand in the dark: there is nothing to map.
  | { map: "none" }
  // One lasting thing about the place is different: the picture is edited.
  | { map: "change"; change: string }
  // The picture shows another space, or there is none yet: painted new.
  | { map: "draw"; layout: string; people: string };

// The readings that ask for a picture.
export type MapOrder = Extract<MapReading, { map: "change" | "draw" }>;

// What a render was asked to do, waiting for its turn on the media queue.
export type MapPlan = { layout?: string; people?: string; changes: string[] };

export const MAP_READ_START = "You keep the painted top-down map of a tabletop RPG scene true to the story";

function systemPrompt(people: boolean): string {
  return `${MAP_READ_START}. You get the place on record, what the map shows now, and the passage the players were just told, in any language. The place on record may have just got a new name while the map in front of the players already shows it: judge the space itself, not the name. Compare the end of the passage with the map and answer with exactly one JSON object and nothing else: {"map":"keep"|"change"|"draw"|"none","change":"...","layout":"..."${people ? ',"people":"..."' : ""}}.
map:
- "keep": the characters are still in the space the map shows and nothing lasting about it changed. This is the usual answer. Talk, movement within that space, people coming and going, mood, light, sounds, small objects and details the map merely left out are all "keep". So is anything you are unsure of.
- "change": they are still in the space the map shows, and the passage changed something fixed in it that is visible from above: a closed door now stands open, a wall is broken through, a table is overturned, a bridge has fallen, a fire has burned a corner out.
- "draw": the characters now stand in a space the map does not show (they went in from outside, out from inside, into another room, floor, street or area that is not on it), or there is no map yet and they can see where they are. Only when they are really there now, never for a place they only see, plan or talk about.
- "none": they are in another space than the map shows, or there is no map, and it is too dark for them to see where they are.
change: for "change", one or two English sentences saying exactly what is different and where on the map it is. Otherwise "".
layout: for "draw", 2 to 5 English sentences describing the space the characters are in now, as seen from straight above: its shape, exits, furniture and landmarks, and where they lie. Take the passage first and fill the rest from the record; where they disagree the passage is right. Use the record only if it is about this same space. Never name anything the passage treats as hidden, secret or unnoticed. Otherwise "".${
    people
      ? '\npeople: for "draw", in English, who the passage shows openly in sight there, how many and where, without the player characters. "" for nobody, and otherwise.'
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

export function mapReadMessages(input: {
  name: string;
  layout: string;
  // The words the map was painted from, "" while there is none.
  shown: string;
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
        input.shown ? `The map now shows: ${shownWords(input.shown)}` : "There is no map yet.",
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
const replySchema = z.object({ map: z.enum(["keep", "change", "draw", "none"]), change: text(400), layout: text(1500), people: text(400) });

// The reader's answer, or null when it is not one: a change or a new map
// that does not say what to paint is no answer either.
export function parseMapReading(reply: string): MapReading | null {
  const parsed = replySchema.safeParse(replyJsonObject(stripReasoningArtifacts(reply)));
  if (!parsed.success) {
    return null;
  }
  const { map, change, layout, people } = parsed.data;
  if (map === "change") {
    return change ? { map, change } : null;
  }
  if (map === "draw") {
    return layout ? { map, layout, people } : null;
  }
  return { map };
}

// What the media queue still owes a place, with one more reading. A newer
// render takes a waiting one's place in the queue, so a change that waits is
// carried along rather than lost; a new picture leaves the old one's changes
// behind.
export function plannedWith(plan: MapPlan | undefined, reading: MapOrder): MapPlan {
  return reading.map === "draw"
    ? { layout: reading.layout, people: reading.people, changes: [] }
    : { ...plan, changes: [...(plan?.changes ?? []), reading.change] };
}

// What the map will show once everything asked for is painted.
export function shownAfter(painted: string, plan: MapPlan | undefined): string {
  return withChanges(plan?.layout ?? painted, plan?.changes ?? []);
}

const CHANGED = "Changed since: ";

export function withChanges(words: string, changes: readonly string[]): string {
  return [words, ...changes.map((change) => `${CHANGED}${change}`)].filter(Boolean).join(" ");
}

export function mapChangePrompt(changes: readonly string[]): string {
  return `Keep this exact top-down map: the same view from directly above, framing, walls, rooms, furniture, colors and drawing style. Nothing else in it moves, appears or disappears, and no text or lettering is added. Change only this: ${changes.join(" ")}`;
}
