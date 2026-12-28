// Whose face the TV holds up while the narration speaks for somebody: the
// cues the server keeps as it renders a passage, the one screen the table
// follows, the pace of the faces, and who it says is rolling.
import assert from "node:assert/strict";
import { call } from "./lib/enforce-campaign.mjs";
import { suite } from "./lib/enforce-harness.mjs";
import { openWorld } from "./lib/enforce-world.mjs";

const { test, finish } = suite("test-speaking-face");
const { mp3Seconds } = await import("../src/lib/mp3-length-logic.ts");
const { cueKeeper, passageCues, speakerAt } = await import("../src/lib/tts-cues-logic.ts");
const { planSpeech, speechRequests } = await import("../src/lib/tts-segments.ts");
const { BEAT_MS, followsReader, SILENT_MS } = await import("../src/lib/dm/narration-speaker.ts");
const { faceTurnsIn, FACE_MS, LOST_MS, NARRATOR_MS } = await import("../src/app/campaigns/[campaignId]/speaking-face-logic.ts");
const { reportSpeakers } = await import("../src/app/campaigns/[campaignId]/speakingReport.ts");
const { tvRollers } = await import("../src/app/campaigns/[campaignId]/tv-rolling-logic.ts");
const { mintSession } = await import("../src/lib/auth.ts");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { subscribe } = await import("../src/lib/events.ts");
const route = await import("../src/app/api/campaigns/[campaignId]/messages/[messageId]/speaking/route.ts");

// 128 kbit/s at 48 kHz: 384 bytes and 24 ms a frame.
const mp3 = (seconds) => Buffer.concat(Array.from({ length: Math.round(seconds / 0.024) }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x94, 0]), Buffer.alloc(380)])));
const near = (value, wanted, slack = 0.05) => assert.ok(Math.abs(value - wanted) <= slack, `${value} is about ${wanted}`);

const orla = { kind: "npc", id: "npc-orla", name: "Orla" };
const corvin = { kind: "pc", id: "pc-corvin", name: "Corvin" };
const text = "The door opens. “Out with you!” says Orla. Rain comes in. “Not yet,” says Corvin.";
const lines = [{ line: "Out with you!", speaker: orla }, { line: "Not yet,", speaker: corvin }];
const requests = (cast) => speechRequests(planSpeech(text, { narratorVoice: "n", cast, lines }));

await test("an MP3's length is counted off its frames, past a tag and noise", () => {
  near(mp3Seconds(mp3(2.4)), 2.4);
  near(mp3Seconds(Buffer.concat([Buffer.from("ID3\x04\0\0\0\0\0\x05hello", "latin1"), mp3(1.2), Buffer.from("junk"), mp3(1.2)])), 2.4);
  assert.equal(mp3Seconds(Buffer.from("no sound at all")), 0);
});

await test("a voice of their own begins where its clip does", () => {
  const asked = requests([{ name: "Orla", voiceId: "o", speed: 1 }, { name: "Corvin", voiceId: "c", speed: 1 }]);
  assert.deepEqual(asked.map((request) => request.speaker), [undefined, "Orla", undefined, "Corvin", undefined]);
  const cues = passageCues(asked, [2.4, 1.2, 2.4, 1.2, 1.2].map(mp3), lines, null);
  assert.deepEqual(cues.map((cue) => cue.id), ["", "npc-orla", "", "pc-corvin", ""]);
  [0, 2.4, 3.6, 6, 7.2].forEach((at, index) => near(cues[index].at, at));
  assert.equal(speakerAt(cues, 3), "npc-orla");
  assert.equal(speakerAt(cues, 5), "");
  assert.equal(speakerAt([], 5), "");
});

await test("a line the narrator reads for somebody is placed by its words", () => {
  const asked = requests([]);
  assert.equal(asked.length, 1);
  const cues = passageCues(asked, [mp3(12)], lines, null);
  assert.deepEqual(cues.map((cue) => cue.id), ["", "npc-orla", "", "pc-corvin", ""]);
  near(cues[1].at, (12 * text.indexOf("“Out")) / text.length, 0.1);
});

await test("while a passage is rendered, who speaks is known as each clip begins", () => {
  const asked = requests([{ name: "Orla", voiceId: "o", speed: 1 }]);
  const keeper = cueKeeper(asked, lines, null);
  assert.deepEqual(keeper.add(mp3(1.2), 0), [{ at: 0, id: "" }]);
  assert.equal(keeper.add(mp3(1.2), 0), null, "more of the same clip changes nothing");
  assert.deepEqual(keeper.add(mp3(0.6), 1)?.at(-1), { at: 2.4, id: "npc-orla" });
});

await test("a stranger and a monster are nobody's face, and no cue holds a name", () => {
  const said = [{ line: "Out with you!", speaker: { kind: "monster", id: "", name: "Ghoul" } }];
  const cues = passageCues([{ text: "Out with you!", voice: "g", speed: 1, speaker: "Ghoul" }], [mp3(1.2)], said, null);
  assert.deepEqual(cues, [{ at: 0, id: "" }]);
});

await test("the first screen to begin a passage is the one followed", () => {
  const tell = (screen, state, message = "m1") => followsReader("c1", message, { screen, state });
  assert.equal(tell("a", "begins"), true);
  assert.equal(tell("b", "begins"), false);
  assert.equal(tell("b", "speaking"), false);
  assert.equal(tell("a", "speaking"), true);
  assert.equal(tell("a", "ends"), true);
  assert.equal(tell("b", "speaking"), false, "a slower screen does not take over in the middle");
  assert.equal(tell("b", "begins", "m2"), true);
});

