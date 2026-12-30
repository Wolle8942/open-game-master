// The rows behind the TV's place view: who of the party is in the scene, and
// who of the Cast the story has shown there (scene-people-logic.ts). It is
// one answer for every seat, the room's, so it holds nothing a player's own
// screen would not show.
import type { Campaign } from "@/lib/db/campaigns";
import { listPartyLeavers } from "@/lib/db/character-events";
import { getDatabase } from "@/lib/db/core";
import { getCurrentLocation, getLocation } from "@/lib/db/locations";
import { getCampaignMessage } from "@/lib/db/messages";
import { listCastNpcs } from "@/lib/db/npcs";
import { getParty } from "@/lib/db/party";
import { listSheets } from "@/lib/db/sheets";
import { haveFought, haveSpoken } from "@/lib/dm/known-portraits";
import { partyFollowers } from "@/lib/dm/npc-state-logic";
import { castWithSheets, personNamed } from "@/lib/dm/one-body";
import { fightingParty } from "@/lib/dm/party-budget";
import { sceneSheets } from "@/lib/dm/party-split";
import { withPresence } from "@/lib/dm/voice-only";
import { strayFollowers } from "@/lib/dm/stray-followers";
import { scenePeople, type ScenePerson, type ToldPassage } from "@/lib/dm/scene-people-logic";
import { normalizeSpokenLines } from "@/lib/dm/speech";
import { textKey } from "@/lib/language/text-logic";

export type ScenePeopleView = {
  // The party's own, by sheet id: those in the scene while it is split.
  party: string[];
  people: ScenePerson[];
};

type Row = { id: string; seq: number; content: string; speech_json: string | null };

function passageOf(row: Row): ToldPassage {
  let lines: ToldPassage["lines"] = [];
  try {
    lines = normalizeSpokenLines(JSON.parse(row.speech_json ?? "null")).flatMap((spoken) =>
      // A reroll's speech covers every take, and one not shown said nothing.
      spoken.speaker.kind === "npc" && spoken.speaker.id && row.content.includes(spoken.line) ? [{ npcId: spoken.speaker.id, line: spoken.line }] : [],
    );
  } catch {
    // A passage whose speakers cannot be read still names people.
  }
  return { id: row.id, seq: row.seq, content: row.content, lines };
}

// The GM's passages, those told since the party came to the place it is at
// apart from the ones before: each keeps where the scene stood as it was
// told, so the visit is the unbroken run at the end. `upTo`: the last one
// that counts, for a screen the story has already run ahead of.
// Table talk is no passage: "Sedge is not here" would put her there.
function passages(campaignId: string, placeId: string, upTo: number): { here: ToldPassage[]; before: () => ToldPassage[] } {
  const db = getDatabase();
  const left = db
    .prepare(`SELECT MAX(seq) AS seq FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND told_at_location_id IS NOT ? AND seq <= ?`)
    .get(campaignId, placeId, upTo) as { seq: number | null };
  const read = (where: string) =>
    (
      db
        .prepare(`SELECT id, seq, content, speech_json FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND substr(content, 1, 5) <> '(ooc)' AND seq ${where} ? AND seq <= ? ORDER BY seq`)
        .all(campaignId, left.seq ?? 0, upTo) as Row[]
    ).map(passageOf);
  let earlier: ToldPassage[] | null = null;
  return { here: read(">"), before: () => (earlier ??= read("<=")) };
}

// Where the session now played began, by the count the passages use; 0 at a
// table that never marked one.
function sessionBegan(campaignId: string, upTo: number): number {
  const row = getDatabase()
    .prepare(`SELECT MAX(seq) AS seq FROM campaign_events WHERE campaign_id = ? AND type = 'session_started' AND seq <= ?`)
    .get(campaignId, upTo) as { seq: number | null };
  return row.seq ?? 0;
}

// `asOf`: a passage of the GM's that the voice is still at while the scene has
// moved on (useToldPlace.ts). The answer is then for the place it was told
// at, as the story stood with it: a passage told since is no part of it.
export function scenePeopleView(campaign: Campaign, asOf: string | null = null): ScenePeopleView {
  const sheets = listSheets(campaign.id);
  const fielded = fightingParty(campaign, sheets).filter((sheet) => !sheet.summon);
  const passage = asOf ? getCampaignMessage(asOf) : null;
  const then = passage?.campaignId === campaign.id && passage.toldAtId ? getLocation(passage.toldAtId) : null;
  const place = then ?? getCurrentLocation(campaign.id);
  const upTo = then && passage ? passage.seq : Number.MAX_SAFE_INTEGER;
  // Those the scene has left there; a party that has walked on whole is
  // still the party the passage tells of.
  const behind = then && !then.isCurrent ? getParty(campaign.id).away.find((group) => textKey(group.place) === textKey(then.name)) : undefined;
  const party = behind ? fielded.filter((sheet) => behind.ids.includes(sheet.id)) : sceneSheets(campaign.id, fielded);
  if (!place) {
    return { party: party.map((sheet) => sheet.id), people: [] };
  }
  const cast = withPresence(campaign.id, listCastNpcs(campaign.id).filter((npc) => !npc.archived));
  const following = new Set(partyFollowers(cast, sheets.map((sheet) => sheet.name)));
  // A guest or companion shows with the party, by their sheet.
  const onSheets = castWithSheets(campaign.id, cast);
  const left = new Map(listPartyLeavers(campaign.id).flatMap(({ name, seq }) => {
    const npc = personNamed(cast, name);
    return npc ? [[npc.id, seq] as const] : [];
  }));
  const strays = strayFollowers(campaign.id, { upTo, telling: true });
  const spoken = haveSpoken(campaign.id);
  const fought = haveFought(campaign.id);
  const people = scenePeople({
    place: place.name,
    people: cast
      .filter((npc) => !onSheets.has(npc.id))
      .map((npc) => ({
        id: npc.id,
        name: npc.name,
        aliases: npc.aliases,
        portraitUrl: npc.portraitUrl,
        location: npc.location,
        seen: Boolean(npc.metAt) || spoken.has(npc.id) || fought.has(npc.id),
        dead: npc.state.condition === "dead",
        follows: following.has(npc.id),
        stray: strays.has(npc.id),
        held: npc.state.custody === "captive" && !following.has(npc.id) && npc.location.trim() !== "",
        voice: npc.state.presence === "voice",
        leftAt: left.get(npc.id) ?? null,
      })),
    ...passages(campaign.id, place.id, upTo),
    since: sessionBegan(campaign.id, upTo),
    heroes: sheets.map((sheet) => sheet.name),
  });
  return { party: party.map((sheet) => sheet.id), people };
}
