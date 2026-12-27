// A fight's end waits for the story (src/app/campaigns/[campaignId]/
// outcome-hold-logic.ts): nothing that gives it away shows before the
// passage telling it was heard, and no wait is without an end.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/register-alias.mjs", import.meta.url);

const { aiTellsTheEnd, createOutcomeHold, FALL_MS, foesStand, listenMaxMs, LISTENER_MS, NARRATOR_GRACE_MS, PASSAGE_MAX_MS, snapshotVoice, VOICE_ASKED_MS, VOICE_READY_MS } = await import(
  "../src/app/campaigns/[campaignId]/outcome-hold-logic.ts"
);

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const goblin = (status, more = {}) => ({ id: "g1", status, ...more });
const fight = (enemies, more = {}) => ({ status: "active", enemies, order: [], ...more });

function table({ narrated = true, voiced = true, dmStatus = "awaiting_rolls", enemies = [goblin("alive")], boardViewed } = {}) {
  let now = 0;
  let timer = null;
  const shown = [];
  const reports = [];
  const hold = createOutcomeHold({
    setTimer: (run, ms) => (timer = { run, at: now + ms }),
    clearTimer: (each) => {
      if (timer === each) timer = null;
    },
    report: (id, state) => reports.push(`${id} ${state}`),
    ...(boardViewed ? { boardViewed } : {}),
  });
  hold.offerSnapshot({ narrated, voiced, dmStatus, fight: fight(enemies), lastSeq: 10, paused: false }, () => {});
  let seq = 10;
  const send = (type, payload = {}, tag = type) => hold.offer(type, (seq += 1), payload, () => shown.push(tag));
  return {
    hold,
    shown,
    reports,
    send,
    pass(ms) {
      now += ms;
      if (timer && timer.at <= now) {
        const due = timer;
        timer = null;
        due.run();
      }
    },
    // The last blow, as the server publishes it.
    win() {
      send("roll_result", {}, "roll");
      send("encounter_updated", { encounter: fight([goblin("dead")]) }, "foe falls");
      send("message_added", { message: { id: "s1", authorType: "system", content: "The fight is over." }, fightOver: true }, "over line");
      send("sheet_audit", {}, "xp");
      send("level_up_available", {}, "level");
      send("encounter_summary", {}, "summary");
      send("floor_changed", { floor: { mode: "open" } }, "floor");
      send("encounter_updated", { encounter: null }, "fight gone");
      send("ambience_changed", {}, "music");
    },
    // A turn's close, as the server publishes it.
    tell(id = "m1", content = "The goblin falls.") {
      send("message_added", { message: { id, authorType: "dm", content } }, `told ${id}`);
      send("dm_status", { state: "idle" });
    },
  };
}
const ALL = ["foe falls", "over line", "xp", "level", "summary", "floor", "fight gone", "music"];

test("the end shows once the passage telling it was heard, in the order it happened", () => {
  const t = table();
  t.win();
  assert.deepEqual(t.shown, ["roll"], "the blow's own dice show, nothing they led to does");
  t.send("dm_status", { state: "narrating" });
  t.pass(60_000);
  t.send("message_added", { message: { id: "p", authorType: "player", content: "Yes!" } }, "chat");
  t.tell();
  t.send("media_status", { kind: "tts", targetId: "m1", state: "queued" });
  t.send("tts_stream", { messageId: "m1" });
  t.hold.playing("m1");
  t.pass(30_000);
  t.send("tts_ready", { messageId: "m1" });
  assert.ok(!ALL.some((each) => t.shown.includes(each)));
  assert.ok(t.shown.includes("chat"), "talk is not held");
  assert.ok(!t.shown.includes("told m1"), "the words wait for the voice");
  assert.ok(t.shown.includes("tts_stream"), "the voice itself is not held");
  t.hold.done("m1");
  assert.deepEqual(t.shown.slice(-ALL.length - 1), [...ALL, "told m1"]);
  assert.deepEqual(t.reports, ["m1 playing", "m1 done"]);
});

