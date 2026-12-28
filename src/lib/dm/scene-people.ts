// The rows behind the TV's place view: who of the party is in the scene, and
// who of the Cast the story has shown there (scene-people-logic.ts). It is
// one answer for every seat, the room's, so it holds nothing a player's own
// screen would not show.
import type { Campaign } from "@/lib/db/campaigns";
import { listPartyLeavers } from "@/lib/db/character-events";
import { getDatabase } from "@/lib/db/core";
import { getCurrentLocation } from "@/lib/db/locations";
import { listCastNpcs } from "@/lib/db/npcs";
import { listSheets } from "@/lib/db/sheets";
import { haveFought, haveSpoken } from "@/lib/dm/known-portraits";
import { partyFollowers } from "@/lib/dm/npc-state-logic";
import { castWithSheets, personNamed } from "@/lib/dm/one-body";
import { fightingParty } from "@/lib/dm/party-budget";
import { sceneSheets } from "@/lib/dm/party-split";
import { scenePeople, type ScenePerson, type ToldPassage } from "@/lib/dm/scene-people-logic";
import { normalizeSpokenLines } from "@/lib/dm/speech";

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
// told, so the visit is the unbroken run at the end.
function passages(campaignId: string, placeId: string): { here: ToldPassage[]; before: () => ToldPassage[] } {
  const db = getDatabase();
  const left = db
    .prepare(`SELECT MAX(seq) AS seq FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND told_at_location_id IS NOT ?`)
    .get(campaignId, placeId) as { seq: number | null };
  const read = (where: string) =>
    (
      db
        .prepare(`SELECT id, seq, content, speech_json FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' AND seq ${where} ? ORDER BY seq`)
        .all(campaignId, left.seq ?? 0) as Row[]
    ).map(passageOf);
  let earlier: ToldPassage[] | null = null;
  return { here: read(">"), before: () => (earlier ??= read("<=")) };
}

export function scenePeopleView(campaign: Campaign): ScenePeopleView {
  const sheets = listSheets(campaign.id);
  const party = sceneSheets(campaign.id, fightingParty(campaign, sheets)).filter((sheet) => !sheet.summon);
  const place = getCurrentLocation(campaign.id);
  if (!place) {
    return { party: party.map((sheet) => sheet.id), people: [] };
  }
  const cast = listCastNpcs(campaign.id).filter((npc) => !npc.archived);
  const following = new Set(partyFollowers(cast, sheets.map((sheet) => sheet.name)));
  // A guest or companion shows with the party, by their sheet.
  const onSheets = castWithSheets(campaign.id, cast);
  const left = new Map(listPartyLeavers(campaign.id).flatMap(({ name, seq }) => {
    const npc = personNamed(cast, name);
    return npc ? [[npc.id, seq] as const] : [];
  }));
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
        leftAt: left.get(npc.id) ?? null,
      })),
    ...passages(campaign.id, place.id),
  });
  return { party: party.map((sheet) => sheet.id), people };
}
