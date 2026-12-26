import { activePublicEncounter } from "@/lib/db/encounter-view";
import { listCastNpcs, setNpcVoice } from "@/lib/db/npcs";
import { listSheets } from "@/lib/db/sheets";
import { listCampaignVoices, setCampaignVoice } from "@/lib/db/voices";
import { publishCast } from "@/lib/dm/cast";
import type { NpcVoice } from "@/lib/npcs/forge";
import { castingPool, pickVoice, voiceGender, type VoiceGender } from "@/lib/tts-cast";
import { genderMark } from "@/lib/gender";
import { baseCreatureName } from "@/lib/tts-segments";
import { effectiveVoice, serverVoices, speechVoice, ttsBackend, withNarrationModel, type TtsBackend } from "@/lib/tts-backend";
import { isElevenModelId } from "@/lib/model-registry/catalog-logic";
import type { TableLanguage } from "@/lib/schemas/game-settings-options";
import { creatureKind } from "@/lib/creature-kind-logic";
import { germanCharacterVoice, germanNarrator, stockVoice } from "@/lib/stock-voices";
import { libraryPool, pickLibraryVoice, voiceHints } from "@/lib/voice-library";
import { textKey } from "@/lib/language/text-logic";

// Everyone at a table who may be given a voice (issue 97): the characters
// (players' and AI companions), the cast, and the monsters of the fight in
// progress or with a voice already chosen. One list for the renderer
// (src/lib/tts.ts) and for the voices panel, read fresh each time so a voice
// picked a moment ago is the one heard.

export type RosterKind = "pc" | "companion" | "npc" | "monster";

export type RosterEntry = {
  // "pc:<sheet id>", "npc:<npc id>", "monster:<name>", or "role:<role>" for a
  // stranger the story has only called by what they are ("der Priester").
  key: string;
  kind: RosterKind;
  name: string;
  aliases: string[];
  portraitUrl: string;
  // Whose character this is; "" for everyone the DM plays.
  ownerUserId: string;
  // What their own record says, for casting; "" when it says nothing.
  gender: VoiceGender;
  // The table's words for them, for casting by age and manner; "" for none.
  description: string;
  // What they do ("Wirt"), as an NPC's own row has it; "" for anyone else.
  role: string;
  // What they are, for a creature's voice; "" for a character at the table.
  creature: string;
  voice: NpcVoice | null;
};

// A stranger known by their role alone (src/lib/tts-strangers.ts).
export function roleEntry(role: string, name: string, gender: VoiceGender, description: string, voice: NpcVoice | null = null): RosterEntry {
  return { key: `role:${role.slice(0, 80)}`, kind: "npc", name, aliases: [], portraitUrl: "", ownerUserId: "", gender, description, role: "", creature: name, voice };
}

function monsterKey(name: string): string {
  return `monster:${textKey(baseCreatureName(name)).slice(0, 80)}`;
}

export function voiceRoster(campaignId: string): RosterEntry[] {
  const saved = new Map(listCampaignVoices(campaignId).map((entry) => [entry.key, entry]));
  const roster: RosterEntry[] = [];
  for (const sheet of listSheets(campaignId)) {
    // A conjured creature is a sheet too, and has nothing to say.
    if (sheet.summon) {
      continue;
    }
    const key = `pc:${sheet.id}`;
    roster.push({
      key,
      kind: sheet.isCompanion ? "companion" : "pc",
      name: sheet.name,
      aliases: [],
      portraitUrl: sheet.portrait?.url ?? "",
      ownerUserId: sheet.isCompanion ? "" : sheet.userId,
      gender: genderMark(sheet.gender),
      description: sheet.appearance ?? "",
      role: "",
      creature: "",
      voice: saved.get(key)?.voice ?? null,
    });
  }
  // A companion's own row is voiced through their sheet, above.
  for (const npc of listCastNpcs(campaignId)) {
    if (npc.archived) {
      continue;
    }
    roster.push({
      key: `npc:${npc.id}`,
      kind: "npc",
      name: npc.name,
      aliases: npc.aliases,
      portraitUrl: npc.portraitUrl,
      ownerUserId: "",
      gender: genderMark(npc.gender),
      description: `${npc.role}. ${npc.trait}`,
      role: npc.role,
      creature: `${npc.race} ${npc.role}`,
      voice: npc.voice,
    });
  }
  const monsters = new Map<string, string>();
  try {
    for (const enemy of activePublicEncounter(campaignId, { enemyNumbers: true })?.enemies ?? []) {
      if (enemy.status === "alive" && !monsters.has(monsterKey(enemy.name))) {
        monsters.set(monsterKey(enemy.name), baseCreatureName(enemy.name));
      }
    }
  } catch {
    // No readable fight: only the monsters already given a voice are listed.
  }
  for (const entry of saved.values()) {
    if (entry.key.startsWith("monster:") && !monsters.has(entry.key)) {
      monsters.set(entry.key, entry.name);
    }
  }
  for (const [key, name] of monsters) {
    roster.push({ key, kind: "monster", name, aliases: [], portraitUrl: "", ownerUserId: "", gender: "", description: name, role: "", creature: name, voice: saved.get(key)?.voice ?? null });
  }
  // Strangers with a voice, until the cast has somebody by that name.
  const names = new Set(roster.map((entry) => textKey(entry.name)));
  for (const entry of saved.values()) {
    if (entry.key.startsWith("role:") && !names.has(textKey(entry.name))) {
      roster.push(roleEntry(entry.key.slice("role:".length), entry.name, "", "", entry.voice));
    }
  }
  return roster;
}