test("a passage's opening, read before it lands, is not the passage", () => {
  const t = table();
  t.send("dm_status", { state: "narrating" });
  t.send("tts_stream", { messageId: "opening-1" });
  t.hold.playing("opening-1");
  t.win();
  t.pass(NARRATOR_GRACE_MS * 2);
  t.tell();
  t.send("media_status", { kind: "tts", targetId: "m1", state: "queued" });
  t.hold.done("opening-1");
  t.send("narration_heard", { messageId: "opening-1", state: "done" });
  t.pass(20_000);
  assert.ok(t.hold.holding, "the gap before the rest keeps the end back");
  t.send("tts_stream", { messageId: "m1" });
  t.hold.playing("m1");
  t.pass(LISTENER_MS + 1);
  assert.ok(t.hold.holding);
  t.hold.done("m1");
  assert.ok(!t.hold.holding);
  assert.deepEqual(t.reports, ["m1 playing", "m1 done"]);
});

test("a screen without sound follows the one that reads", () => {
  const t = table();
  t.win();
  t.send("dm_status", { state: "narrating" });
  t.tell();
  t.send("tts_stream", { messageId: "m1" });
  t.send("narration_heard", { messageId: "m1", state: "playing" });
  t.pass(LISTENER_MS + 1);
  assert.ok(t.hold.holding);
  t.send("narration_heard", { messageId: "m1", state: "done" });
  assert.ok(t.shown.includes("summary"));
});

test("a screen reading it itself is not cut short by one that finished first", () => {
  const t = table();
  t.win();
  t.send("dm_status", { state: "narrating" });
  t.tell();
  t.send("tts_stream", { messageId: "m1" });
  t.hold.playing("m1");
  t.send("narration_heard", { messageId: "m1", state: "done" });
  assert.ok(t.hold.holding);
  t.hold.done("m1");
  assert.ok(!t.hold.holding);
});

test("without a voice the end shows as the text lands", () => {
  const t = table({ voiced: false });
  t.win();
  t.send("dm_status", { state: "narrating" });
  assert.ok(t.hold.holding);
  t.tell();
  assert.ok(t.shown.includes("summary"));
});

test("every wait has an end", () => {
  const quiet = table({ dmStatus: "idle" });
  quiet.win();
  quiet.pass(NARRATOR_GRACE_MS);
  assert.ok(!quiet.hold.holding, "nobody narrates");

  const stuck = table();
  stuck.win();
  stuck.send("dm_status", { state: "thinking" });
  stuck.pass(PASSAGE_MAX_MS);
  assert.ok(!stuck.hold.holding, "the passage never comes");

  const gaveUp = table();
  gaveUp.win();
  gaveUp.send("dm_status", { state: "thinking" });
  gaveUp.send("dm_status", { state: "idle" });
  gaveUp.pass(NARRATOR_GRACE_MS);
  assert.ok(!gaveUp.hold.holding, "the narrator stops without a word");

  const steps = [
    [VOICE_ASKED_MS, () => {}],
    [VOICE_READY_MS, (t) => t.send("media_status", { kind: "tts", targetId: "m1", state: "generating" })],
    [LISTENER_MS, (t) => t.send("tts_stream", { messageId: "m1" })],
    [listenMaxMs("The goblin falls.".length), (t) => t.send("narration_heard", { messageId: "m1", state: "playing" })],
  ];
  steps.forEach(([limit], at) => {
    const t = table();
    t.win();
    t.send("dm_status", { state: "narrating" });
    t.tell();
    for (const [, step] of steps.slice(0, at + 1)) step(t);
    t.pass(limit - 1);
    assert.ok(t.hold.holding, `step ${at} still waits`);
    t.pass(1);
    assert.ok(!t.hold.holding, `step ${at} ends`);
  });
});

test("a voice that fails or is skipped and a halted turn end it at once", () => {
  for (const state of ["failed", "skipped"]) {
    const t = table();
    t.win();
    t.send("dm_status", { state: "narrating" });
    t.tell();
    t.send("media_status", { kind: "tts", targetId: "m1", state });
    assert.ok(!t.hold.holding, state);
  }
});

