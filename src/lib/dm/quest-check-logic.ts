// The quest check (src/lib/dm/quest-check.ts): pure halves, so a suite can
// read the list a model is shown and the answer it gives without a database.
//
// A table finished its saga with the main quest standing open, every goal
// unticked, and five of six quests active (arc run of 2026-12-26). The arc
// knew the beats were done; nothing carried that to the quest log, because
// a quest is ticked only when the GM calls tick_objective or the chapter's
// refresh names its thread, and a model does both about one time in ten. The
// check asks one small question at each chapter close: which of the open
// steps has the story finished, and did the party take on a job that is on
// no log?
//
// It answered with numbers, and each act's close swept quests shut that
// nobody had finished: a caravan's thirty people still in their glass, a
// surveyor's trail not yet walked (full campaign of 2026-12-28). It answers
// with the words of the story now, and the server looks them up.
//
// It could only tick what the plan had written. A table's log stood on quests
// planned before the first scene, some of which nobody had ever put to the
// party, in the planner's words rather than the story's, and one the party
// turned down stayed open for good (a table's report of 2026-12-30). So it
// answers two things more: which planned quests the party knows of, in the
// words the story gave them, and which quests are lost.

import { stems } from "../language/language.ts";
import { containsPhrase, textKey } from "../language/text-logic.ts";
import { parseJsonLeniently } from "./lenient-json.ts";
import { normalizeObjectives, type Quest } from "./quest-logic.ts";
import { findQuote, mendCopiedLines, parseClaims, type PlayLine, type StepClaim } from "./story-evidence-logic.ts";
import { rewardText } from "./quest-reward-logic.ts";
import type { TableLanguage } from "../schemas/game-settings-options.ts";

// One open step as the model is shown it: the number it answers with, and
// the quest and objective it stands for.
// `since`: when the quest was made; what was told before is no answer to it.
export type QuestStep = { questId: string; objectiveId: string; quest: string; text: string; since: string; pay?: string; planned?: boolean };

// The open steps of the quests still in play, numbered in the order they are
// listed. A quest with no step written is listed by its title, as its own
// one step. Bounded: a log of forty quests is not read out whole.
export const QUEST_CHECK_STEPS = 24;

// `planned` names the quests that came from the plan and that nothing has yet
// shown the party to know.
// `sealed`: when the chapter that just closed did. The work behind a close
// writes new quests and checks the log right after, and three of eleven were
// closed by the very line that had just opened them (full campaign of
// 2027-01-01): a quest made since then waits for the next close.
export function questSteps(quests: readonly Quest[], sealed = "", planned: ReadonlySet<string> = new Set()): QuestStep[] {
  const steps: QuestStep[] = [];
  for (const quest of quests) {
    if (quest.status !== "active" || (sealed && quest.createdAt >= sealed)) {
      continue;
    }
    const pay = { ...(quest.reward?.copper ? { pay: rewardText(quest.reward) } : {}), ...(planned.has(quest.id) ? { planned: true } : {}) };
    const open = quest.objectives.filter((objective) => !objective.done);
    if (!quest.objectives.length) {
      steps.push({ questId: quest.id, objectiveId: "", quest: quest.title, text: quest.title, since: quest.createdAt, ...pay });
    }
    for (const objective of open) {
      steps.push({ questId: quest.id, objectiveId: objective.id, quest: quest.title, text: objective.text, since: quest.createdAt, ...pay });
    }
    if (steps.length >= QUEST_CHECK_STEPS) {
      break;
    }
  }
  return steps.slice(0, QUEST_CHECK_STEPS);
}

// The list as the model reads it: each quest's title, its open steps under
// it, numbered straight through.
export function renderQuestSteps(steps: readonly QuestStep[]): string {
  const lines: string[] = [];
  let shown = "";
  steps.forEach((step, at) => {
    if (step.questId !== shown) {
      shown = step.questId;
      lines.push(`Quest: ${step.quest}${step.planned ? " [plan]" : ""}${step.pay ? ` (pays ${step.pay})` : ""}`);
    }
    lines.push(`${at + 1}. ${step.text}`);
  });
  return lines.join("\n");
}

// A quest as the party knows it: any step of it, the words of the play that
// tell of it, and its title and that step in the story's own words.
export type QuestTold = StepClaim & { title: string; goal: string };
export type TakenJob = { title: string; goal: string; pay: string };

export type QuestCheck = {
  // The steps claimed finished, each with the words of the play given for it.
  done: StepClaim[];
  // The jobs the party took on that are on no log.
  taken: TakenJob[];
  // The planned quests the party knows of, and the listed ones whose words
  // are no longer true. Null when the reply did not answer it at all, so a
  // cut-off reply is never read as "the party knows of none".
  told: QuestTold[] | null;
  // The steps claimed out of reach for good, or turned down.
  lost: StepClaim[];
  // Coin the story promised for a listed quest: a step of it, 0-based, and
  // the promise in words.
  promised: Array<{ step: number; pay: string }>;
};

const TITLE_MAX = 120;
const GOAL_MAX = 240;
const TAKEN_MAX = 4;

