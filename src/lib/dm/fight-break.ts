import { activePublicEncounter } from "@/lib/db/encounter-view";
import { combatOwnsFloor, getCampaignById, getFloor, setFloor, type Campaign } from "@/lib/db/campaigns";
import { getAwaitingTurn } from "@/lib/db/dm-turns";
import { listPendingPlayerWhispers } from "@/lib/db/dm-whispers";
import { getActiveEncounter, getWaitingFight, saveEncounter, setFightWaiting, type Encounter } from "@/lib/db/encounters";
import { getCurrentLocation } from "@/lib/db/locations";
import { listRecentMessages } from "@/lib/db/messages";
import { getParty, updateParty } from "@/lib/db/party";
import { isCompanionUserId } from "@/lib/db/users";
import { followCombatAmbience } from "@/lib/dm/ambience-tools";
import { standingOn } from "@/lib/dm/combatant";
import { DOMINATED_TURN, turnUserId } from "@/lib/dm/companion-command";
import { enemiesDue, enemiesOwedTurn, personRunsTable } from "@/lib/dm/enemies-due";
import { fightTakesBreak } from "@/lib/dm/fight-break-logic";
import { setInitiativeFloor } from "@/lib/dm/initiative-floor";
import { publishBattleMapUpdate } from "@/lib/dm/map-tools";
import { isNarration } from "@/lib/dm/ooc-question";
import { samePlaceName, settledAway, swapScene } from "@/lib/dm/party-split";
import { cutDue, sceneLines, unanswered, type PartyFightWaits, type PartyGroup } from "@/lib/dm/party-split-logic";
import { handleLocationCall } from "@/lib/dm/turn-location";
import { publishPersisted } from "@/lib/events";

// The scene goes from a fight to the others of a split party and back, once a
// round (the rules are in fight-break-logic.ts). The fight stands still
// meanwhile: it is no running fight to anything that asks (db/encounters.ts
// getWaitingFight), so the reply at the other place is told, rolled and ruled
// as any reply outside a fight, and the round, the pointer, the board and
// every condition are where they were when the scene comes back.
//
// Only at a table the AI runs: a person in the GM's seat turns to whom they
// like.

function fighters(encounter: Encounter): string[] {
  return encounter.order.flatMap((entry) => (entry.kind === "pc" && !encounter.awayIds.includes(entry.characterId) ? [entry.characterId] : []));
}

// Whether this hero is not in the fight that is on, or stands still: their
// words go to their own place and wait for no turn of it.
export function outsideTheFight(campaign: Campaign, characterId: string): boolean {
  const encounter = getActiveEncounter(campaign.id) ?? getWaitingFight(campaign.id);
  return Boolean(encounter && !personRunsTable(campaign) && encounter.awayIds.includes(characterId) && getParty(campaign.id).away.some((group) => group.ids.includes(characterId)));
}

// The moves the scene's own have made that no reply has answered.
function moveWaits(campaign: Campaign): boolean {
  const party = getParty(campaign.id);
  return unanswered(sceneLines(listRecentMessages(campaign.id, 60), party.away, party.cut).lines).length > 0;
}

// The group the scene goes to before the fight's next turn, or null.
export function fightBreakDue(campaign: Campaign): PartyGroup | null {
  const encounter = getActiveEncounter(campaign.id);
  if (!encounter?.orderReady || !getParty(campaign.id).away.length || personRunsTable(campaign)) {
    return null;
  }
  const current = encounter.order[encounter.turnIndex];
  const runner = current?.kind === "pc" ? turnUserId(campaign, current) : "";
  const budget = encounter.turnBudget;
  const state = encounter.legendary;
  const own = current?.kind === "pc" && budget?.ownerId === current.characterId && budget.round === encounter.round ? budget : null;
  const due = fightTakesBreak({
    floor: combatOwnsFloor(getFloor(campaign.id)) ? getFloor(campaign.id).mode : "open",
    round: encounter.round,
    awayRound: state.awayRound ?? 0,
    playerUp: Boolean(runner) && runner !== DOMINATED_TURN && !isCompanionUserId(runner),
    foesOwed: enemiesDue(encounter).length > 0 || enemiesOwedTurn(encounter).length > 0 || Boolean(state.backstop || state.rest || state.heldMove),
    foeStanding: standingOn(campaign.id, encounter, "foe").length > 0,
    turnBegun: Boolean(own && (own.actionUsed || own.bonusUsed || own.attacksMade || own.dashed)),
    moveWaits: moveWaits(campaign),
    diceWait: Boolean(getAwaitingTurn(campaign.id)),
  });
  return due ? cutDue(listRecentMessages(campaign.id, 60), settledAway(campaign), getParty(campaign.id).cut, { fight: false, present: 1 }) : null;
}

