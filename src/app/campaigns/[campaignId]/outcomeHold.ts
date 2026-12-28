"use client";

import { createBeatHold, type BeatHold, type BeatHoldDeps, type BeatSnapshot } from "@/app/campaigns/[campaignId]/beat-hold-logic";
import { createOutcomeHold, type OutcomeHold } from "@/app/campaigns/[campaignId]/outcome-hold-logic";
import type { PlayerMapView } from "@/lib/battlemap/view-types";
import type { PublicEncounter } from "@/lib/db/encounter-view";

// The holds of the table this page shows: the end of a fight
// (outcome-hold-logic.ts) and, behind it, what each blow in one did
// (beat-hold-logic.ts). What an ending keeps never reaches the second until
// it is told, so the last blow is not shown by the one while the other waits.
// At module level, as liveStore.ts is, because the stream feeds it, the narration
// player reports to it and the board asks it, and none of the three knows
// the others.
let current: OutcomeHold | null = null;
let beats: BeatHold | null = null;
// How many addon views of a board are on this screen, up and drawing.
let boardViews = 0;

// An addon's view of the board came up. Returns what to call as it leaves.
export function boardViewShown(): () => void {
  boardViews += 1;
  return () => {
    boardViews -= 1;
  };
}

// Tells the table's other screens how far this one has read a passage: the
// hold there waits for it, and so does a TV with somebody new to show
// (useScenePeople.ts). Each step once, whoever asks for it.
let tell: (messageId: string, state: "playing" | "done") => void = () => {};

function teller(campaignId: string): typeof tell {
  const last = new Map<string, "playing" | "done">();
  return (messageId, state) => {
    if (last.get(messageId) === state || (state === "done" && !last.has(messageId))) {
      return;
    }
    last.set(messageId, state);
    // A report that is lost costs the other screens only their own limit.
    void fetch(`/api/campaigns/${campaignId}/messages/${messageId}/heard`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state }),
    }).catch(() => undefined);
  };
}

export function openOutcomeHold(campaignId: string, table: Pick<BeatHoldDeps, "enemyNumbers" | "show">): OutcomeHold {
  current?.drop();
  beats?.drop();
  tell = teller(campaignId);
  const clock = {
    setTimer: (run: () => void, ms: number) => window.setTimeout(run, ms),
    clearTimer: (timer: unknown) => window.clearTimeout(timer as number),
  };
  const blows = createBeatHold({ ...clock, ...table });
  beats = blows;
  current = createOutcomeHold({
    ...clock,
    boardViewed: () => boardViews > 0,
    report: tell,
    // What came before the last blow was told with it.
    onTold: blows.tellAll,
  });
  return current;
}

export function closeOutcomeHold(hold: OutcomeHold) {
  hold.drop();
  if (current === hold) {
    current = null;
    beats?.drop();
    beats = null;
  }
}

// An event off the stream. `apply` puts it on the screen, now or once it is
// told, with what may be seen of it; `later` says it no longer comes in its
// turn. `kept` runs at once for one whose outcome waits, so what else hangs
// on it does not.
export function offerEvent(
  type: string,
  seq: number | null,
  payload: Record<string, unknown>,
  apply: (payload: Record<string, unknown>, later: boolean) => void,
  kept: () => void,
) {
  const [ending, blows] = [current, beats];
  if (!ending || !blows) {
    apply(payload, false);
    return;
  }
  let later = false;
  blows.note(type, seq, payload);
  ending.offer(type, seq, payload, (told) => {
    if (blows.offer(type, payload, (shown) => apply(shown, later), told)) {
      kept();
    }
  });
  later = true;
}

// The table's views, as this seat reads them. With no table open they show
// at once.
export function offerSnapshot(next: BeatSnapshot, show: Parameters<BeatHold["offerSnapshot"]>[1]) {
  const blows = beats;
  if (current && blows) current.offerSnapshot({ ...next, fight: next.encounter }, (told) => blows.offerSnapshot(next, show, told));
  else show({ encounter: next.encounter, sheets: next.sheets, rolls: next.rolls, hides: () => false, trimmed: false });
}

export function offerFight(encounter: PublicEncounter | null, show: (encounter: PublicEncounter | null) => void) {
  const blows = beats;
  if (current && blows) current.offerFight(encounter, (told) => blows.offerFight(encounter, show, told));
  else show(encounter);
}

export function offerBoard(board: PlayerMapView | null, show: (board: PlayerMapView | null) => void) {
  const blows = beats;
  if (current && blows) current.offerBoard(board !== null, (told) => blows.offerBoard(board, show, told));
  else show(board);
}

export function narrationPlaying(messageId: string) {
  beats?.playing(messageId);
  current?.playing(messageId);
  tell(messageId, "playing");
}
export function narrationDone(messageId: string) {
  // The blows before the last one show before the ending does.
  beats?.done(messageId);
  current?.done(messageId);
  tell(messageId, "done");
}

// What to say when the server refuses a move in a fight. While its end is
// held, or a fall is, the reason would give it away ("no active encounter"),
// and the player is told what they are waiting for instead.
export const refusalWhileTold = (reason: string, waiting: string) => (current?.holding || beats?.hidesFall ? waiting : reason);
