// Who stands around the party on the TV's place view (TvPlace.tsx): the
// people of the Cast who are at the place now and whom the story has shown
// there, as pure rules. The room reads that screen while it plays, so the
// roster alone is never enough: a person the GM has moved here to lie in
// wait is "here" on the record long before anyone sees them. What the story
// has told since the party arrived is what puts a face on the screen.
//
// scene-people.ts reads the rows; scripts/test-scene-people.mjs drives this.

import { containsPhrase, textKey } from "@/lib/language/text-logic";
import { onlyHeard } from "@/lib/dm/distant-voice-logic";
import { showsExit } from "@/lib/dm/scene-exit-logic";

// One GM passage, newest last. `lines` are its quoted lines by the Cast
// member who speaks them.
export type ToldPassage = {
  id: string;
  seq: number;
  content: string;
  lines: ReadonlyArray<{ npcId: string; line: string }>;
};

export type Candidate = {
  id: string;
  name: string;
  aliases: readonly string[];
  portraitUrl: string;
  location: string;
  // The party has met them, heard them speak or fought them. One only
  // talked about has not been seen by anybody.
  seen: boolean;
  dead: boolean;
  // Goes where the party goes (npc-state-logic.ts partyFollowers).
  follows: boolean;
  // They go along on the record alone: the story has let them go
  // (stray-followers.ts).
  stray?: boolean;
  // A prisoner of somebody who does not travel with the party: they are where
  // the record has them, and one line given to them elsewhere is a slip.
  held?: boolean;
  // Only a voice to the party (voice-only-logic.ts): there while they speak.
  voice?: boolean;
  // When they last left the party they had joined with a sheet, by the same
  // count as a passage's seq. Null for one who never did.
  leftAt?: number | null;
};

export type ScenePerson = {
  id: string;
  // What the table has heard them called; "" while nobody has said a name.
  name: string;
  portraitUrl: string;
  // The passage that first showed them here, for a screen that waits until
  // it has been read aloud. Null for one who came along with the party.
  shownIn: string | null;
};

// Nothing on the record says when a person goes, so they stay for this many
// passages after the last that showed them. The record's place is no help: it
// is where they are "usually found", and one who had walked out of their own
// tavern stood beside its map for as long as the party stayed there.
export const LINGER = 6;

const isNamedIn = (person: Pick<Candidate, "name" | "aliases">, text: string) =>
  [person.name, ...person.aliases].some((name) => textKey(name) !== "" && containsPhrase(text, name));

// The narrator's own words: who is only spoken of in somebody's quoted line
// need not be there.
const narrated = (passage: ToldPassage) => passage.lines.reduce((text, { line }) => text.split(line).join(" "), passage.content);

type Speaker = Pick<Candidate, "id" | "name" | "aliases">;

const linesOf = (person: Speaker, passage: ToldPassage) => passage.lines.filter((line) => line.npcId === person.id);

// A line called over from somewhere else shows nobody here.
const speaksIn = (person: Speaker, passage: ToldPassage) => linesOf(person, passage).some(({ line }) => !onlyHeard(passage.content, line, [person.name, ...person.aliases]));
const callsIn = (person: Speaker, passage: ToldPassage) => linesOf(person, passage).length > 0 && !speaksIn(person, passage);

// The passage that showed them going, when they have not spoken in one since.
function lastExit(passages: readonly ToldPassage[], person: Candidate, names: readonly string[], others: readonly string[]): number | null {
  for (const passage of passages.toReversed()) {
    if (showsExit(narrated(passage), names, others)) {
      return passage.seq;
    }
    if (speaksIn(person, passage)) {
      return null;
    }
  }
  return null;
}

export function scenePeople({
  place,
  people,
  here,
  before,
  since = 0,
  heroes = [],
}: {
  // The current place's name, "" when there is none.
  place: string;
  people: readonly Candidate[];
  // The passages told since the party came to this place.
  here: readonly ToldPassage[];
  // Those told before. Read only where the ones here do not answer, since
  // it is the whole story.
  before: () => readonly ToldPassage[];
  // The seq the session now played began at: whoever stood here as the last
  // one ended is there again once this one has shown them.
  since?: number;
  // The party's own names: a going may be one of theirs.
  heroes?: readonly string[];
}): ScenePerson[] {
  const told = here.map((passage) => ({ ...passage, narrated: narrated(passage) }));
  const lately = new Set(here.slice(-LINGER).map((passage) => passage.id));
  const newest = here.at(-1)?.id;
  const found: Array<ScenePerson & { at: number }> = [];
  for (const person of people) {
    if (!person.portraitUrl || !person.seen || person.dead) {
      continue;
    }
    // One who left the party is away, whatever the record still says: that
    // they go along with it, which moved their place with its own, or that
    // they are here, where the table watched them go. Their goodbye is told
    // after they left, so it is the passages after that one that can bring
    // them back, by a line of theirs.
    const left = person.leftAt ?? null;
    const wentHere = left !== null && here.length > 0 && !before().some((passage) => passage.seq > left);
    const away = Boolean(person.stray) || Boolean(person.voice) || (left !== null && (person.follows || wentHere));
    const goodbye = wentHere ? told.find((passage) => passage.seq > left) : undefined;
    const location = away ? "" : person.location.trim();
    const atPlace = location !== "" && place !== "" && (containsPhrase(location, place) || containsPhrase(place, location));
    // One who travels with the party but was left behind when it split has
    // the other place on their record (party-npcs-fight.ts).
    const along = !away && person.follows && (location === "" || atPlace);
    // Seen to walk out, and not heard since. The passage that shows it is
    // still read aloud with them there; the next one is without them.
    const names = [person.name, ...person.aliases];
    const others = [...heroes, ...people.flatMap((other) => (other.id === person.id ? [] : [other.name, ...other.aliases]))].filter((name) => !names.some((own) => textKey(own) === textKey(name)));
    const walked = along ? null : lastExit(here, person, names, others);
    const spoke = told.filter((passage) => passage.seq > since && speaksIn(person, passage) && (!wentHere || (goodbye !== undefined && passage.seq > goodbye.seq)));
    const shown = (atPlace || along ? told.filter((passage) => passage.seq > since && (speaksIn(person, passage) || (isNamedIn(person, passage.narrated) && !callsIn(person, passage)))) : spoke)
      .filter((passage) => walked === null || (passage.seq <= walked && walked === here.at(-1)?.seq));
    if (person.held && !atPlace && !along && shown.length < 2) {
      continue;
    }
    const known = along && before().some((passage) => speaksIn(person, passage) || isNamedIn(person, passage.content));
    if (!known && !(along ? shown.length : shown.some((passage) => (person.voice ? passage.id === newest : lately.has(passage.id))))) {
      continue;
    }
    const first = known ? null : shown[0];
    // A line is shown under its speaker's name, so that says the name too.
    const heard = (name: string) => told.some((passage) => containsPhrase(passage.content, name)) || before().some((passage) => containsPhrase(passage.content, name));
    const said = spoke.length > 0 ? person.name : [person.name, ...person.aliases].find((name) => textKey(name) !== "" && heard(name));
    found.push({ id: person.id, name: said ?? "", portraitUrl: person.portraitUrl, shownIn: first?.id ?? null, at: first?.seq ?? 0 });
  }
  // In the order they appeared, so nobody changes place as the story goes on.
  return found.sort((a, b) => a.at - b.at).map(({ id, name, portraitUrl, shownIn }) => ({ id, name, portraitUrl, shownIn }));
}