function keepWaits(campaignId: string, fightWaits: PartyFightWaits | null) {
  publishPersisted(campaignId, "party_updated", { party: updateParty(campaignId, (current) => ({ ...current, fightWaits })) });
}

function sceneTo(campaign: Campaign, group: PartyGroup): boolean {
  if (!group.place || samePlaceName(group.place, getCurrentLocation(campaign.id)?.name ?? "")) {
    swapScene(campaign, group);
    return true;
  }
  return !("error" in handleLocationCall(campaign, "move_party", JSON.stringify({ name: group.place, characterIds: group.ids }), false, true));
}

// The fight stands still and the scene goes to the group whose move waits.
// True when it went.
export function openFightBreak(campaign: Campaign): boolean {
  const group = fightBreakDue(campaign);
  const encounter = group ? getActiveEncounter(campaign.id) : null;
  if (!group || !encounter) {
    return false;
  }
  const ids = fighters(encounter);
  const place = getCurrentLocation(campaign.id)?.name ?? "";
  setFightWaiting(encounter.id, true);
  setFloor(campaign.id, { mode: "open" });
  publishPersisted(campaign.id, "floor_changed", { floor: { mode: "open" } });
  // Not an ending: no screen waits for a passage that tells one.
  publishPersisted(campaign.id, "encounter_updated", { encounter: null, calledOff: true });
  keepWaits(campaign.id, { ids, place });
  sceneTo(campaign, group);
  followCombatAmbience(campaign, false);
  publishBattleMapUpdate(campaign.id);
  return true;
}

// The scene comes back to the fight, which goes on where it stood. False
// while no fight stands still, or the reply it stands still for waits on dice.
export function closeFightBreak(campaignId: string): boolean {
  const campaign = getCampaignById(campaignId);
  const encounter = getWaitingFight(campaignId);
  if (!campaign || !encounter || getAwaitingTurn(campaignId)) {
    return false;
  }
  const { cut, away } = getParty(campaignId);
  // A reply that failed was no break: the others are still owed theirs.
  if (listRecentMessages(campaignId, 60).some((message) => isNarration(message) && message.seq > (cut?.at ?? 0))) {
    encounter.legendary.awayRound = encounter.round;
    saveEncounter(encounter);
  }
  const ids = fighters(encounter);
  keepWaits(campaignId, null);
  const group = away.find((entry) => entry.ids.some((id) => ids.includes(id)));
  if (group) {
    sceneTo(campaign, group);
  }
  setFightWaiting(encounter.id, false);
  setInitiativeFloor(campaign, encounter);
  publishPersisted(campaignId, "encounter_updated", { encounter: activePublicEncounter(campaignId) });
  followCombatAmbience(campaign, true, false, getCurrentLocation(campaignId)?.ambience?.bed ?? null);
  publishBattleMapUpdate(campaignId);
  return true;
}

// Whether the fight the scene has come back to has anything for the GM to
// answer: a move or a whisper that came in meanwhile. With nothing, it is the
// player's turn that it was, and the GM sleeps on.
export function fightHasWork(campaignId: string): boolean {
  const campaign = getCampaignById(campaignId);
  return Boolean(campaign && (moveWaits(campaign) || listPendingPlayerWhispers(campaignId).length || fightBreakDue(campaign)));
}
