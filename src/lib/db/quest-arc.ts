import { getCampaignById, setStoryArc } from "@/lib/db/campaigns";
import { getQuest, listQuests, updateQuest } from "@/lib/db/quests";
import { listPrepCards } from "@/lib/db/prep-cards";
import { textKey } from "@/lib/language/text-logic";
import { subArcAfterQuestEdit, type Quest } from "@/lib/dm/quest-logic";
import type { StoryArc } from "@/lib/dm/arc-logic";

// A quest edit that also reaches the story arc when the quest mirrors one of
// its sub-arcs (issue 581). Marked done or failed, the thread closes in the
// arc the storyteller steers by; reopened, it opens again; renamed, the arc
// calls it that too. Before this the edit stopped at the quest row, and the
// next write of the arc put the quest back the way the arc still had it.
// Every edit comes here: the Quests panel, set_quest and tick_objective.
//
// Not queued behind the turn the way an arc edit is: a quest edit must not
// wait out a long reply. A job that read the arc before the edit and writes
// it back after (a chapter-close refresh waits on the model) passes what it
// read, and setStoryArc keeps what the table changed meanwhile.
export function editQuest(questId: string, patch: Parameters<typeof updateQuest>[1]): Quest | null {
  const before = getQuest(questId);
  const arc = before?.source === "arc" && before.sourceRef ? getCampaignById(before.campaignId)?.storyArc : null;
  const thread = arc?.subArcs.find((subArc) => subArc.id === before?.sourceRef);
  // Hidden is about who reads a quest, not the story: shown again after its
  // thread closed, it shows as the story left it rather than reopening it.
  if (before?.status === "hidden" && patch.status === "active" && thread && (thread.status === "resolved" || thread.status === "abandoned")) {
    patch = { ...patch, status: thread.status === "resolved" ? "done" : "failed" };
  }
  const updated = updateQuest(questId, patch);
  if (!updated || !arc) {
    return updated;
  }
  let touched = false;
  const subArcs = arc.subArcs.map((subArc) => {
    if (subArc.id !== updated.sourceRef) {
      return subArc;
    }
    const next = subArcAfterQuestEdit(subArc, updated);
    touched = next !== subArc;
    return next;
  });
  if (touched) {
    setStoryArc(updated.campaignId, { ...arc, subArcs });
  }
  return getQuest(questId) ?? updated;
}

// The arc stored by a planner at a table the AI runs: the quests it brings
// are the plan's, and stay on the GM's side of the log ("dm") until the story
// has put them to the party (quest-check.ts). They stood on the party's log
// from the first minute, so it read as what the plan meant to happen rather
// than what the table had lived. `opens` keeps the first one on the party's
// log: the job the premise itself gives them, before the first scene.
export function setPlannedArc(campaignId: string, arc: StoryArc, base: StoryArc | null, opens: boolean): boolean {
  const before = new Set(listQuests(campaignId).map((quest) => quest.id));
  const changed = setStoryArc(campaignId, arc, base);
  const first = opens ? arc.subArcs[0]?.id : undefined;
  for (const quest of listQuests(campaignId)) {
    if (!before.has(quest.id) && quest.source === "arc" && quest.sourceRef !== first) {
      updateQuest(quest.id, { visibility: "dm" });
    }
  }
  return changed;
}

// The quests written by a plan rather than in play: the arc's threads, and
// the storyboard's "reason to go" cards (workshop-storyboard.ts). One the
// storyteller or a person wrote down is the table's own.
export function plannedQuests(campaignId: string, quests: readonly Quest[]): Set<string> {
  const hooks = new Set(listPrepCards(campaignId).filter((card) => card.role === "quest").map((card) => textKey(card.title)));
  return new Set(quests.filter((quest) => quest.source === "arc" || hooks.has(textKey(quest.title))).map((quest) => quest.id));
}