test("the passage still being read as the last blow falls is not the one that tells it", () => {
  for (const dmStatus of ["awaiting_rolls", "idle"]) {
    const t = table({ dmStatus: "idle" });
    t.send("dm_status", { state: "thinking" });
    t.tell("m0", "Roll your damage.");
    t.send("media_status", { kind: "tts", targetId: "m0", state: "queued" });
    t.send("tts_stream", { messageId: "m0" });
    t.hold.playing("m0");
    t.send("dm_status", { state: dmStatus });
    t.win();
    t.send("dm_status", { state: "narrating" });
    t.hold.done("m0");
    t.pass(60_000);
    assert.ok(t.hold.holding, `the end waits for its own passage (${dmStatus})`);
    t.tell();
    t.send("media_status", { kind: "tts", targetId: "m1", state: "queued" });
    t.send("tts_stream", { messageId: "m1" });
    t.hold.playing("m1");
    assert.ok(t.hold.holding);
    t.hold.done("m1");
    assert.ok(!t.hold.holding);
  }
});

test("a line of the turn's own ahead of its narration, and the turns after it", () => {
  const t = table();
  t.win();
  t.send("dm_status", { state: "narrating" });
  t.send("message_added", { message: { id: "line", authorType: "dm", content: "Run!" } }, "line");
  t.pass(60_000);
  assert.ok(t.hold.holding, "a line in the middle of the turn is not its end");
  t.tell();
  for (const id of ["m1", "line"]) t.send("media_status", { kind: "tts", targetId: id, state: "queued" });
  t.send("tts_stream", { messageId: "m1" });
  t.hold.playing("m1");
  t.send("dm_status", { state: "thinking" });
  t.hold.done("m1");
  assert.ok(t.hold.holding, "the line is still to be read");
  t.send("tts_stream", { messageId: "line" });
  t.hold.playing("line");
  t.hold.done("line");
  assert.ok(!t.hold.holding, "and the next turn is not waited for");
});

test("a fight that ends as its turn closes waits for the passage just landed", () => {
  const t = table({ dmStatus: "idle" });
  t.send("dm_status", { state: "thinking" });
  t.tell();
  t.win();
  t.send("media_status", { kind: "tts", targetId: "m1", state: "queued" });
  t.send("tts_stream", { messageId: "m1" });
  t.hold.playing("m1");
  t.pass(60_000);
  assert.ok(t.hold.holding);
  t.hold.done("m1");
  assert.ok(!t.hold.holding);
});

test("dice the narrator asks for on the way do not show the end", () => {
  const t = table();
  t.win();
  t.send("dm_status", { state: "rolling" });
  t.send("dm_status", { state: "awaiting_rolls" });
  t.send("roll_pending", {}, "card");
  t.pass(60_000);
  assert.ok(t.hold.holding && t.shown.includes("card"), "the card itself shows");
});

test("a fight that goes on is shown going on", () => {
  const more = table();
  more.send("encounter_updated", { encounter: fight([goblin("dead")]) }, "foe falls");
  more.send("encounter_updated", { encounter: fight([goblin("dead"), { id: "g2", status: "alive" }]) }, "more come");
  assert.deepEqual(more.shown, ["foe falls", "more come"]);

  const unseen = table();
  unseen.send("encounter_updated", { encounter: fight([goblin("dead")]) }, "foe falls");
  unseen.send("floor_changed", { floor: { mode: "initiative" } }, "next turn");
  assert.deepEqual(unseen.shown, ["foe falls", "next turn"]);

  const one = table({ enemies: [goblin("alive"), { id: "g2", status: "alive" }] });
  one.send("encounter_updated", { encounter: fight([goblin("dead"), { id: "g2", status: "alive" }]) }, "one of two");
  assert.deepEqual(one.shown, ["one of two"], "a foe who is not the last falls in plain sight");
});

test("a fight called off by hand, and one a person runs, keep nothing back", () => {
  const off = table();
  off.send("encounter_updated", { encounter: null, calledOff: true }, "gone");
  assert.deepEqual(off.shown, ["gone"]);
  const person = table({ narrated: false });
  person.win();
  assert.ok(ALL.every((each) => person.shown.includes(each)));
});

test("a truce the narrator settles is held from its first line", () => {
  const t = table({ dmStatus: "rolling" });
  t.send("message_added", { message: { id: "s1", authorType: "system", content: "The fight is over." }, fightOver: true }, "over line");
  t.send("message_translated", { messageId: "s1" }, "its translation");
  assert.deepEqual(t.shown, []);
});

