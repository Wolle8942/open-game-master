// When a passage has been told to the room, for a screen that shows
// something the passage says first (useScenePeople.ts): its text lands on
// every screen at once, and the voice reads it for a minute after. Each step
// on the way to the last word has its own limit, the ones a fight's end is
// held by (outcome-hold-logic.ts), so nothing waits for a voice that never
// comes.

import { LISTENER_MS, listenMaxMs, VOICE_ASKED_MS, VOICE_READY_MS } from "@/app/campaigns/[campaignId]/outcome-hold-logic";

export type Telling = {
  // The table reads aloud.
  voiced: boolean;
  // What a screen that plays it reported.
  heard: "playing" | "done" | undefined;
  // How its voice is being made, and whether there is something to hear.
  making: "queued" | "generating" | "failed" | "skipped" | undefined;
  audible: boolean;
};

export type TellingStep = "told" | "heard" | "ready" | "coming" | "asked";

export function tellingStep({ voiced, heard, making, audible }: Telling): TellingStep {
  if (!voiced || heard === "done" || making === "failed" || making === "skipped") {
    return "told";
  }
  if (heard === "playing") {
    return "heard";
  }
  return audible ? "ready" : making ? "coming" : "asked";
}

// How long a passage may stand at one step before it counts as told.
export function stepLimitMs(step: TellingStep, length: number): number {
  switch (step) {
    case "told":
      return 0;
    case "heard":
      return listenMaxMs(length);
    case "ready":
      return LISTENER_MS;
    case "coming":
      return VOICE_READY_MS;
    case "asked":
      return VOICE_ASKED_MS;
  }
}
