// What a blow did shows once the story has told it
// (src/app/campaigns/[campaignId]/beat-hold-logic.ts), walked with a clock of
// its own.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/register-alias.mjs", import.meta.url);

const { createBeatHold, beatListenMs } = await import("../src/app/campaigns/[campaignId]/beat-hold-logic.ts");
const { LISTENER_MS, PASSAGE_MAX_MS, VOICE_ASKED_MS, VOICE_READY_MS } = await import("../src/app/campaigns/[campaignId]/outcome-hold-logic.ts");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const foe = (id, more = {}) => ({ id, name: id, status: "alive", health: "healthy", conditions: [], conditionRounds: {}, ...more });
const fight = (enemies, more = {}) => ({ id: "e1", status: "active", round: 1, turnIndex: 0, order: [], enemies, ...more });
const sheet = (id, currentHp, more = {}) => ({ id, name: id, currentHp, maxHp: 20, tempHp: 0, conditions: [], pets: [], ...more });
const token = (id, refId, x, more = {}) => ({ id, refId, name: refId, x, y: 0, down: false, ...more });
const board = (tokens, more = {}) => ({ mapId: "m1", tokens, tokenConditions: {}, tokenHealth: {}, tokenFootprint: {}, tokenAuras: {}, tokenElevation: {}, spellZones: [], ...more });

