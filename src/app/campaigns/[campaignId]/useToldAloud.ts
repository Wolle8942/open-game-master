"use client";

import { useEffect, useState } from "react";
import { stepLimitMs, tellingStep } from "@/app/campaigns/[campaignId]/told-aloud-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";

// Whether the story so far has been told to the room: no turn is under way
// and its last passage has been read out. What a turn's tools did reaches
// every screen before a word of it is spoken, so a card that announces it
// waits for this. Every step has its limit (told-aloud-logic.ts).
export function useToldAloud(state: CampaignState): boolean {
  const newest = state.messages.findLast((message) => message.authorType === "dm");
  const id = newest?.id ?? null;
  const playing = id !== null && state.narrationHeard[id] === "playing";
  // What was on the table as this screen came up was told before it.
  const [told, setTold] = useState<string | null>(playing ? null : id);
  const step = id === null || told === id
    ? "told"
    : tellingStep({
        voiced: Boolean(state.campaign?.gameSettings?.ttsEnabled),
        heard: state.narrationHeard[id],
        making: state.narrationStatus[id]?.state,
        audible: Boolean(state.narrationAudio[id]) || state.latestTts?.messageId === id,
      });
  const length = newest?.content.length ?? 0;
  useEffect(() => {
    if (id === null || told === id) {
      return;
    }
    const timer = window.setTimeout(() => setTold(id), stepLimitMs(step, length));
    return () => window.clearTimeout(timer);
  }, [id, told, step, length]);
  return step === "told" && state.dmStatus === "idle";
}
