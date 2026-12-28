"use client";

import { speakerAt, type SpeechCue } from "@/lib/tts-cues-logic";
import { BEAT_MS, type SpeakingReport } from "@/lib/dm/narration-speaker";

// Tells the table's other screens whose voice this one has come to in the
// passage it reads aloud, so the TV can hold up that face
// (useSpeakingFace.ts). The player's own clock is followed, not the wall's:
// a stream that stalls or a voice that starts late stays in step.

// How often the player is looked at. A face that turns a fifth of a second
// late reads as on time.
const LOOK_MS = 200;
// A player whose clock stands this long is not heard: a stream that ran dry
// calls itself neither paused nor ended.
const STILL_MS = 1000;

// This screen among the others that may read the same passage.
let screen = "";

// One report after another, so two never arrive the wrong way round. One
// that hangs is given up, or everything behind it would wait too.
let sending: Promise<unknown> = Promise.resolve();
let unsent = 0;

function send(campaignId: string, messageId: string, state: SpeakingReport["state"], id: string) {
  screen ||= Math.random().toString(36).slice(2);
  unsent += 1;
  sending = sending.then(() =>
    // A report that is lost costs the TV one face, not the table its voice.
    fetch(`/api/campaigns/${campaignId}/messages/${messageId}/speaking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ screen, state, id }),
      signal: AbortSignal.timeout(2 * BEAT_MS),
    })
      .catch(() => undefined)
      .finally(() => {
        unsent -= 1;
      }),
  );
}

// Follows a player until the returned function is called. The cues are asked
// for each time, since they grow while a passage is still being rendered.
// While the voice goes on, the report is repeated: a phone that locks or a
// page that closes cannot say it stopped, so its silence has to.
export function reportSpeakers(campaignId: string, messageId: string, player: { currentTime: number; paused: boolean }, cues: () => readonly SpeechCue[]): () => void {
  let told: string | null = null;
  let toldAt = 0;
  let second = player.currentTime;
  let movedAt = -Infinity;
  const look = () => {
    const now = Date.now();
    if (player.currentTime !== second) {
      second = player.currentTime;
      movedAt = now;
    }
    const heard = !player.paused && now - movedAt < STILL_MS;
    const known = cues();
    if (!known.length || (told === null && !heard)) {
      return;
    }
    const id = heard ? speakerAt(known, second) : "";
    if (id !== told || (heard && !unsent && now - toldAt >= BEAT_MS)) {
      send(campaignId, messageId, told === null ? "begins" : "speaking", id);
      told = id;
      toldAt = now;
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