await test("a reader that falls silent loses the passage to one still reading", () => {
  const tell = (screen, state, at) => followsReader("c2", "m1", { screen, state }, at);
  assert.equal(tell("a", "begins", 0), true);
  assert.equal(tell("a", "speaking", BEAT_MS), true);
  assert.equal(tell("b", "speaking", BEAT_MS + SILENT_MS - 1), false);
  assert.equal(tell("b", "ends", BEAT_MS + SILENT_MS), false);
  assert.equal(tell("b", "speaking", BEAT_MS + SILENT_MS), true);
  assert.equal(tell("a", "speaking", BEAT_MS + SILENT_MS + 1), false);
});

// Runs a report on a player for some seconds of made-up time.
async function reported(t, player, steps, answer = async () => new Response()) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = (_url, init) => {
    const { state, id } = JSON.parse(init.body);
    sent.push({ state, id, at: (Date.now() - 1_000_000) / 1000 });
    return answer(init);
  };
  const run = async (seconds, plays = true) => {
    for (let look = 0; look < seconds * 5; look += 1) {
      if (plays) player.currentTime += 0.2;
      t.mock.timers.tick(200);
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    }
  };
  const stop = reportSpeakers("c", "m", player, () => [{ at: 0, id: "" }, { at: 1, id: "npc-orla" }]);
  try {
    await steps(run, stop, sent);
  } finally {
    stop();
    globalThis.fetch = real;
    t.mock.timers.reset();
  }
}

const { mock } = await import("node:test");
globalThis.window ??= globalThis;

await test("a voice that goes on is reported again and again", async () => {
  await reported({ mock }, { currentTime: 0, paused: false }, async (run, stop, sent) => {
    await run(9);
    const beats = sent.filter((each) => each.id === "npc-orla");
    assert.ok(beats.length >= 4, JSON.stringify(sent));
    beats.slice(1).forEach((beat, index) => assert.ok((beat.at - beats[index].at) * 1000 < LOST_MS / 2));
  });
});

await test("a player that runs dry is nobody's voice, though it never pauses or ends", async () => {
  await reported({ mock }, { currentTime: 0, paused: false }, async (run, stop, sent) => {
    await run(1, false);
    assert.deepEqual(sent, [], "nothing before its first sound");
    await run(3);
    assert.equal(sent.at(-1).id, "npc-orla");
    await run(10, false);
    const quiet = sent.filter((each) => each.at > 4.01);
    assert.equal(quiet.at(-1).id, "");
    assert.ok(quiet.at(-1).at <= 5.3, JSON.stringify(sent));
    await run(1);
    assert.equal(sent.at(-1).id, "npc-orla", "and speaks again once the sound goes on");
  });
});

await test("a face stays grown a moment, and the narrator's few words do not shrink it", () => {
  assert.equal(faceTurnsIn({ id: "", since: 0 }, "a", 100, 100), 0);
  assert.equal(faceTurnsIn({ id: "a", since: 100 }, "b", 300, 300), FACE_MS - 200);
  assert.equal(faceTurnsIn({ id: "a", since: 0 }, "", 9000, 9000), NARRATOR_MS);
  assert.equal(faceTurnsIn({ id: "", since: 0 }, "", 5, 5), null);
  assert.equal(faceTurnsIn({ id: "a", since: 0 }, "a", 0, 0), LOST_MS);
});

await test("whoever the table waits on is rolling, and a secret roll is not even hinted at", () => {
  const card = { characterId: "h1", parkedFor: "real_dice", visibility: "public", watch: null };
  const rolling = (cards, rolls = [], shown = 0) => [...tvRollers(cards, rolls, shown)];
  assert.deepEqual(rolling([card, { ...card, characterId: "h2", parkedFor: "held" }]), ["h1", "h2"]);
  for (const visibility of ["dm", "self", "secret", "blind"]) {
    assert.deepEqual(rolling([{ ...card, visibility }], [{ roll: { characterId: "h1", visibility }, seq: 5 }]), [], visibility);
  }
  assert.deepEqual(rolling([{ ...card, parkedFor: "watch" }, { ...card, parkedFor: "opportunity" }]), []);
  const thrown = [{ roll: { characterId: "h1", visibility: "public" }, seq: 5 }];
  assert.deepEqual(rolling([], thrown, 4), ["h1"], "until its dice land");
  assert.deepEqual(rolling([], thrown, 5), []);
});

const world = await openWorld({});
const { campaignId } = world;
globalThis.__odmTestToken = mintSession(world.campaign().ownerUserId).token;

await test("the report goes out to the table, for the GM's passages alone", async () => {
  const say = (authorType) => insertCampaignMessage({ campaignId, seq: allocateSeq(campaignId), authorType, content: "Hm." });
  const heard = [];
  const stop = subscribe(campaignId, (event) => heard.push(event), world.campaign().ownerUserId, { tableScreen: true });
  const send = (message, body) => call(route, "POST", body, { campaignId, messageId: message.id });
  const passage = say("dm");
  assert.equal((await send(passage, { screen: "a", state: "begins", id: "npc-orla" })).status, 200);
  assert.equal((await send(passage, { screen: "b", state: "begins", id: "" })).status, 200);
  assert.equal((await send(passage, { screen: "a", state: "ends", id: "npc-orla" })).status, 200);
  assert.equal((await send(passage, { state: "begins" })).status, 404);
  assert.equal((await send(say("player"), { screen: "a", state: "begins", id: "" })).status, 404);
  stop();
  const sent = heard.filter((event) => JSON.stringify(event).includes("narration_speaker"));
  assert.equal(sent.length, 2, JSON.stringify(heard));
  assert.ok(JSON.stringify(sent[0]).includes("npc-orla") && !JSON.stringify(sent[1]).includes("npc-orla"));
});

finish();
