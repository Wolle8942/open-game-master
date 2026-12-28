"use client";

import { speakerAt, type SpeechCue } from "@/lib/tts-cues-logic";
import type { SpeakingReport } from "@/lib/dm/narration-speaker";

// Tells the table's other screens whose voice this one has come to in the
// passage it reads aloud, so the TV can hold up that face
// (useSpeakingFace.ts). The player's own clock is followed, not the wall's:
// a stream that stalls or a voice that starts late stays in step.

// How often the player is looked at. A face that turns a fifth of a second
// late reads as on time.
const LOOK_MS = 200;

// This screen among the others that may read the same passage.
let screen = "";

// One report after another, so two never arrive the wrong way round.
let sending: Promise<unknown> = Promise.resolve();

function send(campaignId: string, messageId: string, state: SpeakingReport["state"], id: string) {
  screen ||= Math.random().toString(36).slice(2);
  sending = sending.then(() =>
    // A report that is lost costs the TV one face, not the table its voice.
    fetch(`/api/campaigns/${campaignId}/messages/${messageId}/speaking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ screen, state, id }),
    }).catch(() => undefined),
  );
}

// Follows a player until the returned function is called. The cues are asked
// for each time, since they grow while a passage is still being rendered.
export function reportSpeakers(campaignId: string, messageId: string, player: { currentTime: number; paused: boolean }, cues: () => readonly SpeechCue[]): () => void {
  let told: string | null = null;
  const look = () => {
    const known = cues();
    if (!known.length || (told === null && player.paused)) {
      return;
    }
    const id = player.paused ? "" : speakerAt(known, player.currentTime);
    if (id !== told) {
      send(campaignId, messageId, told === null ? "begins" : "speaking", id);
      told = id;
    }
  };
  const timer = window.setInterval(look, LOOK_MS);
  return () => {
    window.clearInterval(timer);
    if (told !== null) {
      send(campaignId, messageId, "ends", "");
    }
  };
}