const line = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// The reply: {"done": [{"step", "quote", "answer"}], "taken": [{"title", "goal", "pay"}],
// "promised": [{"step", "pay"}], "told": [{"step", "quote", "title", "goal"}],
// "lost": [{"step", "quote"}]}. A single job is read as a list of one.
// Bare numbers are read as done with no words to show for it, which finishes
// nothing (story-evidence-logic.ts). Anything else is nothing done and
// nothing taken, so a model that cannot answer changes no quest.
export function parseQuestCheck(raw: string, stepCount: number): QuestCheck {
  const none: QuestCheck = { done: [], taken: [], promised: [], told: null, lost: [] };
  const cleaned = mendCopiedLines(raw.replace(/```[a-z]*/gi, "").trim());
  if (cleaned.startsWith("[")) {
    return { ...none, done: parseClaims(cleaned, stepCount) };
  }
  const parsed = parseJsonLeniently(cleaned) as unknown;
  if (!parsed || typeof parsed !== "object") {
    return none;
  }
  const record = parsed as Record<string, unknown>;
  const claims = (value: unknown) => (Array.isArray(value) ? parseClaims(JSON.stringify(value), stepCount) : []);
  const entries = (value: unknown) => (Array.isArray(value) ? value : value ? [value] : []).map((entry) => (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>);
  const taken = entries(record.taken)
    .map((job) => ({ title: line(job.title, TITLE_MAX), goal: line(job.goal, GOAL_MAX), pay: line(job.pay, GOAL_MAX) }))
    .filter((job) => job.title && job.goal)
    .slice(0, TAKEN_MAX);
  const promised = (Array.isArray(record.promised) ? entries(record.promised) : []).flatMap(({ step, pay }) => {
    const n = Number(step);
    const words = line(pay, GOAL_MAX);
    return Number.isInteger(n) && n >= 1 && n <= stepCount && words ? [{ step: n - 1, pay: words }] : [];
  });
  const told = Array.isArray(record.told)
    ? entries(record.told).flatMap((entry) => claims([entry]).map((claim) => ({ ...claim, title: line(entry.title, TITLE_MAX), goal: line(entry.goal, GOAL_MAX) })))
    : null;
  return { done: claims(record.done), taken, promised, told, lost: claims(record.lost) };
}

// Whether the words given for a quest show that the party knows of it: they
// stand in the play, and share a word with the quest as the plan or the
// answer writes it. Less is asked than of a finished step (a job is most
// often offered as a question, and in other words than the plan's), since a
// quest shown too early can be put right and a step ticked early cannot.
export function toldInPlay(claim: QuestTold, step: QuestStep, play: readonly PlayLine[], language: TableLanguage): boolean {
  const found = claim.quote ? findQuote(claim.quote, play) : null;
  if (!found) {
    return false;
  }
  const said = new Set(stems(found.passage, language));
  return stems(`${step.quest} ${step.text} ${claim.title} ${claim.goal}`, language).some((stem) => said.has(stem));
}

// The first of `names` (the places, people and secrets the plan is keeping)
// that a quest's words would give away: one the play has never said.
export function givesAway(text: string, names: readonly string[], play: readonly PlayLine[]): string | null {
  return names.find((name) => name.trim() && containsPhrase(text, name) && !play.some((entry) => containsPhrase(entry.content, name))) ?? null;
}

// A quest in the story's words: its title, and the one step the claim is for.
// An empty title or goal keeps what stands; every other step, and each tick,
// is left as it is. Null when nothing would change.
export function retold(quest: Quest, step: QuestStep, claim: Pick<QuestTold, "title" | "goal">): Pick<Quest, "title" | "objectives"> | null {
  const title = claim.title || quest.title;
  const objectives = !claim.goal
    ? quest.objectives
    : step.objectiveId
      ? quest.objectives.map((objective) => (objective.id === step.objectiveId ? { ...objective, text: claim.goal } : objective))
      : quest.objectives.length
        ? quest.objectives
        : normalizeObjectives([claim.goal]);
  const same = textKey(title) === textKey(quest.title) && objectives.length === quest.objectives.length && objectives.every((objective, at) => textKey(objective.text) === textKey(quest.objectives[at].text));
  return same ? null : { title, objectives };
}

// Whether the log already holds the job, open or settled: by its title, or
// by most of its words (stems in the table's language, function words
// dropped). A job the log holds is never added a second time, whatever the
// model calls it.
export function jobAlreadyLogged(job: { title: string; goal: string }, quests: readonly Quest[], language: TableLanguage): boolean {
  const wanted = new Set(stems(`${job.title} ${job.goal}`, language));
  if (!wanted.size) {
    return true;
  }
  return quests.some((quest) => {
    if (textKey(quest.title) === textKey(job.title)) {
      return true;
    }
    const held = new Set(stems(`${quest.title} ${quest.objectives.map((objective) => objective.text).join(" ")}`, language));
    const shared = [...wanted].filter((stem) => held.has(stem)).length;
    return shared / Math.min(wanted.size, held.size || 1) >= 0.6;
  });
}
