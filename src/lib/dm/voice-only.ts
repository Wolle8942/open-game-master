// Reads who is only a voice to the party off the table's rows (the why and
// the rule are in voice-only-logic.ts), and hands the Cast on with it on
// their state, so every reader of it asks the one question: state.presence.
// Nothing is written here; npc_state is what settles it.
import { getDatabase } from "@/lib/db/core";
import type { Npc } from "@/lib/db/npcs";
import { listSheets } from "@/lib/db/sheets";
import { normalizeSpokenLines } from "@/lib/dm/speech";
import { heardInTheHead, pactPatron } from "@/lib/dm/voice-only-logic";
import { containsPhrase, textKey } from "@/lib/language/text-logic";
import { classLevelFor } from "@/lib/srd/multiclass";

// How far back a voice is looked for.
const LOOK_BACK = 60;

export function withPresence(campaignId: string, npcs: readonly Npc[]): Npc[] {
  const open = npcs.filter((npc) => !npc.state.presence && !npc.companionSheetId && npc.state.custody !== "captive");
  if (!open.length) {
    return [...npcs];
  }
  const warlocks = listSheets(campaignId)
    .filter((sheet) => !sheet.isCompanion && classLevelFor(sheet, "warlock") > 0)
    .map((sheet) => ({
      name: sheet.name,
      texts: [sheet.backstory, sheet.notes, sheet.hopes ?? "", ...Object.values(sheet.persona ?? {}).filter((text): text is string => typeof text === "string")],
    }));
  const told = passages(campaignId);
  const voices = new Set(
    open
      .filter((npc) => {
        const names = [npc.name, ...npc.aliases];
        const theirs = told.flatMap(({ narrated, speakers }) => {
          const speaks = speakers.has(npc.id);
          return speaks || names.some((name) => textKey(name) !== "" && containsPhrase(narrated, name)) ? [{ narrated, speaks }] : [];
        });
        return pactPatron(names, `${npc.role}\n${npc.trait}`, warlocks) || heardInTheHead(names, theirs);
      })
      .map((npc) => npc.id),
  );
  return npcs.map((npc) => (voices.has(npc.id) ? { ...npc, state: { ...npc.state, withParty: false, presence: "voice" } } : npc));
}

function passages(campaignId: string): Array<{ narrated: string; speakers: Set<string> }> {
  const rows = getDatabase()
    .prepare(`SELECT content, speech_json FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND substr(content, 1, 5) <> '(ooc)' ORDER BY seq DESC LIMIT ${LOOK_BACK}`)
    .all(campaignId) as Array<{ content: string; speech_json: string | null }>;
  return rows.map(({ content, speech_json }) => {
    let spoken: ReturnType<typeof normalizeSpokenLines> = [];
    try {
      spoken = normalizeSpokenLines(JSON.parse(speech_json ?? "null")).filter(({ line }) => content.includes(line));
    } catch {
      // A passage whose speakers cannot be read still names people.
    }
    return {
      narrated: spoken.reduce((text, { line }) => text.split(line).join(" "), content),
      speakers: new Set(spoken.flatMap(({ speaker }) => (speaker.kind === "npc" && speaker.id ? [speaker.id] : []))),
    };
  });
}
