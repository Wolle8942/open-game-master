import { campaignSeats, getCampaignById, latestSeq } from "@/lib/db/campaigns";
import { getOpenChapter, listChapters } from "@/lib/db/chapters";
import { listMessagesInSeqRange } from "@/lib/db/messages";
import { getActiveEncounter } from "@/lib/db/encounters";
import { listNpcs } from "@/lib/db/npcs";
import { editQuest, plannedQuests } from "@/lib/db/quest-arc";
import { getQuest, insertQuest, listQuests } from "@/lib/db/quests";
import { currentAct, sagaComplete, spoilerTerms } from "@/lib/dm/arc-logic";
import { GUESS_IS_NOT_EVENT } from "@/lib/dm/fact-logic";
import { tableT } from "@/lib/dm/lend-character";
import { withLanguage } from "@/lib/dm/table-language-logic";
import { requestDmMessage, utilityOnAgentProgram } from "@/lib/dm/model";
import { normalizeObjectives, tickObjective, type Quest } from "@/lib/dm/quest-logic";
import { givesAway, jobAlreadyLogged, parseQuestCheck, QUEST_CHECK_STEPS, questSteps, renderQuestSteps, retold, toldInPlay } from "@/lib/dm/quest-check-logic";
import { payQuestReward, promiseReward } from "@/lib/dm/quest-reward";
import { readReward } from "@/lib/dm/quest-reward-logic";
import { tableNoteSeq } from "@/lib/dm/narration-slot";
import { questUnproven, type StepClaim } from "@/lib/dm/story-evidence-logic";
import { passageLines, playSince, storyRecord, unseenPlaces } from "@/lib/dm/story-evidence";
import { hasHumanDm, narratorIsAi } from "@/lib/dm/viewer";
import { insertCampaignMessage } from "@/lib/db/messages";
import { publishEphemeral, publishWithSeq } from "@/lib/events";
import { enqueueDmJob } from "@/lib/dm/queue";
import type { Campaign } from "@/lib/db/campaigns";
import { arcTextTimeoutMs } from "@/lib/model-client";
import { stripReasoningArtifacts } from "@/lib/story-prompt";

// The quest log kept true to the story (quest-check-logic.ts has why). One
// small call reads the open quests against what the story has told: which
// steps are finished, which quests are lost, which job was newly taken, and
// which of the plan's quests the party has come to know, in what words. It
// runs at each chapter close, every few exchanges in between where a call can
// run beside the storyteller (followQuests), and over the whole story when
// whoever steers the table asks for it (matchQuestsToStory). What it finds
// goes through the door tick_objective and set_quest use (db/quest-arc.ts),
// so a quest that mirrors a thread of the arc closes that thread too. With no
// model, or a reply that cannot be read, no quest changes.

const QUEST_CHECK_SYSTEM = `You keep the quest log of a D&D campaign true to its story. The log is what the PARTY knows and has lived, not what was planned for them. You are given the open quests with their open steps, numbered, and what the story has told: the chapters so far, the newest chapter, and its last lines. A quest marked [plan] was written before play: the party may never have heard of it. Reply with ONLY a strict JSON object, no code fences, shaped exactly: {"done": [{"step": int, "quote": string, "answer": string}], "lost": [{"step": int, "quote": string}], "told": [{"step": int, "quote": string, "title": string, "goal": string}], "taken": [{"title": string, "goal": string, "pay": string}], "promised": [{"step": int, "pay": string}]}

Every quote is a sentence or two copied word for word from the play given to you.
done: the steps the story shows as finished, at any time so far, each with the quote that tells of it happening, and as answer, in a few words, what the story gave for everything the step asks for: the name, the place, the reason, the thing. A step you cannot quote is not finished, nor is one that still has a part without an answer. A step is finished when what it asks for has happened, however it came about: found, learned, delivered, settled, or made impossible to need because the party resolved it another way. Working toward a step is not the step, and neither is planning it, being offered it or hearing of it. An act or a chapter ending finishes no quest by itself. ${GUESS_IS_NOT_EVENT} Reply [] when none is.
lost: a step of each quest that can never be finished now, or that the party turned down for good, with the quote that shows it. Putting it off is not turning it down. Reply [] when there is none.
told: first, a step of each quest marked [plan] that the party knows of: somebody asked it of them, they took it on, or they set out to do it themselves; the quote shows it. Hearing a name or seeing a place that belongs to it is not knowing of the quest. Leave out every [plan] quest the party does not know of. Second, a step of any other listed quest whose words are no longer true to the story (another person, place or aim than the story gave it); leave out one that merely could be worded better. For each, title and goal are the quest as the party would write it in their own log: only what they have learned, no secret, no hint of what lies ahead, no note for the GM.
taken: the jobs somebody asked of the party and the party agreed to take, or that they set themselves and are still pursuing, when they are on no quest listed above: a short title, and as goal one line saying what is to be done, for whom, and what was promised for it; and as pay the coin promised for it, as the story gave it and by whom ("50 gp each from Mira", or "200 gp from Mira" for a sum to share), or "" when no coin was named. Only what is still open. Reply [] when there is none, when the party did not agree, or when a listed quest already covers it.
promised: for a listed quest with no pay beside it, the number of any step of it and the coin somebody has promised the party for it, written the same way. Only an amount the story names; coin already handed over counts as part of it. Reply [] when there is none.`;

