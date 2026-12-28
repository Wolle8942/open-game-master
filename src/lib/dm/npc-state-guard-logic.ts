// The narration held to the NPC state sheet (src/lib/dm/npc-state-logic.ts).
// The roster tells the narrator who is a prisoner, bound or down,
// and a rule asks it to call npc_state the moment that changes; a narrator
// can still forget both, which is how a prisoner was carried off in the prose
// while the record left him at the mill. So after a reply that names tracked
// NPCs, one utility read compares the prose with the record: a line the
// record makes impossible (a bound man swinging an axe, the unconscious
// answering, the party walking off without its prisoner) and a change the
// prose shows that no npc_state recorded. Either sends the narrator back once;
// a second answer stands, and a reader that fails finds nothing, so the guard
// never stops play.
//
// Dependency-free so scripts/test-npc-state.mjs can drive it.

import { containsPhrase, textKey } from "../language/text-logic.ts";

// `companion`: an ally with a character sheet in the party. Their body is the
// sheet's to hold, so all that is asked of them is whether they left.
export type GuardPerson = { name: string; aliases: readonly string[]; record: string; companion?: boolean };

export type StateClash = { name: string; quote: string; problem: string };
export type StateUnrecorded = { name: string; change: string };
export type StateReading = { clashes: StateClash[]; unrecorded: StateUnrecorded[]; departed?: string[] };

// Words that show a body changing on screen, in the table languages the
// sheet's users play in. Only a prefilter: a narration with none of them and
// nobody already held or down costs no reader call.
const CHANGE_WORDS = [
  "legat", "slegat", " lega ", " lego ", "legò", "lega al", "stende", "catene", "catena", "incaten", "prigion", "cattur", "arrest", "svenut", "tramortit", "mort", "uccis",
  "liberat", "ferit", "disarm", "ammanett", "rinchius",
  "tied", "untie", "bound", "chain", "captive", "prisoner", "captur", "unconscious", "knocked out", "dead", "kill", "slain",
  "freed", "release", "wounded", "locked up", "shackle",
];

export function showsStateChange(narration: string): boolean {
  const text = ` ${textKey(narration)} `;
  return CHANGE_WORDS.some((word) => text.includes(word));
}

// Words of a goodbye or a going, in the same languages and German. A
// companion is named in most passages, so without one of them (or the party
// moving on) a table with a companion would pay for this read every turn. A
// word too many here costs one read; the reader decides.
const PARTING_WORDS = [
  "farewell", "goodbye", "good-bye", "good bye", "part ways", "parts ways", "parted ways", "take their leave", "takes his leave", "takes her leave", "takes their leave",
  "stays behind", "stay behind", "leaves the party", "leaves you", "leave you here", "walks away", "walks off", "heads off", "sets off", "slips away", "turns to go", "on his way", "on her way", "on their way", "is gone",
  "verabschied", "abschied", "lebewohl", "lebt wohl", "leb wohl", "auf wiedersehen", "macht's gut", "macht es gut", "mach's gut", "bis bald", "trennen sich", "trennt sich", "verlässt", "lässt euch", "zurückbleib", "bleibt zurück", "bleibt hier",
  "macht sich auf", "macht kehrt", "wendet sich zum gehen", "zieht weiter", "zieht davon", "geht davon", "geht seiner wege", "geht ihrer wege", "eigenen weg", "verschwindet", "entfernt sich", "ist fort", "ist gegangen",
  "addio", "arrivederci", "congeda", "se ne va", "si allontana", "resta indietro", "vi lascia", "per la sua strada",
];

export function showsParting(narration: string): boolean {
  const text = textKey(narration).replaceAll("’", "'");
  return PARTING_WORDS.some((word) => text.includes(textKey(word)));
}

// The tracked people the narration names, by whole name or alias.
export function peopleNamed<T extends { name: string; aliases: readonly string[] }>(narration: string, people: readonly T[]): T[] {
  return people.filter((person) => [person.name, ...person.aliases].some((name) => name && containsPhrase(narration, name)));
}

// Whether the read is worth a call: someone named whose record is not the
// default, or a change shown in the prose, or the party on the move while
// anyone goes along with it (a prisoner, or someone travelling with it).
export function stateGuardDue(input: { named: readonly GuardPerson[]; narration: string; partyMoved: boolean; partyFollowed: boolean }): boolean {
  if (!input.named.length && !(input.partyMoved && input.partyFollowed)) {
    return false;
  }
  return input.named.some((person) => person.record) || showsStateChange(input.narration) || (input.partyMoved && input.partyFollowed);
}

