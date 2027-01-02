import { z } from "zod";
import type { Campaign } from "@/lib/db/campaigns";
import { getCurrentLocation } from "@/lib/db/locations";
import { getNpcByName, listNpcs, nearestNpcName, renameNpc, setNpcPlace, setNpcState, touchCast } from "@/lib/db/npcs";
import { creatureBlockOf, kindUntold } from "@/lib/dm/npc-creature";
import { planRename } from "@/lib/dm/entity-review-logic";
import { textKey } from "@/lib/language/text-logic";
import { badArguments, type ToolResult } from "@/lib/dm/tool-errors";
import { withPresence } from "@/lib/dm/voice-only";
import { sheetNamesById } from "@/lib/db/sheets";
import { endMindsByHarm, wakeMinds } from "@/lib/dm/mind-hold";
import { publishEncounter } from "@/lib/dm/enemy-damage";
import { npcArrivesAtFight } from "@/lib/dm/fight-away";
import { bondsInFight } from "@/lib/dm/turn-seats";
import {
  npcIsNow,
  applyNpcStatePatch,
  keepersNamed,
  keptByParty,
  partyFollowers,
  NPC_CONDITIONS,
  NPC_CUSTODY,
  NPC_PRESENCE,
  NPC_RESTRAINTS,
  npcStateWords,
  type NpcState,
} from "@/lib/dm/npc-state-logic";

// npc_state: the GM declares what happened to a tracked NPC's body (taken
// prisoner, tied, freed, knocked out, killed) and the server keeps it, so the
// roster says it every turn instead of the narrator having to remember it
// from prose. set_npc stays who a person is and
// how they feel; this is what state they are in, which changes many times a
// scene and has rules of its own. Ported from carlitose's fork (PR #1000).

export const NPC_STATE_TOOL_NAMES = ["npc_state"] as const;

export const npcStateTools = [
  {
    type: "function" as const,
    function: {
      name: "npc_state",
      description:
        "When a tracked NPC is taken prisoner, tied, freed, wounded, knocked out or killed on screen, or sets out with or leaves the party, record it. Give only what changed.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          custody: { type: "string", enum: [...NPC_CUSTODY], description: "free unties them too" },
          heldBy: { type: "string", description: "the captor" },
          restraint: { type: "string", enum: [...NPC_RESTRAINTS] },
          condition: { type: "string", enum: [...NPC_CONDITIONS] },
          withParty: { type: "boolean", description: "goes and fights with the party; false once they part" },
          presence: { type: "string", enum: [...NPC_PRESENCE], description: "voice: not here in body" },
          disarmed: { type: "boolean" },
          revealedName: { type: "string", description: "their real name, once told" },
          carries: { type: "array", items: { type: "string" }, description: "the whole list, story things only" },
        },
        required: ["name"],
      },
    },
  },
];

const stateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  custody: z.enum(NPC_CUSTODY).optional(),
  heldBy: z.string().trim().max(80).optional(),
  restraint: z.enum(NPC_RESTRAINTS).optional(),
  condition: z.enum(NPC_CONDITIONS).optional(),
  withParty: z.boolean().optional(),
  presence: z.enum(NPC_PRESENCE).optional(),
  disarmed: z.boolean().optional(),
  // Measured by applyNpcStatePatch, which says what to shorten.
  carries: z.array(z.string().max(400)).max(40).optional(),
  revealedName: z.string().trim().min(1).max(80).optional(),
});

