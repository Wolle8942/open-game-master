// Whom the record still sends along with the party though the story has let
// them go. npc_state withParty stays until the GM takes it back, and a
// parting told in prose alone never does: a guest who said goodbye after a
// fight was walked to every place after it for a day, stood beside the TV's
// map at each, and would have taken the field in the next fight. The record
// is not changed here: the readers leave such a person out, and the GM is
// told, who knows whether they are gone or only quiet.
//
// A prisoner is no stray: one tied on the cart is often quiet.
import { getDatabase } from "@/lib/db/core";
import { listCastNpcs, type Npc } from "@/lib/db/npcs";
import { sheetNamesById } from "@/lib/db/sheets";
import { showsExit } from "@/lib/dm/scene-exit-logic";
import { normalizeSpokenLines } from "@/lib/dm/speech";
import { containsPhrase, textKey } from "@/lib/language/text-logic";

// This many of the GM's passages with no word of them.
export const QUIET = 12;

type Row = { seq: number; author_type: string; content: string; speech_json: string | null };

// `upTo`: the last message that counts. `telling`: a going in the newest
// passage does not count yet, for a screen that still shows it being read.
export function strayFollowers(campaignId: string, { upTo = Number.MAX_SAFE_INTEGER, telling = false }: { upTo?: number; telling?: boolean } = {}): Set<string> {
  const cast = listCastNpcs(campaignId);
  const along = cast.filter((npc) => npc.state.withParty && npc.state.custody !== "captive" && !npc.archived);
  if (!along.length) {
    return new Set();
  }
  const db = getDatabase();
  const oldest = db
    .prepare(`SELECT seq FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND seq <= ? ORDER BY seq DESC LIMIT 1 OFFSET ?`)
    .get(campaignId, upTo, QUIET - 1) as { seq: number } | undefined;
  // Newest first. A player who speaks of them has them there as well.
  const rows = (
    db
      .prepare(`SELECT seq, author_type, content, speech_json FROM campaign_messages WHERE campaign_id = ? AND author_type IN ('dm', 'player') AND seq BETWEEN ? AND ? ORDER BY seq DESC`)
      .all(campaignId, oldest?.seq ?? 0, upTo) as Row[]
  ).map(readRow);
  const newest = rows.find((row) => row.gm);
  const heroes = [...sheetNamesById(campaignId).values()];
  const stray = (npc: Npc): boolean => {
    const own = [npc.name, ...npc.aliases];
    const others = [...heroes, ...cast.flatMap((other) => (other.id === npc.id ? [] : [other.name, ...other.aliases]))].filter((name) => !own.some((each) => textKey(each) === textKey(name)));
    let seen = false;
    for (const row of rows) {
      if (row.gm && !(telling && row === newest) && showsExit(row.narrated, own, others)) {
        return true;
      }
      if (row.speakers.has(npc.id)) {
        return false;
      }
      seen ||= own.some((name) => textKey(name) !== "" && containsPhrase(row.narrated, name));
    }
    return !seen && oldest !== undefined;
  };
  return new Set(along.filter(stray).map((npc) => npc.id));
}

function readRow(row: Row) {
  let spoken: ReturnType<typeof normalizeSpokenLines> = [];
  try {
    spoken = normalizeSpokenLines(JSON.parse(row.speech_json ?? "null")).filter(({ line }) => row.content.includes(line));
  } catch {
    // A passage whose speakers cannot be read still names people.
  }
  return {
    gm: row.author_type === "dm",
    speakers: new Set(spoken.flatMap(({ speaker }) => (speaker.kind === "npc" && speaker.id ? [speaker.id] : []))),
    // What somebody else says of them is no sign that they are there.
    narrated: spoken.reduce((text, { line }) => text.split(line).join(" "), row.content),
  };
}
