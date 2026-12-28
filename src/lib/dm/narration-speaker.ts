// Which screen's voice the table follows. Several screens may read a passage
// aloud, a moment apart, and a TV following all of them would have a face
// grow, shrink and grow again. The first to begin a passage has it until it
// says it is through; the others are heard in the room but not followed.
declare global {
  var __odmNarrationReader: Map<string, { messageId: string; screen: string }> | undefined;
}

export type SpeakingReport = {
  // The screen that plays it, by an id it makes up as it loads.
  screen: string;
  state: "begins" | "speaking" | "ends";
};

// Whether this report is one to pass on to the table.
export function followsReader(campaignId: string, messageId: string, { screen, state }: SpeakingReport): boolean {
  const readers = (globalThis.__odmNarrationReader ??= new Map());
  const reader = readers.get(campaignId);
  if (state === "begins" && (reader?.messageId !== messageId || reader.screen === screen)) {
    readers.set(campaignId, { messageId, screen });
    return true;
  }
  if (reader?.messageId !== messageId || reader.screen !== screen) {
    return false;
  }
  if (state === "ends") {
    readers.delete(campaignId);
  }
  return true;
}