// How much of the story each reading is given. The one that reads for the
// whole log is asked for by hand and rarely, so it reads far more.
type Reach = { chapters: number; chapterChars: number; chaptersChars: number; tailMessages: number; tailChars: number; passages: { passageChars: number; totalChars: number; perStep: number } };
const NEWEST: Reach = { chapters: 8, chapterChars: 300, chaptersChars: 2_400, tailMessages: 8, tailChars: 5_000, passages: { passageChars: 360, totalChars: 6_000, perStep: 2 } };
// Between chapters: the stretch since the last reading has to be in it.
const FOLLOWING: Reach = { ...NEWEST, tailMessages: 16, tailChars: 9_000 };
const WHOLE: Reach = { chapters: 40, chapterChars: 900, chaptersChars: 24_000, tailMessages: 40, tailChars: 20_000, passages: { passageChars: 420, totalChars: 14_000, perStep: 3 } };
const QUEST_LIMIT = 40;

type ClosedChapter = { index: number; title: string; summary: string; highlights: string[]; seqStart?: number; seqEnd?: number | null };

function noteAtTable(campaignId: string, content: string) {
  const seq = tableNoteSeq(campaignId);
  const message = insertCampaignMessage({ campaignId, seq, authorType: "system", glyph: "cue-bell", content });
  publishWithSeq(campaignId, seq, "message_added", { message });
}

export type QuestChanges = {
  // Whether the storyteller answered: a reading that did not changed nothing.
  read: boolean;
  ticked: string[];
  finished: string[];
  lost: string[];
  // Jobs written down, and planned quests the party now knows of.
  added: string[];
  // Quests put into the story's words.
  reworded: string[];
  // Planned quests taken off the party's log, kept on the GM's side.
  withdrawn: string[];
};
const nothing = (): QuestChanges => ({ read: false, ticked: [], finished: [], lost: [], added: [], reworded: [], withdrawn: [] });

declare global {
  var __odmQuestReads: Map<string, Promise<unknown>> | undefined;
  var __odmQuestsReadAt: Map<string, number> | undefined;
}
const readAt = () => (globalThis.__odmQuestsReadAt ??= new Map<string, number>());

// One reading at a time per table: two answers about the same log would write
// one job down twice.
function inTurn<T>(campaignId: string, read: () => Promise<T>): Promise<T> {
  const reads = (globalThis.__odmQuestReads ??= new Map());
  const next = (reads.get(campaignId) ?? Promise.resolve()).then(read, read);
  const settled = next.catch(() => undefined).then(() => {
    if (reads.get(campaignId) === settled) {
      reads.delete(campaignId);
    }
  });
  reads.set(campaignId, settled);
  return next;
}

// A person in the GM's seat keeps their own log.
export function questsFollowStory(campaign: Campaign): boolean {
  return narratorIsAi(campaign.gameSettings.dmMode) && !hasHumanDm(campaignSeats(campaign));
}

// Runs at a chapter close, on the storyteller's queue. Returns what changed,
// for the caller's log line and the suite.
export function checkQuests(campaignId: string, chapter: ClosedChapter): Promise<QuestChanges> {
  return inTurn(campaignId, () => readQuests(campaignId, chapter, NEWEST));
}

