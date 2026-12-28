"use client";

import { createOutcomeHold, type OutcomeHold } from "@/app/campaigns/[campaignId]/outcome-hold-logic";

// The hold of the table this page shows (outcome-hold-logic.ts). At module
// level, as liveStore.ts is, because the stream feeds it, the narration
// player reports to it and the board asks it, and none of the three knows
// the others.
let current: OutcomeHold | null = null;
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

export function openOutcomeHold(campaignId: string): OutcomeHold {
  current?.drop();
  tell = teller(campaignId);
  current = createOutcomeHold({
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (timer) => window.clearTimeout(timer as number),
    boardViewed: () => boardViews > 0,
    report: tell,
  });
  return current;
}

export function closeOutcomeHold(hold: OutcomeHold) {
  hold.drop();
  if (current === hold) {
    current = null;
  }
}

// The table's views, as this seat reads them. With no table open they show
// at once.
export function offerSnapshot(next: Parameters<OutcomeHold["offerSnapshot"]>[0], show: () => void) {
  if (current) current.offerSnapshot(next, show);
  else show();
}

export function offerFight(fight: Parameters<OutcomeHold["offerFight"]>[0], show: () => void) {
  if (current) current.offerFight(fight, show);
  else show();
}

export function offerBoard(up: boolean, show: () => void) {
  if (current) current.offerBoard(up, show);
  else show();
}

export function narrationPlaying(messageId: string) {
  current?.playing(messageId);
  tell(messageId, "playing");
}
export function narrationDone(messageId: string) {
  current?.done(messageId);
  tell(messageId, "done");
}

// What to say when the server refuses a move in a fight. While its end is
// held the reason would give it away ("no active encounter"), and the player
// is told what they are waiting for instead.
export const refusalWhileTold = (reason: string, waiting: string) => (current?.holding ? waiting : reason);