// Saves one speaker's voice where that kind of speaker keeps it. False when
// nobody at this table answers to the key.
export function setRosterVoice(campaignId: string, entry: Pick<RosterEntry, "key" | "name">, voice: NpcVoice | null): boolean {
  if (entry.key.startsWith("npc:")) {
    return setNpcVoice(campaignId, entry.key.slice("npc:".length), voice);
  }
  setCampaignVoice(campaignId, entry.key, entry.name, voice);
  return true;
}

// The voices a German table on an ElevenLabs model is read in, in place of
// the ones it has saved: every stock voice, and one left from a Kokoro
// server, is heard as a lasting German one (src/lib/stock-voices.ts). Null at
// any other table, which hears what it saved. Nothing saved is changed.
export function lastingVoices(backend: TtsBackend, language: TableLanguage | undefined, narratorVoice: string) {
  if (language !== "german" || backend.provider !== "openai" || !isElevenModelId(backend.model)) {
    return null;
  }
  const narrator = germanNarrator(narratorVoice.trim() || backend.defaultVoice);
  return {
    narrator,
    of: (entry: Pick<RosterEntry, "name" | "gender" | "voice">): NpcVoice | null =>
      entry.voice?.voiceId ? { ...entry.voice, voiceId: germanCharacterVoice(entry.voice.voiceId, entry, narrator) } : entry.voice,
  };
}

// The voice each member of a roster is heard in, for the sample beside their
// name: the saved one, or the lasting one read in its place.
export function heardVoices(roster: RosterEntry[], backend: TtsBackend, language: TableLanguage | undefined, narratorVoice: string): Map<string, string> {
  const lasting = lastingVoices(backend, language, narratorVoice);
  return new Map(roster.flatMap((entry) => (entry.voice ? [[entry.key, (lasting?.of(entry) ?? entry.voice).voiceId] as const] : [])));
}

// Gives every listed speaker without a voice one of the server's, each as
// different from the rest of the table as the server allows, and saves the
// choices. `only` narrows it to the speakers of one passage. Returns how
// many were cast.
export async function castUnvoiced(
  campaignId: string,
  roster: RosterEntry[],
  narratorVoice: string,
  options: { only?: Set<string>; backend?: TtsBackend; language?: TableLanguage } = {},
): Promise<number> {
  const waiting = roster.filter((entry) => !entry.voice && (!options.only || options.only.has(entry.key)));
  if (!waiting.length) {
    return 0;
  }
  const backend = await withNarrationModel(options.backend ?? ttsBackend());
  const { ids } = await serverVoices(backend);
  // Voices as they are heard: a server without the voice asked for reads it
  // in its default (synthesizeSpeech), so a narrator saved as "nova" speaks
  // as an OpenAI Realtime model's default, and that voice is the narrator's.
  const fallback = { ...backend, defaultVoice: backend.defaultVoice || ids[0] || "" };
  const heard = (voice: string) => effectiveVoice(speechVoice(voice, backend), fallback, ids);
  const lasting = lastingVoices(backend, options.language, narratorVoice);
  const narrator = lasting?.narrator ?? heard(narratorVoice || backend.defaultVoice);
  const pool = castingPool(ids, narrator);
  // An ElevenLabs model reads with any voice of its library, and the stock
  // ones a server lists are English speakers.
  const library = lasting ? libraryPool(options.language, narrator) : [];
  const taken = roster.flatMap((entry) => (entry.voice ? [lasting?.of(entry)?.voiceId ?? heard(entry.voice.voiceId)] : []));
  const genderOf = isElevenModelId(backend.model) ? (id: string) => stockVoice(id)?.gender ?? voiceGender(id) : voiceGender;
  // Somebody the story had only half introduced keeps the voice they had.
  const before = new Map(listCampaignVoices(campaignId).filter((entry) => entry.key.startsWith("role:")).map((entry) => [textKey(entry.name), entry.voice]));
  let cast = 0;
  let npcChanged = false;
  for (const entry of waiting) {
    const voiceId = library.length
      ? (entry.kind === "npc" && before.get(textKey(entry.name))?.voiceId) || pickLibraryVoice({ name: entry.name, gender: entry.gender, monster: entry.kind === "monster", kind: creatureKind(entry.creature), ...voiceHints(entry.description) }, library, taken)
      : pickVoice(entry.name, entry.gender, pool, taken, genderOf);
    if (!voiceId) {
      break;
    }
    const voice = { voiceId, speed: 1 };
    if (setRosterVoice(campaignId, entry, voice)) {
      entry.voice = voice;
      taken.push(voiceId);
      cast += 1;
      npcChanged ||= entry.kind === "npc";
    }
  }
  if (npcChanged) {
    publishCast(campaignId);
  }
  return cast;
}