// Between two chapter closes, which can be a whole evening apart: a quest
// finished in the first scene stood open until then. Only where calls run
// beside the storyteller (an agent program): a local model reads one prompt
// at a time, and there the chapter's close is soon enough. Never in a fight,
// and never in the way of a turn.
const FOLLOW_EVERY = 12;
export function followQuests(campaign: Campaign): Promise<QuestChanges> {
  if (!questsFollowStory(campaign) || !utilityOnAgentProgram(campaign.settings) || getActiveEncounter(campaign.id)) {
    return Promise.resolve(nothing());
  }
  const open = getOpenChapter(campaign.id);
  const from = Math.max(readAt().get(campaign.id) ?? 0, open?.seqStart ?? 0);
  const now = latestSeq(campaign.id);
  if (!open || playSince(campaign.id, from + 1).length < FOLLOW_EVERY) {
    return Promise.resolve(nothing());
  }
  readAt().set(campaign.id, now);
  return inTurn(campaign.id, () => readQuests(campaign.id, { index: open.index, title: open.title, summary: "", highlights: [], seqStart: open.seqStart, seqEnd: null }, FOLLOWING));
}

// The whole log against the whole story, asked for by whoever steers the
// table: a campaign from before the plan's quests waited for the story has
// them all on the party's log. A planned quest nothing shows the party to
// know goes back to the GM's side; nothing is deleted.
export function matchQuestsToStory(campaign: Campaign): Promise<QuestChanges> {
  const open = getOpenChapter(campaign.id);
  const chapter = open ?? { index: listChapters(campaign.id).length + 1, title: "", seqStart: 0 };
  const read = () => inTurn(campaign.id, () => readQuests(campaign.id, { index: chapter.index, title: chapter.title, summary: "", highlights: [], seqStart: chapter.seqStart, seqEnd: null }, WHOLE, true));
  if (utilityOnAgentProgram(campaign.settings)) {
    return read();
  }
  return new Promise((resolve, reject) => {
    enqueueDmJob(campaign.id, () => read().then(resolve, reject));
  });
}

// What the plan is keeping that a quest's words could give away: places on
// record nobody has been to, people the table has not met or heard of, and
// the names the arc saves for later.
function secretNames(campaign: Campaign): string[] {
  const arc = campaign.storyArc;
  return [
    ...unseenPlaces(campaign.id),
    ...listNpcs(campaign.id).filter((npc) => !npc.metAt && !npc.heardAt).map((npc) => npc.name),
    ...(arc?.saga ? spoilerTerms({ antagonist: arc.antagonist, sketches: arc.saga.sketches, finaleBoss: arc.saga.finaleBoss }, [campaign.title, campaign.description, campaign.theme].join("\n")) : []),
  ];
}

const quoted = (quest: Quest) => `${quest.title}\n${quest.objectives.map((objective) => objective.text).join("\n")}`;

async function readQuests(campaignId: string, chapter: ClosedChapter, reach: Reach, whole = false): Promise<QuestChanges> {
  const changes = nothing();
  try {
    const campaign = getCampaignById(campaignId);
    if (!campaign || !questsFollowStory(campaign)) {
      return changes;
    }
    const play = playSince(campaignId, 0);
    const began = play.at(-1)?.seq ?? 0;
    const all = listQuests(campaignId).filter((quest) => quest.status === "active");
    const plan = plannedQuests(campaignId, all);
    // On the party's log first, so a long plan never crowds them out.
    const known = all.filter((quest) => quest.visibility === "party");
    const waiting = all.filter((quest) => quest.visibility === "dm" && plan.has(quest.id));
    // The planned ones already on the party's log are asked about only when
    // the whole log is: a tick or a promise of pay shows the party knows one.
    const doubted = whole ? known.filter((quest) => plan.has(quest.id) && !quest.reward?.copper && !quest.objectives.some((objective) => objective.done)) : [];
    const planned = new Set([...waiting, ...doubted].map((quest) => quest.id));
    // A quest whose words the story has never used is not worth a line of
    // the prompt between chapters.
    const spoken = whole ? waiting : waiting.filter((quest) => passageLines([quoted(quest)], play, campaign, { ...reach.passages, perStep: 1 }).length);
    const quests = [...known, ...spoken];
    // A log longer than one list is read list by list, but only when the
    // whole of it is asked for.
    const lists: Quest[][] = [[]];
    for (const quest of quests) {
      const list = lists[lists.length - 1];
      if (list.length && questSteps([...list, quest]).length >= QUEST_CHECK_STEPS && whole) {
        lists.push([quest]);
      } else {
        list.push(quest);
      }
    }
    for (const list of lists) {
      if (!(await readList(campaignId, chapter, reach, { list, planned, whole, play, began, changes }))) {
        break;
      }
    }
  } catch (error) {
    console.error(`[quests] campaign ${campaignId}: the quest check failed`, error);
  }
  return changes;
}

