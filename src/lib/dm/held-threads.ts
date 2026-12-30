// The threads the plan keeps off the party's quest log (arc-logic.ts
// holdSpoilerThreads), opened by the story itself: once a narration has said
// the name a thread was held for, the quest that names it tells the table
// nothing new. It becomes a planned quest like the others, which goes on the
// party's log once they know of it (quest-check.ts).
import { getCampaignById } from "@/lib/db/campaigns";
import { setPlannedArc } from "@/lib/db/quest-arc";
import { releaseThreadsNamedIn, threadHeld } from "@/lib/dm/arc-logic";
import { publishEphemeral } from "@/lib/events";

// True when a thread was opened. `told` is what the table just read.
export function releaseHeldThreads(campaignId: string, told: string): boolean {
  const arc = getCampaignById(campaignId)?.storyArc;
  if (!arc || !told.trim() || !arc.subArcs.some(threadHeld)) {
    return false;
  }
  const next = releaseThreadsNamedIn(arc, told);
  if (!next) {
    return false;
  }
  setPlannedArc(campaignId, next, arc, false);
  publishEphemeral(campaignId, "quests_updated", { at: Date.now() });
  return true;
}