export function stateReading(input: {
  narration: string;
  people: readonly GuardPerson[];
  calls: readonly string[];
  heroes: readonly string[];
}): { role: "system" | "user"; content: string }[] {
  const system = [
    "You compare a game master's narration with the server's record of each character's body. You never judge the story, the style or the rules.",
    "Report two things, only when they are clear:",
    "1. clashes: a passage where a person does what their record makes impossible: someone bound, chained or locked up using their hands, fighting or walking off freely; someone unconscious or dead speaking, hearing or acting; someone the record has with the party (its prisoner, or travelling with it) left behind when the party leaves, unless the narration says plainly that they are left. A description of them as the record says is no clash.",
    "2. unrecorded: a person whose body changes on screen in this narration (taken prisoner, tied, chained, locked up, freed, knocked out, killed, badly wounded, disarmed, setting out with the party or parting from it) when neither their record nor this turn's npc_state calls already say so.",
    "Player characters are never reported.",
    'Reply with JSON only: {"clashes":[{"name":"who","quote":"the exact words from the narration","problem":"what the record says, in a few words"}],"unrecorded":[{"name":"who","change":"what changed, in a few words"}]}. Nothing to report: {"clashes":[],"unrecorded":[]}.',
  ];
  const companions = input.people.filter((person) => person.companion);
  if (companions.length) {
    system.splice(
      4,
      0,
      `3. departed: a companion of the party (${companions.map((person) => person.name).join(", ")}) who leaves it in this narration: says goodbye and goes their own way, is left behind for good, or walks out. Not one who steps aside, scouts ahead, runs an errand, keeps watch or waits somewhere for the party to come back, and not one who only talks of leaving. Companions are reported here only, never under 1 or 2.`,
    );
    system[1] = "Report these, only when they are clear:";
    system[system.length - 1] =
      'Reply with JSON only: {"clashes":[{"name":"who","quote":"the exact words from the narration","problem":"what the record says, in a few words"}],"unrecorded":[{"name":"who","change":"what changed, in a few words"}],"departed":[{"name":"who"}]}. Nothing to report: {"clashes":[],"unrecorded":[],"departed":[]}.';
  }
  const user = [
    input.heroes.length ? `Player characters (never reported): ${input.heroes.join(", ")}` : "",
    `The record, for the people the narration names:\n${input.people.map((person) => `- ${person.name}: ${person.record || "free, on their feet"}`).join("\n")}`,
    input.calls.length ? `npc_state calls already made this turn:\n${input.calls.map((call) => `- ${call}`).join("\n")}` : "",
    `The narration to check:\n${input.narration}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: system.join("\n") },
    { role: "user", content: user },
  ];
}

// The reply, held to the people it was asked about and, for a clash, to
// words that are really in the narration. null when it cannot be read.
export function parseStateReading(reply: string, narration: string, people: readonly GuardPerson[]): StateReading | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  if (!record || !Array.isArray(record.clashes) || !Array.isArray(record.unrecorded)) {
    return null;
  }
  const personOf = (name: unknown) =>
    typeof name === "string" ? people.find((person) => [person.name, ...person.aliases].some((known) => textKey(known) === textKey(name))) : undefined;
  const text = textKey(narration);
  const clashes: StateClash[] = [];
  for (const entry of record.clashes as unknown[]) {
    const { name, quote, problem } = (entry ?? {}) as Record<string, unknown>;
    const person = personOf(name);
    if (!person || person.companion || typeof quote !== "string" || typeof problem !== "string" || textKey(quote).length < 3 || !text.includes(textKey(quote))) {
      continue;
    }
    clashes.push({ name: person.name, quote: quote.trim().slice(0, 200), problem: problem.trim().slice(0, 160) });
  }
  const unrecorded: StateUnrecorded[] = [];
  for (const entry of record.unrecorded as unknown[]) {
    const { name, change } = (entry ?? {}) as Record<string, unknown>;
    const person = personOf(name);
    if (!person || person.companion || typeof change !== "string" || !change.trim() || unrecorded.some((seen) => seen.name === person.name)) {
      continue;
    }
    unrecorded.push({ name: person.name, change: change.trim().slice(0, 160) });
  }
  const gone = Array.isArray(record.departed) ? (record.departed as unknown[]) : [];
  const departed = gone.flatMap((entry) => {
    const person = personOf(((entry ?? {}) as Record<string, unknown>).name);
    return person?.companion ? [person.name] : [];
  });
  return { clashes: clashes.slice(0, 4), unrecorded: unrecorded.slice(0, 4), ...(departed.length ? { departed: [...new Set(departed)] } : {}) };
}

// The note that sends the narrator back once. A clash takes the narration
// back to be told again, corrected; a change alone keeps it and asks only for
// the calls.
export function stateGuardPrompt(reading: StateReading): string {
  const changes = reading.unrecorded.map((entry) => `- ${entry.name}: ${entry.change}`).join("\n");
  const clashes = reading.clashes.map((entry) => `- ${entry.name} (${entry.problem}). You wrote: "${entry.quote}"`).join("\n");
  const departed = reading.departed ?? [];
  return [
    changes || clashes
      ? "[Table note] The server's record of who is a prisoner, bound or down does not match your narration."
      : "[Table note] The server's record of who is in the party does not match your narration.",
    departed.length
      ? `The narration shows ${departed.join(" and ")} leaving the party, but the server still has them in it: on the party's screen, in its fights and in its share of what it earns. Call dismiss_companion for each who really left; what they are is kept for the day they return. If they are only away for a moment, leave it.`
      : "",
    changes ? `The narration shows these changes, which no npc_state call recorded. Call npc_state for each now, with what really happened:\n${changes}` : "",
    clashes
      ? `These passages contradict the record:\n${clashes}\nIf the record is out of date because the story changed it, call npc_state to set it right. Then narrate this moment again in full, consistent with the record; your previous narration of it has been withdrawn.`
      : "Your narration stands: do not narrate it again.",
    "Do not mention this note.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