type Reading = { list: Quest[]; planned: ReadonlySet<string>; whole: boolean; play: ReturnType<typeof playSince>; began: number; changes: QuestChanges };

// One list of quests, asked about and settled. False when the storyteller
// gave no answer or the story was taken back meanwhile: the rest is not asked.
async function readList(campaignId: string, chapter: ClosedChapter, reach: Reach, reading: Reading): Promise<boolean> {
  const { list, planned, whole, play, began, changes } = reading;
  const campaign = getCampaignById(campaignId);
  if (!campaign) {
    return false;
  }
  const chapters = listChapters(campaignId);
  // At a chapter's close the next one opened as this one was sealed: a quest
  // written since then waits for the next reading.
  const sealed = chapter.seqEnd === null ? "" : (chapters.find((entry) => entry.index === chapter.index + 1)?.createdAt ?? "");
  const steps = questSteps(list, sealed, planned);
  const arc = campaign.storyArc;
  const earlier = chapters.filter((entry) => entry.status === "closed" && entry.index < chapter.index).slice(-reach.chapters);
  const chapterLines: string[] = [];
  let spent = 0;
  for (const entry of [...earlier].reverse()) {
    const line = `Chapter ${entry.index}, "${entry.title}": ${(entry.summary || entry.highlights.join(" ")).slice(0, reach.chapterChars)}`;
    if (spent + line.length > reach.chaptersChars) {
      break;
    }
    chapterLines.unshift(line);
    spent += line.length;
  }
  const tail =
    chapter.seqStart === undefined
      ? ""
      : // Read by hand just after a chapter closed, the new one holds nothing
        // yet: the whole reading takes the newest lines wherever they stand.
        listMessagesInSeqRange(campaignId, whole ? 0 : chapter.seqStart, chapter.seqEnd ?? latestSeq(campaignId))
          .filter((message) => message.authorType !== "system")
          .slice(-reach.tailMessages)
          .map((message) => `${message.authorType === "dm" ? "GM" : "Player"}: ${message.content}`)
          .join("\n\n")
          .slice(-reach.tailChars);
  // The whole play, for the lines that speak of each step and for the words
  // the answer gives. A planned quest's title counts too: its goal is the
  // planner's, and the story may have used only the name.
  // What was told before a quest was made is no answer to it, but for one the
  // plan wrote: the story may have told of that one before it was filed.
  const since = steps.map((step) => (step.planned ? play : play.filter((line) => (line.at ?? "") > step.since)));
  const passages = steps.length ? passageLines(steps.map((step) => (step.planned ? `${step.quest} ${step.text}` : step.text)), play, campaign, reach.passages, since.map((lines) => lines[0]?.seq ?? Infinity)) : [];
  // What the arc itself knows is done: the beats of the act in play that
  // the story has finished, and a saga whose central conflict is settled.
  const act = arc ? currentAct(arc) : 0;
  const beatsDone = arc ? arc.beats.filter((beat) => beat.act === act && beat.status === "done").map((beat) => `- ${beat.text}${beat.detail ? ` (${beat.detail})` : ""}`) : [];
  const closed = chapter.seqEnd !== null;
  const user = [
    steps.length ? `The party's open quests:\n${renderQuestSteps(steps)}` : "The party's quest log holds no open quest.",
    passages.length ? `Lines of the play that speak of the steps:\n${passages.join("\n")}` : "",
    chapterLines.length ? `The story so far, chapter by chapter:\n${chapterLines.join("\n")}` : "",
    closed ? `The chapter that just closed, "${chapter.title}":\n${chapter.summary || chapter.highlights.join(" ") || "(no summary was written)"}` : "",
    tail ? `${closed ? "How that chapter ended" : "The newest lines of the chapter in play"}, word for word:\n${tail}` : "",
    beatsDone.length ? `What the story has finished in this act:\n${beatsDone.join("\n")}` : "",
    arc && sagaComplete(arc)
      ? `The saga "${arc.saga?.title ?? ""}" is over and its central conflict is settled${arc.saga?.concluded ? `: ${arc.saga.concluded}` : "."}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const { message, error } = await requestDmMessage(
    campaign.settings,
    [
      // A job it writes down is read on the party's log: in their language.
      { role: "system", content: withLanguage(QUEST_CHECK_SYSTEM, campaign.gameSettings.tableLanguage) },
      { role: "user", content: user },
    ],
    { meta: { task: "quest_check" }, timeoutMs: arcTextTimeoutMs() },
  );
  // A turn reverted or a chapter rewound while the call was out: its answer
  // is about a story that is gone.
  if (error || (began && !playSince(campaignId, began).some((line) => line.seq === began))) {
    return false;
  }
  const raw = stripReasoningArtifacts(typeof message?.content === "string" ? message.content : "");
  const check = parseQuestCheck(raw, steps.length);
  const language = campaign.gameSettings.tableLanguage;
  const record = storyRecord(campaign, play, "");
  const secrets = secretNames(campaign);
  const unseen = check.done.length ? unseenPlaces(campaignId) : [];
  const told = (check.told ?? []).filter((claim) => toldInPlay(claim, steps[claim.at], play, language));
  // A finished step is proved by its own words or by the ones the story has
  // just given it: the plan's may share nothing with what was played.
  const proven = (claim: StepClaim, places: readonly string[]) => {
    const lived = { ...record, play: since[claim.at] };
    const own = questUnproven(steps[claim.at].text, claim, lived, places);
    const words = own ? told.find((entry) => steps[entry.at].questId === steps[claim.at].questId) : undefined;
    return words ? questUnproven(`${words.title} ${words.goal}`, claim, lived, places) : own;
  };
  const claims = check.done.map((claim) => ({ at: claim.at, missing: proven(claim, unseen) }));
  // Turning a job down takes few words of it ("the bell is no longer your
  // concern"): one is enough, where the line itself stands and is told.
  const lost = check.lost.filter((claim) => {
    const missing = proven(claim, []);
    return missing === null || (missing === "about something else" && toldInPlay({ ...claim, title: "", goal: "" }, steps[claim.at], play, language));
  });
  if (process.env.DM_DEBUG) {
    console.log(`[dm-debug] quest check: ${raw.slice(0, 120)} -> done ${claims.map(({ at, missing }) => `${at + 1}${missing ? ` (${missing})` : ""}`).join(", ") || "none"}, told ${told.length}/${check.told?.length ?? "-"}, lost ${lost.length}/${check.lost.length}, taken ${check.taken.map((job) => job.title).join(", ") || "none"}`);
  }
  changes.read = changes.read || check.told !== null || check.done.length > 0 || check.taken.length > 0;

  // The log as it stands now: the call was out for seconds, and a quest
  // the table settled meanwhile stays as they left it.
  const t = tableT(campaign);
  let touched = false;
  const openQuest = (questId: string) => {
    const quest = getQuest(questId);
    return quest?.status === "active" ? quest : null;
  };

  // What the party knows, in the story's words. A planned quest the claim
  // proves comes onto their log, unless its words would give away what the
  // story has not said.
  for (const claim of told) {
    const step = steps[claim.at];
    const quest = openQuest(step.questId);
    if (!quest) {
      continue;
    }
    const words = retold(quest, step, claim);
    const fits = words && !givesAway(`${words.title}\n${words.objectives.map((objective) => objective.text).join("\n")}`, secrets, play) ? words : null;
    const hidden = quest.visibility === "dm";
    if (hidden && !fits && givesAway(quoted(quest), secrets, play)) {
      continue;
    }
    if (!fits && !hidden) {
      continue;
    }
    editQuest(quest.id, { ...(fits ?? {}), ...(hidden ? { visibility: "party" as const } : {}) });
    touched = true;
    if (hidden) {
      const title = fits?.title ?? quest.title;
      changes.added.push(title);
      noteAtTable(campaignId, t("New quest: {title}.", { title }));
    } else {
      changes.reworded.push(fits!.title);
    }
  }

  const byQuest = new Map<string, string[]>();
  for (const { at } of claims.filter((claim) => claim.missing === null)) {
    const step = steps[at];
    byQuest.set(step.questId, [...(byQuest.get(step.questId) ?? []), step.objectiveId]);
  }
  for (const [questId, objectiveIds] of byQuest) {
    const quest = openQuest(questId);
    // One still on the GM's side is not the party's to have finished yet: a
    // line about it would tell them of it.
    if (!quest || quest.visibility === "dm") {
      continue;
    }
    let objectives = quest.objectives;
    for (const objectiveId of objectiveIds) {
      const objective = objectives.find((entry) => entry.id === objectiveId);
      if (objective && !objective.done) {
        objectives = tickObjective(objectives, objectiveId, true);
        changes.ticked.push(objective.text);
      }
    }
    // A quest with no step written was listed by its title: finished whole.
    const allDone = objectiveIds.includes("") || (objectives.length > 0 && objectives.every((objective) => objective.done));
    if (objectives === quest.objectives && !allDone) {
      continue;
    }
    editQuest(quest.id, { objectives, ...(allDone ? { status: "done" as const } : {}) });
    touched = true;
    if (allDone) {
      changes.finished.push(quest.title);
      noteAtTable(campaignId, t("Quest finished: {title}.", { title: quest.title }));
    }
  }

  for (const claim of lost) {
    const quest = openQuest(steps[claim.at].questId);
    if (!quest || quest.visibility === "dm" || byQuest.has(quest.id)) {
      continue;
    }
    editQuest(quest.id, { status: "failed" });
    touched = true;
    changes.lost.push(quest.title);
    noteAtTable(campaignId, t("Quest lost: {title}.", { title: quest.title }));
  }

  // The planned quests the answer names nowhere, taken back to the GM's side
  // when the whole log was asked about. One it did name, on words that were
  // not found, stays: a miscopied quote is no proof that nobody knows of it.
  if (whole && check.told) {
    const named = new Set([...check.told, ...check.done, ...check.lost].map((claim) => steps[claim.at].questId));
    for (const quest of list) {
      const now = openQuest(quest.id);
      if (now && planned.has(quest.id) && now.visibility === "party" && !named.has(quest.id)) {
        editQuest(quest.id, { visibility: "dm" });
        touched = true;
        changes.withdrawn.push(quest.title);
      }
    }
  }

  // A promise the story made and nobody wrote on its quest.
  for (const { step, pay } of check.promised) {
    const quest = getQuest(steps[step].questId);
    const promise = readReward(pay);
    if (quest && quest.visibility === "party" && promise && !quest.reward?.copper) {
      promiseReward(campaign, quest.id, promise);
      touched = true;
    }
  }
  // A job done for nobody in particular pays as it is finished; one with a
  // giver waits until the party meets them (quest-reward.ts settleQuestPay).
  for (const quest of listQuests(campaignId)) {
    if (quest.status === "done" && quest.visibility === "party" && quest.reward?.copper && !quest.reward.from) {
      payQuestReward(campaign, quest.id);
    }
  }

  // At a chapter's close or between, one new job a reading: more than that in
  // one stretch of play is a model listing hopes.
  for (const job of check.taken.slice(0, whole ? undefined : 1)) {
    const now = listQuests(campaignId);
    // A job the plan holds under its own words is that quest, heard of at
    // last: shown, in the words the party took it on in.
    const own = now.find((quest) => quest.status === "active" && quest.visibility === "dm" && plannedQuests(campaignId, [quest]).has(quest.id) && jobAlreadyLogged(job, [quest], language));
    if (givesAway(`${job.title}\n${job.goal}`, secrets, play)) {
      continue;
    }
    const pay = readReward(job.pay) ?? readReward(job.goal);
    let questId: string;
    if (own) {
      editQuest(own.id, { title: job.title, objectives: normalizeObjectives([job.goal]), visibility: "party" });
      questId = own.id;
    } else if (!jobAlreadyLogged(job, now, language) && now.filter((quest) => quest.status === "active").length < QUEST_LIMIT) {
      questId = insertQuest({ campaignId, title: job.title, objectives: normalizeObjectives([job.goal]), source: "dm", visibility: "party" }).id;
    } else {
      continue;
    }
    if (pay) {
      promiseReward(campaign, questId, pay);
    }
    touched = true;
    changes.added.push(job.title);
    noteAtTable(campaignId, t("New quest: {title}.", { title: job.title }));
  }
  if (touched) {
    publishEphemeral(campaignId, "quests_updated", { at: Date.now() });
  }
  return check.told !== null || !whole;
}