test("an answer fetched ahead of its event is held too", () => {
  const t = table();
  let up = true;
  t.hold.offerBoard(false, () => (up = false));
  assert.ok(up && t.hold.holding);
  t.hold.release();
  assert.ok(!up);
});

test("a snapshot read while the end is held waits with it, and one of a fight does not", () => {
  const t = table();
  t.win();
  const next = { narrated: true, voiced: true, dmStatus: "narrating", fight: null, lastSeq: 17, paused: false };
  t.hold.offerSnapshot(next, () => t.shown.push("snapshot"));
  assert.deepEqual(t.shown, ["roll"]);
  t.hold.offerSnapshot({ ...next, dmStatus: "idle" }, () => t.shown.push("later snapshot"));
  t.pass(NARRATOR_GRACE_MS);
  assert.deepEqual(t.shown, ["roll", "later snapshot", "fight gone", "music"], "with only what came after it on top");

  const on = table();
  on.win();
  on.hold.offerSnapshot({ ...next, fight: fight([goblin("alive")]) }, () => on.shown.push("snapshot"));
  assert.ok(!on.hold.holding && on.shown.includes("snapshot"));
});

// A tablet that wakes while the TV still reads: the reading was told by events
// nobody repeats, and the end showed there within seconds.
test("a screen that lost its stream follows the reading from the snapshot", () => {
  const passage = (voice, more = {}) => ({ id: "m1", seq: 30, turnId: "t1", length: 400, voice, ...more });
  const next = { narrated: true, voiced: true, dmStatus: "idle", fight: null, lastSeq: 40, paused: false };
  const away = () => {
    const t = table();
    t.win();
    t.send("dm_status", { state: "narrating" });
    return t;
  };
  for (const replayFirst of [false, true]) {
    const t = away();
    if (replayFirst) t.send("message_added", { message: { id: "m1", authorType: "dm", content: "x".repeat(400) } }, "told m1");
    t.hold.offerSnapshot({ ...next, passages: [passage("heard")] }, () => t.shown.push("snapshot"));
    t.pass(60_000);
    assert.ok(t.hold.holding, "the TV still reads");
    // The same snapshot again does not start the limit over.
    t.hold.offerSnapshot({ ...next, passages: [passage("heard")] }, () => t.shown.push("snapshot"));
    t.send("narration_heard", { messageId: "m1", state: "done" });
    assert.ok(!t.hold.holding);
    assert.equal(t.shown.filter((each) => each === "snapshot").length, 1);
    assert.ok(!t.shown.includes("summary"), "the snapshot holds what came before it");
  }
  const over = away();
  over.hold.offerSnapshot({ ...next, passages: [passage("over")] }, () => over.shown.push("snapshot"));
  assert.ok(!over.hold.holding, "read to its end while this screen was away");

  const later = away();
  later.hold.offerSnapshot({ ...next, dmStatus: "thinking", passages: [passage("over"), passage("coming", { id: "m2", seq: 35, turnId: "t2" })] }, () => {});
  assert.ok(!later.hold.holding, "a later turn is not the ending");

  const before = away();
  before.hold.offerSnapshot({ ...next, dmStatus: "narrating", passages: [passage("over", { seq: 5 })] }, () => {});
  before.pass(60_000);
  assert.ok(before.hold.holding, "a passage from before the last blow does not tell it");
  assert.deepEqual([snapshotVoice("playing", true), snapshotVoice("done", true), snapshotVoice(undefined, true), snapshotVoice(undefined, false)], ["heard", "over", "ready", "coming"]);
});

test("events replayed behind a waiting snapshot are not laid over it", () => {
  const t = table();
  t.win();
  t.hold.offerSnapshot({ narrated: true, voiced: true, dmStatus: "narrating", fight: null, lastSeq: 40, paused: false }, () => t.shown.push("snapshot"));
  t.hold.offer("encounter_updated", 12, { encounter: null }, () => t.shown.push("old fight"));
  t.hold.offer("sheet_audit", 41, {}, () => t.shown.push("news"));
  t.hold.release();
  assert.deepEqual(t.shown, ["roll", "snapshot", "news"]);
});

test("a board fetched while the end is held survives a snapshot, which does not carry it", () => {
  const t = table();
  t.win();
  let up = true;
  t.hold.offerBoard(false, () => (up = false));
  t.hold.offerSnapshot({ narrated: true, voiced: true, dmStatus: "narrating", fight: null, lastSeq: 40, paused: false }, () => {});
  t.hold.release();
  assert.ok(!up);
});

