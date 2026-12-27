// How far each table's latest passages have been read aloud, as its screens
// report it (the /heard route). The report goes out as an event nobody
// replays, so a screen whose stream dropped while another one reads took the
// passage for unread by anyone and showed a fight's end ahead of the voice.
// The snapshot carries this instead. In memory only: a screen that comes back
// after a restart falls back on its own limits.
export type Heard = "playing" | "done";

// More than one turn's passages, and no more than a screen can still wait for.
const KEPT = 12;

declare global {
  var __odmNarrationHeard: Map<string, Map<string, Heard>> | undefined;
}

export function noteHeard(campaignId: string, messageId: string, state: Heard): void {
  const tables = (globalThis.__odmNarrationHeard ??= new Map());
  const heard = tables.get(campaignId) ?? new Map<string, Heard>();
  tables.set(campaignId, heard);
  // Written last again, so the oldest is the first to go.
  heard.delete(messageId);
  heard.set(messageId, state);
  for (const id of heard.keys()) {
    if (heard.size <= KEPT) {
      break;
    }
    heard.delete(id);
  }
}

export function heardLately(campaignId: string): Record<string, Heard> {
  return Object.fromEntries(globalThis.__odmNarrationHeard?.get(campaignId) ?? []);
}
