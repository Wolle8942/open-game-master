// The quest log is what the party knows and has lived (a table's report of
// 2026-12-30: its quests did not match the story they had played). The plan's
// quests wait on the GM's side until the story puts them to the party, come
// onto the log in the story's words, are lost when the party turns them down,
// and a log from before all this is put right on request, with nothing
// deleted and nothing given away.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-quests-follow-"));
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
register("./lib/register-alias.mjs", import.meta.url);

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`ok: ${name}`);
};

let answer = () => "{}";
const asked = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    if (!req.url.endsWith("/chat/completions")) {
      res.writeHead(404).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const user = String(body.messages?.[1]?.content ?? "");
    asked.push(user);
    const said = answer(user);
    const content = typeof said === "string" ? said : JSON.stringify(said);
    if (body.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }));
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const { createUser } = await import("../src/lib/db/users.ts");
const { allocateSeq, createCampaign, getCampaignById, setCampaignStatus, setDmMode, setStoryArc, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { ensureOpenChapter } = await import("../src/lib/db/chapters.ts");
const { insertCampaignMessage, listMessagesPage } = await import("../src/lib/db/messages.ts");
const { upsertNpc } = await import("../src/lib/db/npcs.ts");
const { insertQuest, listQuests } = await import("../src/lib/db/quests.ts");
const { setPlannedArc } = await import("../src/lib/db/quest-arc.ts");
const { upsertPrepCards } = await import("../src/lib/db/prep-cards.ts");
const { handleSetQuest } = await import("../src/lib/dm/binder-tools.ts");
const { normalizeStoryArc } = await import("../src/lib/dm/arc-logic.ts");
const { checkQuests, followQuests, matchQuestsToStory } = await import("../src/lib/dm/quest-check.ts");
const { normalizeObjectives, questsVisibleTo, renderQuestsForPrompt } = await import("../src/lib/dm/quest-logic.ts");

const lead = createUser("lead", "x", { isAdmin: true });
const arc = () =>
  normalizeStoryArc({
    premise: "Eine Stadt am Fluss.",
    stakes: "Die Stadt versinkt.",
    antagonist: "Baron Morvath",
    beats: [{ text: "Die Glocke schweigt", status: "active" }, { text: "Das Wasser steigt" }],
    subArcs: [
      { id: "sa1", name: "Die stumme Glocke", goal: "Finde heraus, warum die Glocke schweigt.", hook: "Der Baron", beats: [], status: "active" },
      { id: "sa2", name: "Das Erbe der Müllerin", goal: "Hilf der Müllerin Hedda, ihr Erbe zurückzubekommen.", hook: "Geheim", beats: [], status: "active" },
      { id: "sa3", name: "Der verschwundene Lehrling", goal: "Suche den Lehrling des Schmieds in den Tunneln.", hook: "Geheim", beats: [], status: "active" },
    ],
  });
function table(title) {
  const campaign = createCampaign(lead.id, { title, description: "Ein Test.", theme: "Fluss", maxPlayers: 4, startingLevel: 1, difficulty: "normal", gameSettings: { ttsEnabled: false, tableLanguage: "german" } });
  updateStorySettings(campaign.id, { textProvider: "custom", customBaseUrl: `http://127.0.0.1:${server.address().port}/v1`, customModel: "fake", imageGenerationEnabled: false, autoImages: false });
  setCampaignStatus(campaign.id, "active");
  ensureOpenChapter(campaign.id);
  const say = (author, content) => insertCampaignMessage({ campaignId: campaign.id, seq: allocateSeq(campaign.id), authorType: author, userId: author === "player" ? lead.id : null, characterId: null, content });
  return {
    id: campaign.id,
    live: () => getCampaignById(campaign.id),
    say,
    row: (title) => listQuests(campaign.id).find((quest) => quest.title === title),
    party: () => questsVisibleTo(listQuests(campaign.id), false).map((quest) => quest.title),
    notes: () => listMessagesPage(campaign.id, 0, 500).filter((message) => message.authorType === "system").map((message) => message.content).join("\n"),
  };
}
const stepOf = (user, words) => Number((user.match(new RegExp(`^(\\d+)\\. [^\\n]*${words}`, "m")) ?? [])[1]);
const empty = { done: [], lost: [], told: [], taken: [], promised: [] };
const chapter = { index: 1, title: "Am Fluss", summary: "", highlights: [], seqStart: 0, seqEnd: null };

try {
  {
    const game = table("Geplant");
    setPlannedArc(game.id, arc(), null, true);
    assert.deepEqual(game.party(), ["Die stumme Glocke"], "only the job the premise opens on is on the party's log");
    assert.equal(listQuests(game.id).length, 3, "the storyteller has them all");
    assert.match(renderQuestsForPrompt(listQuests(game.id)), /a \[GM only\] one they have not heard of[\s\S]*\[GM only\] Das Erbe der Müllerin/);
    const later = table("Später");
    setPlannedArc(later.id, arc(), null, false);
    assert.deepEqual(later.party(), [], "planned in the middle of play, none is known yet");
    ok("a plan's quests wait on the GM's side");

    // The story puts one to the party, as a question and in other words.
    game.say("player", "Ich grüße die Frau am Mühlrad.");
    game.say("dm", "Die Müllerin Hedda ringt die Hände. „Mein Bruder hat die Mühle verspielt. Würdet ihr mir den Schuldschein zurückholen?“");
    game.say("player", "Wir holen den Schuldschein.");
    game.say("dm", "Hedda atmet auf und weist euch den Weg zum Hafen.");
    answer = (user) => ({
      ...empty,
      told: [
        { step: stepOf(user, "Müllerin"), quote: "Würdet ihr mir den Schuldschein zurückholen?", title: "Heddas Schuldschein", goal: "Hol Hedda den Schuldschein ihres Bruders zurück." },
        { step: stepOf(user, "Lehrling"), quote: "Der Lehrling ist seit Tagen fort.", title: "", goal: "" },
      ],
    });
    asked.length = 0;
    const changes = await checkQuests(game.id, chapter);
    assert.match(asked[0], /Quest: Das Erbe der Müllerin \[plan\]/);
    assert.doesNotMatch(asked[0], /Lehrling/, "one the play never spoke of is not asked about between times");
    assert.deepEqual(changes.added, ["Heddas Schuldschein"]);
    assert.deepEqual(game.party(), ["Die stumme Glocke", "Heddas Schuldschein"]);
    assert.equal(game.row("Heddas Schuldschein").objectives[0].text, "Hol Hedda den Schuldschein ihres Bruders zurück.");
    assert.equal(game.live().storyArc.subArcs[1].name, "Heddas Schuldschein", "the arc calls it that too");
    assert.match(game.notes(), /Neue Quest: Heddas Schuldschein\./);
    assert.doesNotMatch(game.notes(), /Lehrling/);
    ok("a planned quest comes onto the log when the story has put it to the party, in the story's words");

    // Finished on words that share nothing with the plan's, and turned down.
    game.say("dm", "Am Hafen drückt euch der Wirt den Schuldschein in die Hand, und Hedda zerreißt ihn vor euren Augen.");
    game.say("player", "Mit der Glocke wollen wir nichts zu tun haben, das sagen wir dem Küster.");
    game.say("dm", "Der Küster nickt müde. Die Glocke ist nicht länger eure Sache.");
    game.say("player", "Weiter.");
    answer = (user) => ({ ...empty, done: [{ step: stepOf(user, "Schuldschein"), quote: "Hedda zerreißt ihn vor euren Augen" }], lost: [{ step: stepOf(user, "Glocke"), quote: "Die Glocke ist nicht länger eure Sache." }] });
    const ended = await checkQuests(game.id, chapter);
    assert.deepEqual([ended.finished, ended.lost], [["Heddas Schuldschein"], ["Die stumme Glocke"]]);
    assert.equal(game.row("Die stumme Glocke").status, "failed");
    assert.equal(game.live().storyArc.subArcs[0].status, "abandoned", "and the storyteller stops steering to it");
    assert.match(game.notes(), /Quest verloren: Die stumme Glocke\./);

    // The storyteller names one the party has just taken on.
    handleSetQuest(game.live(), JSON.stringify({ title: "Der verschwundene Lehrling" }));
    assert.ok(game.party().includes("Der verschwundene Lehrling"), "set_quest puts it on the party's log");
    ok("a quest is finished in the story's words, lost when it is turned down, and shown when the storyteller names it");
  }

  {
    // A campaign from before: every planned quest stands on the party's log.
    const game = table("Von früher");
    setStoryArc(game.id, arc());
    upsertPrepCards(game.id, [{ cardId: "c1", sourceId: "", sourceTitle: "Buch", kind: "hook", title: "Der Schatz unter dem Turm", body: "", role: "quest" }]);
    insertQuest({ campaignId: game.id, title: "Der Schatz unter dem Turm", source: "dm", visibility: "party" });
    insertQuest({ campaignId: game.id, title: "Tante Berta besuchen", objectives: normalizeObjectives(["Bring Berta Kuchen."]), source: "dm", visibility: "party" });
    assert.equal(game.party().length, 5);
    game.say("dm", "Der Küster fleht euch an: „Findet heraus, warum unsere Glocke schweigt!“");
    game.say("player", "Das tun wir. Und Tante Berta besuchen wir auch.");
    game.say("dm", "Auf dem Markt bittet euch Fischer Jorn, sein Netz zu suchen, und ihr schlagt ein.");
    game.say("player", "Los geht es.");

    // No answer, or half of one, changes nothing.
    for (const reply of ["Ich kann das nicht.", '{"done": [']) {
      answer = () => reply;
      assert.equal((await matchQuestsToStory(game.live())).read, false);
      assert.equal(game.party().length, 5, "nothing changed");
    }
    ok("a reply that cannot be read changes no quest");

    answer = (user) => ({
      ...empty,
      told: [
        { step: stepOf(user, "Glocke"), quote: "Findet heraus, warum unsere Glocke schweigt!", title: "", goal: "" },
        // Named, on words nobody said: left as it is.
        { step: stepOf(user, "Müllerin"), quote: "Die Müllerin bat euch gestern um Hilfe.", title: "", goal: "" },
      ],
      taken: [{ title: "Jorns Netz", goal: "Such dem Fischer Jorn sein Netz.", pay: "" }, { title: "Baron Morvath stürzen", goal: "Stürzt Baron Morvath.", pay: "" }],
    });
    upsertNpc({ campaignId: game.id, name: "Baron Morvath" });
    const before = listQuests(game.id).map((quest) => quest.id);
    asked.length = 0;
    const changes = await matchQuestsToStory(game.live());
    assert.match(asked[0], /Quest: Der Schatz unter dem Turm \[plan\]/, "the storyboard's quests are the plan's too");
    assert.match(asked[0], /Quest: Tante Berta besuchen\n/, "one written in play is not");
    assert.deepEqual(changes.withdrawn.sort(), ["Der Schatz unter dem Turm", "Der verschwundene Lehrling"]);
    assert.deepEqual(game.party().sort(), ["Das Erbe der Müllerin", "Die stumme Glocke", "Jorns Netz", "Tante Berta besuchen"]);
    assert.ok(before.every((id) => listQuests(game.id).some((quest) => quest.id === id)), "nothing is deleted");
    assert.doesNotMatch(game.notes(), /Morvath|Schatz|Lehrling/, "and the table reads no name it has not heard");
    ok("an older log is put right on request: what nobody heard of is put away, a missing job is added");
  }

  {
    // Between chapters: only beside an agent program, every few exchanges.
    const game = table("Zwischendurch");
    setPlannedArc(game.id, arc(), null, true);
    for (let at = 0; at < 6; at += 1) {
      game.say("player", "Wir gehen weiter.");
      game.say("dm", "Der Weg führt am Fluss entlang.");
    }
    answer = () => empty;
    asked.length = 0;
    await followQuests(game.live());
    assert.equal(asked.length, 0, "a local model is asked at the chapter's close only");
    updateStorySettings(game.id, { utilityProvider: "harness" });
    await followQuests(game.live());
    assert.equal(asked.length, 1);
    assert.match(asked[0], /The newest lines of the chapter in play, word for word:/);
    await followQuests(game.live());
    assert.equal(asked.length, 1, "and not again until the story has moved on");

    const human = table("Von Hand");
    setDmMode(human.id, "human", lead.id);
    setStoryArc(human.id, arc());
    assert.equal(human.party().length, 3, "a person's own plan is theirs to show");
    assert.equal((await matchQuestsToStory(human.live())).read, false);
    assert.equal(asked.length, 1);
    ok("the log follows play between chapters, and a person's log is left alone");
  }
  console.log(`test-quests-follow-story: ${passed} checks passed`);
} finally {
  server.closeAllConnections?.();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
