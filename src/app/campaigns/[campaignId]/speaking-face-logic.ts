import { SILENT_MS } from "@/lib/dm/narration-speaker";

// When the TV's large face changes (useSpeakingFace.ts). Speech is quicker
// than an eye across the room: a one-word answer, or the narrator's "says
// Marla" between the halves of a line, would have the faces jump. So a face
// that has grown stays grown a moment, and the narrator has to go on for a
// moment before it shrinks. Pure.

// How long a face stays large at the least.
export const FACE_MS = 1500;
// How long the narrator speaks before nobody is large.
export const NARRATOR_MS = 1200;
// A screen that closed in the middle of a line never says it ended. It
// repeats itself while it reads (speakingReport.ts), so its silence does.
export const LOST_MS = SILENT_MS;

export type FaceShown = { id: string; since: number };

// How long until the face shown gives way to the voice heard now, 0 for at
// once and null for never: it is that face already.
export function faceTurnsIn(shown: FaceShown, heard: string, heardSince: number, now: number): number | null {
  if (shown.id === heard) {
    return heard ? Math.max(0, heardSince + LOST_MS - now) : null;
  }
  const grown = shown.id ? shown.since + FACE_MS : 0;
  const settled = heard ? 0 : heardSince + NARRATOR_MS;
  return Math.max(0, Math.max(grown, settled) - now);
}
