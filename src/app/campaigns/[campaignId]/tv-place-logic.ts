// Which place the TV shows (useToldPlace.ts). The scene moves on the server
// the moment the storyteller moves it, while the voice may still be reading
// what happened at the place before: with the party split up, the table
// looked at the second room for as long as it was told of the first. So the
// screen stays with the voice and turns as it does. Every wait has a limit
// (told-aloud-logic.ts), so a voice that never comes holds nothing up. Pure.

import { stepLimitMs, type TellingStep } from "@/app/campaigns/[campaignId]/told-aloud-logic";
import { PASSAGE_MAX_MS } from "@/app/campaigns/[campaignId]/outcome-hold-logic";
import { SILENT_MS } from "@/lib/dm/narration-speaker";

// A screen that reads aloud repeats itself (speakingReport.ts). One that has
// a passage and says nothing for this long has locked or closed, and will not
// say that it is over.
export const READER_LOST_MS = 2 * SILENT_MS;

// A GM passage this screen has not counted as told, oldest first, and the
// place it tells of ("" when the record has none).
export type Untold = { id: string; place: string; length: number; step: TellingStep };

export type PlaceInput = {
  // The place on the screen now, "" when there is none yet.
  shown: string;
  // Where the scene stands on the server.
  current: string;
  // Whether the place shown is still on the map.
  known: boolean;
  untold: readonly Untold[];
  // The passage the voice is at, by the word of the screen that reads it
  // (speakingReport.ts), "" before any. "heard" does not say so: a screen
  // calls a passage that from the moment it takes it into its line.
  reading: string;
  // The GM is at work on a passage that a voice will read. Not while it
  // waits on dice: those are thrown where the scene is now.
  writing: boolean;
};

export type PlaceStep = {
  place: string;
  // A passage from before the scene moved is still to be heard out: what the
  // new place brings (its fight, its title) waits.
  held: boolean;
  // The passages to count as told already: the voice is past them.
  passed: string[];
  // What the screen waits on, a passage by id or (null) one still being
  // written, and how long it may. Null when nothing.
  wait: { id: string | null; step: TellingStep | null; ms: number } | null;
};

export function placeStep({ shown, current, known, untold, reading, writing }: PlaceInput): PlaceStep {
  const settled = { place: current, held: false, passed: [], wait: null };
  if (!shown || !known || !current) {
    return settled;
  }
  const at = untold.findIndex((passage) => passage.id === reading);
  const passed = untold.slice(0, Math.max(0, at)).map((passage) => passage.id);
  // Only the first in line is waited on: the next has its audio long before
  // its turn, and would run out of time while this one is read.
  const front = untold[Math.max(0, at)];
  if (front) {
    const place = (at >= 0 && front.place) || shown;
    const ms = at < 0 && front.step === "heard" ? READER_LOST_MS : stepLimitMs(at < 0 ? front.step : "heard", front.length);
    return { place, held: front.place !== "" && front.place !== current, passed, wait: { id: front.id, step: front.step, ms } };
  }
  return writing && shown !== current ? { place: shown, held: false, passed, wait: { id: null, step: null, ms: PASSAGE_MAX_MS } } : settled;
}
