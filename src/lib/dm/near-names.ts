// A name the story uses that could be another name of somebody tracked:
// "Theo", with Theodoric Lamb on the roster. The server cannot tell a
// short form from a stranger, and settling it alone either way is wrong: two
// people fused, or one person with two rows, two faces and two attitudes.
// The narrator knows, so it is asked, before a second row exists.

import { publishPersisted } from "@/lib/events";
import { listRecentMessages, setMessageSpeech, type CampaignMessage } from "@/lib/db/messages";
import { addNpcAlias, getNpcByName, nearestNpcName, nearNpcNames, type Npc } from "@/lib/db/npcs";
import type { ToolError } from "@/lib/dm/tool-errors";
import { textKey } from "@/lib/language/text-logic";

// How far back a line given to a name alone is looked for.
const RECENT_MESSAGES = 40;
const NAMES_SAID = 4;
// And how many people one of them is held against.
const PEOPLE_SAID = 4;

function peopleNear(campaignId: string, name: string): string[] {
  return nearNpcNames(campaignId, name).slice(0, PEOPLE_SAID);
}

const areTracked = (people: readonly string[]) => `${people.join(" and ")} ${people.length > 1 ? "are" : "is"}`;

declare global {
  var __odmNearNamesAsked: Set<string> | undefined;
}

// The question a tool answers with instead of registering such a name, or
// null when there is nothing to ask. Asked once a name: the same call sent
// again says it is someone new, so a model that cannot answer still gets its
// person.
export function askNearName(campaignId: string, name: string): ToolError | null {
  if (getNpcByName(campaignId, name)) {
    return null;
  }
  const near = peopleNear(campaignId, name);
  const asked = (globalThis.__odmNearNamesAsked ??= new Set<string>());
  const key = `${campaignId}:${textKey(name)}`;
  if (!near.length || asked.has(key)) {
    return null;
  }
  asked.add(key);
  return {
    error: `"${name.trim()}" is not tracked yet, but ${areTracked(near)}, and the names are close. If ${near.length > 1 ? "one of them is this person" : "they are one person"}, send set_npc with name "${name.trim()}" and sameAs "${near.length > 1 ? "<that name>" : near[0]}": both names then mean that person. If ${near.length > 1 ? "this is someone else" : "they are two people"}, send this call again unchanged.`,
    retry: true,
  };
}

// set_npc's sameAs: `name` becomes another name of the tracked person, and
// the lines the story already gave that name are theirs. Refused where the
// name is somebody's own: folding two tracked people into one is the table's
// to do (src/lib/codex/merge.ts).
export function takeSameAs(campaignId: string, name: string, sameAs: string): { npc: Npc } | ToolError {
  const person = getNpcByName(campaignId, sameAs);
  if (!person) {
    const near = nearestNpcName(campaignId, sameAs);
    return { error: `No tracked NPC is called "${sameAs}"${near ? `; did you mean ${near}?` : "."} Give sameAs the name they are tracked under.`, retry: true };
  }
  const holder = getNpcByName(campaignId, name);
  if (holder && holder.id !== person.id) {
    return {
      error: `"${name}" and "${person.name}" are both tracked. If they are one person, the table merges them in the Codex; go on using ${person.name}.`,
      refused: "rules",
    };
  }
  const npc = addNpcAlias(person.id, name) ?? person;
  for (const message of listRecentMessages(campaignId, RECENT_MESSAGES)) {
    const speech = message.speech ?? [];
    if (!speech.some((entry) => nameOnly(entry) && textKey(entry.speaker.name) === textKey(name))) {
      continue;
    }
    const updated = setMessageSpeech(
      message.id,
      message.content,
      speech.map((entry) => (nameOnly(entry) && textKey(entry.speaker.name) === textKey(name) ? { ...entry, speaker: { kind: "npc", id: npc.id, name: npc.name } } : entry)),
    );
    if (updated) {
      publishPersisted(campaignId, "message_updated", { message: updated });
    }
  }
  return { npc };
}

function nameOnly(entry: NonNullable<CampaignMessage["speech"]>[number]): boolean {
  return entry.speaker.kind === "npc" && !entry.speaker.id;
}

// The names that spoke lately and could be somebody tracked, for the
// narrator to settle: such a speaker is given no row on its own
// (src/lib/dm/speech-lines.ts seated).
export function nearNamesForPrompt(campaignId: string): string {
  const spoke = new Map<string, string>();
  for (const message of listRecentMessages(campaignId, RECENT_MESSAGES)) {
    for (const entry of message.speech ?? []) {
      if (nameOnly(entry)) {
        spoke.set(textKey(entry.speaker.name), entry.speaker.name);
      }
    }
  }
  const lines = [...spoke.values()].flatMap((name) => {
    const near = getNpcByName(campaignId, name) ? [] : peopleNear(campaignId, name);
    return near.length ? [`- "${name}" spoke and is not tracked; ${areTracked(near)}.`] : [];
  });
  return lines.length
    ? `Names to settle with set_npc: name plus sameAs when the two are one person, name alone when they are two:\n${lines.slice(-NAMES_SAID).join("\n")}`
    : "";
}