export function handleNpcState(campaign: Campaign, rawArguments: string): ToolResult {
  let args: z.infer<typeof stateSchema>;
  try {
    args = stateSchema.parse(JSON.parse(rawArguments || "{}"));
  } catch (error) {
    return badArguments("Invalid arguments: npc_state needs the NPC's name and what changed.", error, rawArguments);
  }
  const npc = getNpcByName(campaign.id, args.name);
  if (!npc) {
    const near = nearestNpcName(campaign.id, args.name);
    return {
      error: near
        ? `No tracked NPC is called "${args.name}"; did you mean ${near}? Send it again with their tracked name.`
        : `No tracked NPC is called "${args.name}". Register them with set_npc first.`,
      retry: true,
    };
  }
  if (!args.custody && !args.heldBy && !args.restraint && !args.condition && args.withParty === undefined && args.disarmed === undefined && !args.presence && !args.carries && !args.revealedName) {
    return { error: "npc_state needs at least one of custody, heldBy, restraint, condition, withParty, presence, disarmed, carries or revealedName: what changed.", retry: true };
  }
  // A name the story revealed (the armed man at the mill is Rugo): the same
  // person under it, bonds and all, the old one kept as
  // an alias so the transcript still finds them. Checked before anything is
  // written, so a refusal leaves the call to be sent again whole.
  let renameTo: { name: string; aliases: string[] } | null = null;
  if (args.revealedName && textKey(args.revealedName) !== textKey(npc.name)) {
    const plan = planRename(npc, args.revealedName);
    if ("error" in plan) {
      return { error: `${npc.name}: ${plan.error}`, retry: true };
    }
    const clash = listNpcs(campaign.id).find(
      (other) => other.id !== npc.id && [other.name, ...other.aliases].some((name) => textKey(name) === textKey(plan.name)),
    );
    if (clash) {
      return {
        error: `"${plan.name}" is already ${clash.name === plan.name ? "another tracked NPC" : `a name of ${clash.name}`}. If they are one person, the table merges them from the cast; otherwise send npc_state without revealedName.`,
        refused: "rules",
      };
    }
    renameTo = plan;
  }
  // Only a voice, on the record or as the story tells them: going along takes
  // a body, and saying one without the other put a patron on the board.
  const voice = withPresence(campaign.id, [npc])[0].state.presence === "voice";
  if (voice && args.withParty && !args.presence) {
    return { error: `${npc.name} is only a voice or a vision to the party, so they do not travel with it. If they are here in the flesh now, send it again with presence body.`, retry: true };
  }
  const applied = applyNpcStatePatch(npc.state, {
    custody: args.custody,
    heldBy: args.heldBy,
    restraint: args.restraint,
    condition: args.condition,
    withParty: args.withParty,
    presence: args.presence,
    disarmed: args.disarmed,
    carries: args.carries,
  });
  if ("error" in applied) {
    return { error: `${npc.name}: ${applied.error}`, retry: true };
  }
  // Handed to a keeper who does not go where the party goes, by a call that
  // says nothing of travelling: they part from the party with it. The party's
  // own prisoners carry withParty from the road, and a handover that sent
  // only the new keeper left them marching into every later fight, senseless
  // and bound, on the party's side (issue 1544).
  const handedOver =
    Boolean(args.heldBy) &&
    args.withParty === undefined &&
    applied.state.withParty &&
    textKey(args.heldBy ?? "") !== textKey(npc.state.heldBy) &&
    !followsByKeeper(campaign, npc.id, applied.state);
  const state: NpcState = handedOver ? { ...applied.state, withParty: false } : applied.state;
  setNpcState(npc.id, state);
  // Harm ends a charm and wakes a sleeper, and so does a shake (mind-hold.ts).
  const hurt = args.condition && args.condition !== "up" && args.condition !== npc.state.condition;
  const freed = hurt ? endMindsByHarm({ ...npc, state }, args.condition === "dead") : args.condition === "up" ? wakeMinds({ ...npc, state }) : [];
  const inFight = bondsInFight(npc, npc.state, state);
  if (inFight) {
    publishEncounter(campaign.id);
  }
  // Travelling with the party means being where it is now: a prisoner the
  // record left at the mill joins the party's place when it is taken along.
  const here = state.withParty ? (getCurrentLocation(campaign.id)?.name ?? "") : "";
  if (here && npc.location !== here) {
    setNpcPlace(npc.id, { location: here });
  }
  // A prisoner who stops going where the party goes was walked here by the
  // record alone when the handover is only now written down: they are where
  // their keeper is. One whose keeper has no place stays, and the GM hears it.
  const parted = state.custody === "captive" && follows(campaign, npc.id, npc.state) && !follows(campaign, npc.id, state);
  const kept = parted ? keeperPlace(campaign, npc.id, state.heldBy) : "";
  if (kept && kept !== npc.location) {
    setNpcPlace(npc.id, { location: kept });
  }
  const at = kept || npc.location;
  const placed = parted && at ? ` The record has ${npc.name} at ${at}; if they are held somewhere else, send set_npc with that location.` : "";
  const arrives = args.withParty === true ? npcArrivesAtFight(campaign, npc) : "";
  const name = renameTo ? (renameNpc(npc.id, renameTo.name, renameTo.aliases)?.name ?? npc.name) : npc.name;
  if (renameTo) {
    touchCast(campaign.id);
  }
  const words = npcStateWords(state);
  // What one who sets out with the party fights as, said while it can still
  // be put right: a beast nobody called one would take a soldier's block.
  const joined = state.withParty && !npc.state.withParty && state.custody !== "captive";
  const creature = joined ? creatureBlockOf(campaign, npc) : null;
  const fightsAs = !joined ? "" : creature ? ` In a fight they are the ${creature.name} they are.` : !kindUntold(npc) ? "" : " In a fight they are a person under arms; if they are a creature, send set_npc with race naming it (manticore).";
  // A prisoner whose keeper the record does not know (the watch, a sheriff
  // never registered) stays where they are when the party moves (issue
  // 1466): said here, so a prisoner the party does take along is set so.
  const strange = strangeKeeper(campaign, state);
  return {
    ok: true,
    npc: name,
    ...(renameTo ? { formerly: npc.name } : {}),
    state: words || "free and on their feet",
    ...(freed.length ? { spellsEnded: freed } : {}),
    note: `${name} ${npcIsNow(state)} on the record; their roster line says so every turn until npc_state changes it.${
      strange
        ? ` ${strange} is neither one of the party nor a tracked NPC, so ${name} stays here with them when the party moves; if the party takes ${name} along, send withParty true.`
        : handedOver
          ? ` ${state.heldBy} does not travel with the party, so ${name} no longer does: they stay with ${state.heldBy} when the party moves; if the party takes ${name} along, send withParty true.`
          : ""
    }${placed}${fightsAs}${inFight}${arrives}`,
  };
}

