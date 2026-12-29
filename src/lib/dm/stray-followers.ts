// Whom the record still sends along with the party though the story has let
// them go. npc_state withParty stays until the GM takes it back, and a
// parting told in prose alone never does: a guest who said goodbye after a
// fight was walked to every place after it for a day, stood beside the TV's
// map at each, and would have taken the field in the next fight. The record
// is not changed here: the readers leave such a person out, and the GM is
// told, who knows whether they are gone or only quiet.
//
// A prisoner of the party's is let go by the same record: three it had left
// under guard walked along to every place after. One tied on the cart is
// often quiet, so for them the party has to have moved on as well since the
// story last named them; and a player who speaks of the one they left behind
// does not have them there.
//
// Table talk counts for nobody: "Sedge is not in this scene" names her.
import { getDatabase } from "@/lib/db/core";
import { listCastNpcs, type Npc } from "@/lib/db/npcs";
import { partyFollowers } from "@/lib/dm/npc-state-logic";
import { sheetNamesById } from "@/lib/db/sheets";
import { withPresence } from "@/lib/dm/voice-only";
import { showsExit } from "@/lib/dm/scene-exit-logic";
import { normalizeSpokenLines } from "@/lib/dm/speech";
import { containsPhrase, textKey } from "@/lib/language/text-logic";

// This many of the GM's passages with no word of them.
export const QUIET = 12;
// And this many, over a move of the party's, with no word of a prisoner.
export const QUIET_CAPTIVE = 6;

type Row = { seq: number; author_type: string; content: string; speech_json: string | null; place: string | null };

const PAGE = 50;
const STORY = `substr(content, 1, 5) <> '(ooc)'`;

// `upTo`: the last message that counts. `telling`: a going in the newest
// passage does not count yet, for a screen that still shows it being read.
export function strayFollowers(campaignId: string, { upTo = Number.MAX_SAFE_INTEGER - 1, telling = false }: { upTo?: number; telling?: boolean } = {}): Set<string> {
  const cast = withPresence(campaignId, listCastNpcs(campaignId));
  const heroes = [...sheetNamesById(campaignId).values()];
  const following = new Set(partyFollowers(cast.filter((npc) => !npc.archived), heroes));
  const along = cast.filter((npc) => following.has(npc.id));
  if (!along.length) {
    return new Set();
  }
  const db = getDatabase();
  const oldest = db
    .prepare(`SELECT seq FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND ${STORY} AND seq <= ? ORDER BY seq DESC LIMIT 1 OFFSET ?`)
    .get(campaignId, upTo, QUIET - 1) as { seq: number } | undefined;
  // Newest first. A player who speaks of them has them there as well.
  const rows = (
    db
      .prepare(`SELECT seq, author_type, content, speech_json, told_at_location_id AS place FROM campaign_messages WHERE campaign_id = ? AND author_type IN ('dm', 'player') AND ${STORY} AND seq BETWEEN ? AND ? ORDER BY seq DESC`)
      .all(campaignId, oldest?.seq ?? 0, upTo) as Row[]
  ).map(readRow);
  const newest = rows.find((row) => row.gm);
  // The GM's passages from the newest back, a page at a time: a prisoner may
  // have been left long ago, and most answers lie in the first.
  function* passagesBack(): Generator<Row> {
    for (let before = upTo + 1; ; ) {
      const page = db
        .prepare(`SELECT seq, author_type, content, speech_json, told_at_location_id AS place FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND ${STORY} AND seq < ? ORDER BY seq DESC LIMIT ${PAGE}`)
        .all(campaignId, before) as Row[];
      yield* page;
      if (page.length < PAGE) {
        return;
      }
      before = page[page.length - 1].seq;
    }
  }
  const leftBehind = (npc: Npc): boolean => {
    const own = [npc.name, ...npc.aliases].filter((name) => textKey(name) !== "");
    const shows = (row: ReturnType<typeof readRow>) => row.speakers.has(npc.id) || own.some((name) => containsPhrase(row.narrated, name));
    const places = new Set<string | null>();
    let quiet = 0;
    for (const row of passagesBack()) {
      places.add(row.place);
      if (shows(readRow(row))) {
        break;
      }
      quiet += 1;
      if (quiet >= QUIET_CAPTIVE && places.size > 1) {
        return true;
      }
    }
    return quiet >= QUIET_CAPTIVE && places.size > 1;
  };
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
  return new Set(along.filter((npc) => (npc.state.custody === "captive" ? leftBehind(npc) : npc.state.withParty && stray(npc))).map((npc) => npc.id));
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

// What the GM is told to do about one of them.
export const strayRemedy = (npc: Npc): string =>
  npc.state.custody === "captive"
    ? "if they were left behind or handed over, send npc_state with heldBy for whoever holds them now and withParty false, and set_npc with the location they are at"
    : "if they parted, send npc_state withParty false";