test("the end is held where the AI tells it, also at a table a person steers", () => {
  assert.deepEqual(["ai", "steered", "assisted", "human", undefined].map(aiTellsTheEnd), [true, true, false, false, false]);
});

test("reading aloud switched on since the page loaded counts", () => {
  const t = table({ voiced: false });
  t.send("campaign_updated", { gameSettings: { ttsEnabled: true } });
  t.win();
  t.send("dm_status", { state: "narrating" });
  t.tell();
  assert.ok(t.hold.holding);
});

test("a break stops the clock", () => {
  const t = table();
  t.win();
  t.send("table_paused");
  t.pass(PASSAGE_MAX_MS * 2);
  assert.ok(t.hold.holding);
  t.send("table_resumed");
  t.pass(PASSAGE_MAX_MS);
  assert.ok(!t.hold.holding);
});

test("who still stands: a knocked-out or turned creature does not, a hero turned foe does", () => {
  assert.equal(foesStand(fight([goblin("alive", { knockedOut: true })])), false);
  assert.equal(foesStand(fight([goblin("alive")], { sides: { g1: "party" } })), false);
  assert.equal(foesStand(fight([], { order: [{ kind: "pc", id: "h" }], sides: { h: "foe" } })), true);
  assert.equal(foesStand(null), false);
});

// The last blow with its fall, as a board gets them.
const winOnBoard = (t) => {
  t.win();
  t.send("fx", { id: "a", kind: "attack" }, "late swing");
  t.send("fx", { id: "d", kind: "death" }, "fall");
};
const ending = (t) => t.shown.filter((each) => !["dm_status", "table_paused"].includes(each));

test("on an addon's view the last foe falls once the story is told, and the rest follows a moment later", () => {
  const t = table({ boardViewed: () => true });
  winOnBoard(t);
  t.send("dm_status", { state: "narrating" });
  t.tell();
  t.hold.playing("m1");
  assert.deepEqual(ending(t), ["roll"], "nothing falls while the passage is read");
  t.hold.done("m1");
  assert.deepEqual(ending(t), ["roll", "fall"], "the fall alone shows first, without the blow's own flash");
  t.send("sheet_updated", {}, "late sheet");
  t.send("dm_status", { state: "thinking" });
  t.send("table_paused");
  t.pass(FALL_MS - 1);
  assert.deepEqual(ending(t), ["roll", "fall"]);
  t.pass(1);
  assert.ok(!t.hold.holding);
  assert.deepEqual(t.shown.filter((each) => ALL.includes(each)), ALL);
  assert.equal(t.shown.filter((each) => each === "fall").length, 1);
  assert.ok(t.shown.includes("late sheet"));
});

test("without such a view the end shows at once, and no fall is replayed", () => {
  const t = table();
  winOnBoard(t);
  t.send("dm_status", { state: "narrating" });
  t.tell();
  t.hold.playing("m1");
  t.hold.done("m1");
  assert.ok(!t.hold.holding);
  assert.ok(!t.shown.includes("fall"));
  assert.deepEqual(t.shown.filter((each) => ALL.includes(each)), ALL);
});

test("a view with nobody left to fall keeps nothing longer (they fled)", () => {
  const t = table({ boardViewed: () => true });
  t.win();
  t.send("dm_status", { state: "narrating" });
  t.tell();
  t.hold.playing("m1");
  t.hold.done("m1");
  assert.ok(!t.hold.holding);
});

test("a fight that goes on while the last foe falls shows at once", () => {
  const u = table({ boardViewed: () => true });
  winOnBoard(u);
  u.send("dm_status", { state: "narrating" });
  u.tell();
  u.hold.playing("m1");
  u.hold.done("m1");
  assert.ok(u.hold.holding);
  u.send("encounter_updated", { encounter: fight([goblin("alive", { id: "g2" })]) }, "new fight");
  assert.ok(!u.hold.holding);
  assert.equal(u.shown.at(-1), "new fight");
  u.pass(FALL_MS);
  assert.equal(u.shown.at(-1), "new fight", "the old limit does nothing more");
});

console.log(`\n${passed} outcome hold tests passed`);