// Whether a prisoner goes where the party goes on their keeper's account
// alone, their own withParty set aside: held by the party, by one of its
// characters, or by a tracked NPC who follows it.
function followsByKeeper(campaign: Campaign, npcId: string, state: NpcState): boolean {
  return follows(campaign, npcId, { ...state, withParty: false });
}

// Where the first tracked NPC among a prisoner's keepers is, "" for none.
function keeperPlace(campaign: Campaign, npcId: string, heldBy: string): string {
  for (const keeper of [heldBy, ...keepersNamed(heldBy)]) {
    const found = keeper ? getNpcByName(campaign.id, keeper) : null;
    if (found && found.id !== npcId && found.location.trim()) {
      return found.location;
    }
  }
  return "";
}

// Whether they go where the party goes with this state on their record.
function follows(campaign: Campaign, npcId: string, state: NpcState): boolean {
  const candidates = listNpcs(campaign.id)
    .filter((each) => !each.archived)
    .map((each) => ({ id: each.id, name: each.name, aliases: each.aliases, state: each.id === npcId ? state : each.state }));
  return partyFollowers(candidates, [...sheetNamesById(campaign.id).values()]).includes(npcId);
}

// The keeper of a prisoner who goes nowhere with the party because nobody
// knows them: neither a character nor a tracked NPC. null for anyone else.
function strangeKeeper(campaign: Campaign, state: NpcState): string | null {
  if (state.custody !== "captive" || state.withParty || !state.heldBy) {
    return null;
  }
  const party = [...sheetNamesById(campaign.id).values()];
  if (keptByParty(state.heldBy, party) || getNpcByName(campaign.id, state.heldBy)) {
    return null;
  }
  return state.heldBy;
}