function table({ narrated = true, voiced = true, enemyNumbers = false, encounter = fight([foe("g1"), foe("g2")]), dmStatus = "idle" } = {}) {
  let now = 0;
  let timers = [];
  let seq = 10;
  const log = [];
  const screen = { encounter: null, board: null, sheets: new Map(), verdicts: new Map(), status: "" };
  const hold = createBeatHold({
    setTimer: (run, ms) => {
      const timer = { run, at: now + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => (timers = timers.filter((each) => each !== timer)),
    enemyNumbers: () => enemyNumbers,
    show: {
      encounter: (next) => (screen.encounter = next),
      board: (next) => (screen.board = next),
      sheets: (next) => next.forEach((each) => screen.sheets.set(each.id, each)),
      rolls: (next) => next.forEach((roll) => screen.verdicts.set(roll.id, roll.success)),
      status: (state) => (screen.status = state),
      reload: () => log.push("reload"),
    },
  });
  const snapshot = (more = {}) => {
    let seen;
    hold.offerSnapshot(
      { narrated, voiced, paused: false, dmStatus, lastSeq: seq, passages: [], encounter, sheets: [sheet("wren", 20)], rolls: [], messages: [], ...more },
      (shown) => {
        seen = shown;
        screen.encounter = shown.encounter;
        shown.sheets.forEach((each) => screen.sheets.set(each.id, each));
      },
    );
    return seen;
  };
  snapshot();
  const send = (type, payload = {}, tag = type) => {
    seq += 1;
    hold.note(type, seq, payload);
    return hold.offer(type, payload, (shown) => {
      if (type === "encounter_updated") screen.encounter = shown.encounter;
      else if (type === "sheet_updated") screen.sheets.set(shown.sheet.id, shown.sheet);
      else if (type === "roll_result") {
        screen.verdicts.set(shown.roll.id, shown.roll.success);
        log.push(tag);
      } else log.push(tag);
    });
  };
  const t = {
    hold,
    log,
    screen,
    send,
    snapshot,
    foe: (id) => screen.encounter?.enemies.find((each) => each.id === id),
    status: (state) => send("dm_status", { state }, `status ${state}`),
    fight: (enemies, more) => send("encounter_updated", { encounter: enemies && fight(enemies, more) }),
    board: (next) => hold.offerBoard(next, (shown) => (screen.board = shown)),
    says: (id, content = "It falls.", authorType = "dm") => send("message_added", { message: { id, authorType, content } }, id),
    pass(ms) {
      const until = now + ms;
      for (;;) {
        const due = timers.filter((each) => each.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((each) => each !== due);
        now = due.at;
        due.run();
      }
      now = until;
    },
    // A hero's blow that fells g1, up to where the narrator writes.
    blow() {
      t.status("thinking");
      send("roll_result", { roll: { id: "r1", kind: "attack", total: 19, dc: 13, success: true } }, "attack roll");
      send("roll_result", { roll: { id: "r2", kind: "damage", total: 9, dc: null, success: null } }, "damage roll");
      send("fx", { id: "x1", kind: "death" }, "death fx");
      t.fight([foe("g1", { status: "dead", health: "down" }), foe("g2")], { turnIndex: 1 });
      t.says("s1", "The goblin dies.", "system");
      send("sheet_audit", {}, "audit");
      t.status("narrating");
    },
    tell(id = "m1", content) {
      t.says(id, content);
      t.status("idle");
    },
  };
  return t;
}

const seen = (t) => t.log.filter((entry) => !entry.startsWith("status"));

test("a blow's outcome waits for the end of the passage that tells it; the dice do not", () => {
  const t = table();
  t.blow();
  assert.deepEqual(seen(t), ["attack roll"], "the throw shows at once, and nothing it did");
  assert.equal(t.screen.verdicts.get("r1"), null, "nor whether it hit");
  assert.equal(t.foe("g1").status, "alive");
  assert.equal(t.screen.encounter.turnIndex, 1, "whose turn it is does");
  t.send("dm_delta", { text: "It" }, "words");
  t.tell();
  assert.deepEqual(seen(t), ["attack roll"], "the text does not run ahead of the voice");
  t.send("tts_stream", { messageId: "m1" });
  t.send("narration_heard", { messageId: "m1", state: "playing" });
  t.pass(20_000);
  assert.equal(t.foe("g1").status, "alive");
  t.send("narration_heard", { messageId: "m1", state: "done" });
  assert.deepEqual(seen(t).filter((each) => !/^(tts|narration)/.test(each)), ["attack roll", "damage roll", "death fx", "s1", "audit", "words", "m1"]);
  assert.equal(t.screen.verdicts.get("r1"), true);
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead");
});

test("without a voice the outcome shows as the text lands", () => {
  const t = table({ voiced: false });
  t.blow();
  t.send("dm_delta", {}, "words");
  assert.deepEqual(seen(t), ["attack roll", "words"], "the text is what tells it, so it streams");
  t.tell();
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead");
  assert.ok(t.log.includes("death fx"));
});

test("the next turn's outcome waits for its own passage", () => {
  const t = table();
  t.blow();
  t.tell("m1");
  t.send("narration_heard", { messageId: "m1", state: "playing" });
  t.status("thinking");
  t.send("sheet_updated", { sheet: sheet("wren", 4) });
  t.fight([foe("g1", { status: "dead" }), foe("g2", { status: "dead" }), foe("g3")]);
  t.send("fx", { id: "x2", kind: "attack" }, "second fx");
  t.send("narration_heard", { messageId: "m1", state: "done" });
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead", "the first is told");
  assert.equal(t.foe("g2").status, "alive", "the second is not");
  assert.equal(t.screen.sheets.get("wren").currentHp, 20);
  assert.ok(!t.log.includes("second fx"));
  assert.equal(t.screen.status, "thinking", "a passage that lands late does not say the narrator is idle");
  t.tell("m2");
  t.send("narration_heard", { messageId: "m2", state: "playing" });
  t.send("narration_heard", { messageId: "m2", state: "done" });
  t.pass(200);
  assert.equal(t.foe("g2").status, "dead");
  assert.equal(t.screen.sheets.get("wren").currentHp, 4);
});

test("nothing is stranded: each way the voice or the narrator can fail has its limit", () => {
  const shows = (t, ms, label) => {
    t.pass(ms - 1);
    assert.equal(t.foe("g1").status, "alive", `${label}: still waiting`);
    t.pass(300);
    assert.equal(t.foe("g1").status, "dead", label);
  };
  const told = () => {
    const t = table();
    t.blow();
    t.tell();
    return t;
  };
  shows(told(), VOICE_ASKED_MS, "no voice was asked for");
  let t = told();
  t.send("media_status", { kind: "tts", targetId: "m1", state: "queued" });
  shows(t, VOICE_READY_MS, "the voice never comes");
  t = told();
  t.send("tts_ready", { messageId: "m1" });
  shows(t, LISTENER_MS, "nobody plays it");
  t = told();
  t.send("narration_heard", { messageId: "m1", state: "playing" });
  shows(t, beatListenMs("It falls.".length), "nobody says it is over");
  t = told();
  t.send("media_status", { kind: "tts", targetId: "m1", state: "failed" });
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead", "the voice failed");
  t = table();
  t.blow();
  shows(t, PASSAGE_MAX_MS, "the narrator never answers");
  t.send("fx", { id: "x9", kind: "attack" }, "late fx");
  assert.ok(t.log.includes("late fx"), "and the rest of that turn shows as it happens");
});

test("a turn that halts shows what it did", () => {
  const t = table();
  t.blow();
  t.send("message_added", { message: { id: "h", authorType: "system", content: "The GM ran into a problem: no answer.", dmTurnId: "t1" } }, "halted");
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead");
  assert.ok(t.log.includes("halted"));
});

test("a break stops the clock", () => {
  const t = table();
  t.blow();
  t.tell();
  t.send("table_paused");
  t.pass(600_000);
  assert.equal(t.foe("g1").status, "alive");
  t.send("table_resumed");
  t.pass(VOICE_ASKED_MS + 200);
  assert.equal(t.foe("g1").status, "dead");
});

test("the board keeps the fallen and their health, and moves everyone else", () => {
  const t = table();
  t.board(board([token("t1", "g1", 1), token("t2", "wren", 2), token("t3", "g2", 9)], { tokenHealth: { t1: "healthy", t3: "healthy" } }));
  t.blow();
  t.board(board([token("t2", "wren", 5), token("t4", "g9", 7)], { tokenHealth: { t4: "bloodied" }, spellZones: [{ id: "web" }] }));
  const at = Object.fromEntries(t.screen.board.tokens.map((each) => [each.refId, each.x]));
  assert.deepEqual(at, { wren: 5, g9: 7, g1: 1 }, "the walk shows, the fall does not, and one out of sight is out of sight");
  assert.deepEqual(t.screen.board.tokenHealth, { t1: "healthy", t4: "bloodied" });
  assert.deepEqual(t.screen.board.spellZones, []);
  t.tell();
  t.pass(VOICE_ASKED_MS);
  assert.ok(t.log.includes("death fx"));
  assert.ok(t.screen.board.tokens.some((each) => each.refId === "g1"), "the figure is there for its own fall");
  t.pass(200);
  assert.deepEqual(t.screen.board.tokens.map((each) => each.refId), ["wren", "g9"]);
  assert.equal(t.screen.board.spellZones.length, 1);
});

test("a fallen figure stays though the board comes before the news of its fall", () => {
  const t = table();
  t.board(board([token("t1", "g1", 1), token("t3", "g2", 9)], { tokenHealth: { t1: "healthy", t3: "healthy" } }));
  t.status("thinking");
  t.board(board([token("t3", "g2", 9)], { tokenHealth: { t3: "healthy" } }));
  t.fight([foe("g1", { status: "dead" }), foe("g2")]);
  assert.deepEqual(t.screen.board.tokens.map((each) => each.refId).sort(), ["g1", "g2"]);
  assert.equal(t.screen.board.tokenHealth.t1, "healthy");
});

test("words that only say what the dice are for are shown before the throw", () => {
  const t = table();
  t.status("thinking");
  t.send("dm_delta", {}, "words");
  assert.deepEqual(seen(t), []);
  t.status("awaiting_rolls");
  assert.deepEqual(seen(t), ["words"]);
  const u = table();
  u.blow();
  u.send("dm_delta", {}, "words");
  u.status("awaiting_rolls");
  assert.ok(!u.log.includes("words"), "but not once they may tell an outcome");
});

test("a snapshot read meanwhile gives nothing away, and the table is read again after", () => {
  const t = table();
  t.blow();
  t.says("m1");
  const shown = t.snapshot({
    dmStatus: "narrating",
    encounter: fight([foe("g1", { status: "dead" }), foe("g2")]),
    sheets: [sheet("wren", 3)],
    rolls: [{ id: "r1", kind: "attack", success: true, dc: 13 }],
    messages: [{ id: "old", seq: 5, authorType: "dm" }, { id: "s1", seq: 15, authorType: "system" }, { id: "p", seq: 16, authorType: "player" }, { id: "m1", seq: 17, authorType: "dm" }],
    passages: [{ id: "m1", seq: 17, turnId: "t1", length: 9, voice: "coming" }],
  });
  assert.equal(shown.encounter.enemies[0].status, "alive");
  assert.equal(shown.sheets[0].currentHp, 20);
  assert.equal(shown.rolls[0].success, null);
  assert.deepEqual(["old", "s1", "p", "m1"].filter(shown.hides), ["s1", "m1"]);
  assert.equal(shown.trimmed, true);
  assert.ok(t.hold.hidesFall, "a refusal that names the fall would tell it");
  t.status("idle");
  t.send("narration_heard", { messageId: "m1", state: "done" });
  assert.ok(t.log.includes("reload"));
  assert.equal(t.hold.hidesFall, false);
});

test("a stream that lost the end of a turn learns it from the snapshot", () => {
  const t = table();
  t.blow();
  t.snapshot({ encounter: fight([foe("g1", { status: "dead" }), foe("g2")]), passages: [{ id: "m1", seq: 99, turnId: "t1", length: 9, voice: "over" }] });
  t.pass(200);
  assert.equal(t.foe("g1").status, "dead");
});

test("outside a fight, between turns and at a person's table nothing waits", () => {
  const idle = table();
  idle.send("sheet_updated", { sheet: sheet("wren", 9) });
  assert.equal(idle.screen.sheets.get("wren").currentHp, 9);
  const person = table({ narrated: false });
  person.blow();
  assert.equal(person.foe("g1").status, "dead");
  assert.ok(person.log.includes("death fx"));
  const quiet = table({ encounter: null });
  quiet.status("thinking");
  quiet.send("sheet_updated", { sheet: sheet("wren", 9) });
  quiet.says("s", "A door creaks.", "system");
  assert.equal(quiet.screen.sheets.get("wren").currentHp, 9);
  assert.ok(quiet.log.includes("s"));
});

test("a fight that begins within a turn keeps its first blows, not the words already on screen", () => {
  const t = table({ encounter: null });
  t.status("thinking");
  t.send("dm_delta", {}, "words");
  t.fight([foe("g1"), foe("g2")]);
  assert.equal(t.foe("g1").status, "alive");
  t.send("sheet_updated", { sheet: sheet("wren", 9) });
  t.send("dm_delta", {}, "more words");
  t.says("m1");
  t.status("idle");
  assert.deepEqual(seen(t), ["words", "more words", "m1"]);
  assert.equal(t.screen.sheets.get("wren").currentHp, 20);
  t.send("narration_heard", { messageId: "m1", state: "done" });
  assert.equal(t.screen.sheets.get("wren").currentHp, 9);
});

test("an ending that was told shows past a turn already under way", () => {
  const t = table();
  t.blow();
  t.hold.tellAll();
  t.hold.offer("encounter_updated", { encounter: null }, (shown) => (t.screen.encounter = shown.encounter), true);
  assert.equal(t.screen.encounter, null);
  assert.ok(t.log.includes("death fx"));
});

test("the seat that reads real numbers is not shown them early", () => {
  const t = table({ enemyNumbers: true, encounter: fight([foe("g1", { currentHp: 7 }), foe("g2", { currentHp: 7 })]) });
  t.status("thinking");
  t.hold.offerFight(fight([foe("g1", { currentHp: 1, health: "critical" }), foe("g2", { currentHp: 7 })]), (shown) => (t.screen.encounter = shown));
  assert.equal(t.foe("g1").currentHp, 7);
  t.tell();
  t.pass(VOICE_ASKED_MS + 1);
  assert.equal(t.foe("g1").currentHp, 1);
});

console.log(`\n${passed} passed`);
