import { listRecentMessages } from "@/lib/db/messages";
import { germanSpeakers, newSpeakerMemory, type KnownPerson } from "@/lib/dm/german-speakers-logic";
import { mergeLines, type Speaker, type SpokenLine } from "@/lib/dm/speech";
import { roleEntry, type RosterEntry } from "@/lib/tts-roster";
import { speechText } from "@/lib/tts-segments";

// Voices for the lines a German passage gives to somebody it does not name
// ("...", sagt der Priester), read off its prose and the passages before it
// (src/lib/dm/german-speakers-logic.ts). For the narration alone: what is
// stored with the message, and the faces the transcript shows, stay as they
// are.

// How far back the story is read for who "sie" and "der Wirt" are: the scene
// at hand, whatever the campaign's length.
const RECENT_MESSAGES = 40;
const RECENT_PASSAGES = 12;

function knownPerson(entry: RosterEntry): KnownPerson {
  const id = entry.key.slice(entry.key.indexOf(":") + 1);
  const kind: Speaker["kind"] = entry.kind === "npc" || entry.kind === "monster" ? entry.kind : "pc";
  return {
    kind,
    id: kind === "monster" ? "" : id,
    name: entry.name,
    aliases: entry.aliases,
    gender: entry.gender === "f" ? "Female" : entry.gender === "m" ? "Male" : "",
    role: entry.role,
  };
}

// The passage's lines with those speakers added, and the roster with the
// strangers among them.
export function withStrangers(
  campaignId: string,
  // Null for a passage not stored yet, which every stored one came before.
  messageId: string | null,
  speech: string,
  lines: readonly SpokenLine[],
  roster: RosterEntry[],
): { lines: SpokenLine[]; roster: RosterEntry[] } {
  // A stranger given a voice earlier is not somebody the prose names.
  const people = roster.filter((entry) => !entry.key.startsWith("role:")).map(knownPerson);
  const memory = newSpeakerMemory();
  const recent = listRecentMessages(campaignId, RECENT_MESSAGES);
  const at = messageId === null ? recent.length : recent.findIndex((message) => message.id === messageId);
  for (const message of recent.slice(0, Math.max(0, at)).filter((entry) => entry.authorType === "dm").slice(-RECENT_PASSAGES)) {
    germanSpeakers(speechText(message.content), message.speech ?? [], people, memory);
  }
  const found = germanSpeakers(speech, lines, people, memory);
  const added = new Map<string, RosterEntry>();
  for (const { heard } of found) {
    const entry = heard.role ? roleEntry(heard.role, heard.speaker.name, heard.gender, heard.description) : null;
    if (entry && !roster.some((known) => known.key === entry.key)) {
      added.set(entry.key, entry);
    }
  }
  return {
    lines: mergeLines(lines, found.map(({ line, nth, heard }) => ({ line, speaker: heard.speaker, ...(nth ? { nth } : {}) }))),
    // With this passage's words for them, for a voice not yet chosen.
    roster: [...roster, ...added.values()],
  };
}
