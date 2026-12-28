// Which screen's voice the table follows. Several screens may read a passage
// aloud, a moment apart, and a TV following all of them would have a face
// grow, shrink and grow again. The first to begin a passage has it until it
// says it is through; the others are heard in the room but not followed.
// One that falls silent without a word loses it to the next that speaks.
declare global {
  var __odmNarrationReader: Map<string, { messageId: string; screen: string; at: number }> | undefined;
}

// How often a screen repeats whose voice it is at while it reads.
export const BEAT_MS = 2000;
// A screen not heard from for this long has locked, closed or lost the host.
export const SILENT_MS = 3 * BEAT_MS;

export type SpeakingReport = {
  // The screen that plays it, by an id it makes up as it loads.
  screen: string;
  state: "begins" | "speaking" | "ends";
};

// Whether this report is one to pass on to the table.
export function followsReader(campaignId: string, messageId: string, { screen, state }: SpeakingReport, now = Date.now()): boolean {
  const readers = (globalThis.__odmNarrationReader ??= new Map());
  const reader = readers.get(campaignId);
  const gone = reader?.messageId === messageId && reader.screen !== screen && now - reader.at >= SILENT_MS;
  if ((state === "begins" && (reader?.messageId !== messageId || reader.screen === screen)) || (gone && state !== "ends")) {
    readers.set(campaignId, { messageId, screen, at: now });
    return true;
  }
  if (reader?.messageId !== messageId || reader.screen !== screen) {
    return false;
  }
  if (state === "ends") {
    readers.delete(campaignId);
  } else {
    reader.at = now;
  }
  return true;
}
