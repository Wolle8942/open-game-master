// The wait between a finished reply and the narrator's voice: with an agent
// program as the reader, the checks of a passage run beside each other and
// its opening words are voiced while they do (src/lib/dm/turn-end-ahead.ts).
// The scripted fake program stands in, each run of it half a second long.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-turn-ahead-"));
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = path.join(dir, "script.json");
process.env.DM_THINKING = "0";
register("./lib/register-alias.mjs", import.meta.url);

const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { createCampaign, setCampaignStatus, updateStorySettings, allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { createSheet } = await import("../src/lib/db/sheets.ts");
const { createSheetSchema } = await import("../src/lib/schemas/sheet.ts");
const { insertCampaignMessage, getLatestDmMessage } = await import("../src/lib/db/messages.ts");
const { upsertNpc } = await import("../src/lib/db/npcs.ts");
const { handleNpcState } = await import("../src/lib/dm/npc-state-tools.ts");
const { getCampaignById } = await import("../src/lib/db/campaigns.ts");
const { startDmTurn } = await import("../src/lib/dm/turn.ts");
const { stateReaderOnce } = await import("../src/lib/dm/turn-end-ahead.ts");
const { enqueueNarrationAudio, forgetOpening, speakOpening } = await import("../src/lib/tts.ts");
const { afterOpening, settledOpening } = await import("../src/lib/tts-opening-logic.ts");
const { readerEffort } = await import("../src/lib/harness/effort-choices.ts");
const { handleMcpRequest } = await import("../src/lib/agents/mcp-server.ts");
const { removeTempDir } = await import("./lib/remove-temp-dir.mjs");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const spoken = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (req.url === "/api/mcp") {
    const response = await handleMcpRequest(
      new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: req.method === "GET" ? undefined : body }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  if (req.url === "/v1/audio/speech") {
    spoken.push({ at: Date.now(), input: JSON.parse(body.toString()).input });
    res.writeHead(200, { "content-type": "audio/mpeg" });
    res.end(Buffer.alloc(2_000, 0xff));
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ data: [], voices: ["reader"] }));
});
server.keepAliveTimeout = 0;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
process.env.HARNESS_MCP_URL = `${base}/api/mcp`;

const RUN_MS = 500;
const STORY = "Rugo rattles his chains and spits on the flagstones. The torch gutters, and somewhere below a door slams.";
fs.writeFileSync(process.env.HARNESS_FAKE_SCRIPT, JSON.stringify([[{ wait: RUN_MS }, { text: STORY }]]));

const lead = createUser("rowan", "x");
saveGlobalConfig({
  harness: { id: "claude", model: "fake-model" },
  text: { provider: "harness" },
  speech: { ttsProvider: "openai", ttsBaseUrl: `${base}/v1`, ttsModel: "test-voice", ttsVoice: "reader" },
});
const campaign = createCampaign(lead.id, {
  title: "The Cells", description: "", theme: "low fantasy", maxPlayers: 4, startingLevel: 3, difficulty: "normal",
  gameSettings: { ttsEnabled: true, ttsVoice: "reader", stages: { compaction: false } },
});
updateStorySettings(campaign.id, { textProvider: "harness", imageGenerationEnabled: false, autoImages: false });
setCampaignStatus(campaign.id, "active");
const avery = createSheet(campaign.id, lead.id, 3, createSheetSchema.parse({
  name: "Avery", race: "human", class: "rogue",
  abilities: { str: 14, dex: 17, con: 13, int: 12, wis: 12, cha: 11 },
  maxHp: 24, ac: 15, hitDice: { die: "d8", total: 3, spent: 0 },
  proficiencies: { saves: ["dex", "int"], skills: [], languages: ["common"], tools: [], armor: [], weapons: [] },
  equipment: [], gold: 5,
}));
// Somebody held, so the state guard is owed its read beside the claims read.
upsertNpc({ campaignId: campaign.id, name: "Rugo", location: "" });
handleNpcState(getCampaignById(campaign.id), JSON.stringify({ name: "Rugo", custody: "captive", heldBy: "Avery", restraint: "bound" }));

await test("the checks run beside each other, each once, and the opening is voiced meanwhile", async () => {
  insertCampaignMessage({ campaignId: campaign.id, seq: allocateSeq(campaign.id), authorType: "player", userId: lead.id, characterId: avery.id, content: "I look the prisoner over." });
  globalThis.__odmFakeHarnessLog = [];
  const lines = [];
  const log = console.log;
  console.log = (...args) => {
    lines.push(args.join(" "));
    log(...args);
  };
  await startDmTurn(campaign.id);
  const done = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 300));
  console.log = log;

  assert.ok(getLatestDmMessage(campaign.id).content.includes("Rugo rattles his chains"));
  const events = globalThis.__odmFakeHarnessLog;
  assert.equal(events.filter((entry) => entry.kind === "start").length, 3, "the story, the claims read and the state guard, and nothing twice");
  let open = 0;
  let most = 0;
  for (const { kind } of events) {
    open += kind === "start" ? 1 : kind === "close" ? -1 : 0;
    most = Math.max(most, open);
  }
  assert.ok(most >= 2, "the two checks ran at the same time");
  assert.equal(spoken.length, 1, "one short passage is one request, asked once");
  assert.ok(done - spoken[0].at >= RUN_MS / 2, "it was asked for while the checks still ran");
  assert.ok(STORY.startsWith(spoken[0].input), spoken[0].input);

  const timed = lines.filter((line) => line.startsWith("[timing]"));
  for (const step of ["task=turn", "task=claims", "task=npc_state_guard", "voice_ahead", "voice_first_sound", "voice_done"]) {
    assert.ok(timed.some((line) => line.includes(step)), `no timing for ${step}`);
  }
  assert.ok(!timed.some((line) => /Rugo|prisoner/.test(line)), "no word of the story in the timing lines");
});

await test("an opening is whole sentences of plain narration, before anybody speaks", () => {
  const first = "Der Regen trommelt auf das Vordach, und die Gasse riecht nach nassem Stein und kaltem Rauch, während ihr euch unter die Laterne drückt.";
  const second = "Hinter dem Fenster bewegt sich ein Schatten, zögert einen Moment und verschwindet dann in der Tiefe des Raums.";
  assert.equal(settledOpening(first), null, "too little yet");
  assert.equal(settledOpening(`${first} ${second}`), null, "the sentence may go on");
  assert.equal(settledOpening(`${first} ${second} Die`), `${first} ${second}`);
  assert.equal(settledOpening(`${first} Der Wirt sagt: „Kommt`), first, "the sentence that names the speaker waits");
  assert.equal(settledOpening(`${first} „Kommt`), first);
  assert.equal(settledOpening("Der Wirt sagt: „Kommt"), "", "too short to start on");
  assert.equal(settledOpening(`${first} [roll:1] ${second} Die`), "", "marks are not prose");
  assert.deepEqual(afterOpening(`${first} ${second}`, first), { said: first, rest: second });
  assert.deepEqual(afterOpening(first, first), { said: first, rest: "" }, "heard to its end, not unheard");
  assert.deepEqual(afterOpening(`${first} Anders. Ende.`, `${first} ${second}`), { said: first, rest: "Anders. Ende." }, "on from the sentence that changed");
  assert.equal(afterOpening(`Anders. ${second}`, first), null);
});

// What the table is told to play, and what each address answers with.
const { subscribe } = await import("../src/lib/events.ts");
const { liveNarrationStream } = await import("../src/lib/tts-render.ts");
const A = "Rain drums on the porch roof and the alley smells of wet stone and cold smoke while the party presses in under the only lantern still burning.";
const B = "Behind the window a shadow moves, hesitates for a moment and then slips away into the depth of the room beyond the shutters.";
const C = "Rugo rattles his chains.";
const D = "Somewhere below a door slams.";

async function play(story, words) {
  fs.writeFileSync(process.env.HARNESS_FAKE_SCRIPT, JSON.stringify(story));
  spoken.length = 0;
  const events = [];
  const stop = subscribe(campaign.id, (chunk) => {
    const type = /^event: (.*)$/m.exec(chunk)?.[1];
    if (type === "tts_stream" || type === "message_added") {
      events.push({ type, ...JSON.parse(/^data: (.*)$/m.exec(chunk)[1]) });
    }
  });
  insertCampaignMessage({ campaignId: campaign.id, seq: allocateSeq(campaign.id), authorType: "player", userId: lead.id, characterId: avery.id, content: words });
  await startDmTurn(campaign.id);
  await new Promise((resolve) => setTimeout(resolve, 300));
  stop();
  return { events, message: getLatestDmMessage(campaign.id) };
}

// Reported from play on 2026-12-26: a telling sent back to the dice was heard,
// and then its retelling, which began with the same sentences.
await test("a story told twice is heard once, since nothing is read before the checks", async () => {
  const begun = "Dust drifts through the pale light of the archive, and the shelves lean so close together that two people could hardly pass between them. Somewhere behind the third row a page is turned, slowly, by somebody who believes they are alone.";
  const roll = { call: "request_roll", args: { characterId: avery.id, kind: "skill_check", skill: "perception", difficulty: "easy" } };
  const { events, message } = await play([[{ text: `${begun} Then` }, { wait: 150 }, roll, { text: `${begun} It was only the wind.` }]], "I look around.");
  assert.deepEqual(events.filter((event) => event.type === "tts_stream").map((event) => event.messageId), [message.id]);
  assert.equal(spoken.filter((request) => request.input.includes("Dust drifts")).length, 1, JSON.stringify(spoken));
});

// The rest is for a host who asks for the voice while the story is written.
process.env.ODM_VOICE_WHILE_WRITING = "1";

await test("the opening is heard while the rest is written, and only the rest after it", async () => {
  const { events, message } = await play([[{ text: `${A} ${B} ` }, { text: C }, { wait: RUN_MS }, { text: ` ${D}` }]], "I wait and listen.");
  const heard = events.filter((event) => event.type === "tts_stream");
  assert.equal(heard.length, 2);
  assert.match(heard[0].messageId, /^opening-/);
  assert.equal(heard[1].messageId, message.id);
  const landed = events.findIndex((event) => event.type === "message_added");
  assert.ok(events.indexOf(heard[0]) < landed, "before the passage was finished");
  assert.deepEqual(spoken.map((request) => request.input), [`${A} ${B}`, `${C} ${D}`], "no word is asked for twice");
  assert.ok(liveNarrationStream(campaign.id, heard[0].messageId), "whoever has it in line can still fetch it");
  const file = path.join(process.cwd(), "public", "generated-audio", campaign.id, `${message.id}.mp3`);
  assert.equal(fs.statSync(file).size, 4_000, "the saved passage is whole");
});

// Reported from play on 2026-12-26: whenever somebody spoke right after the
// opening, everything up to that line was read twice.
await test("an opening somebody speaks right after is not read again", async () => {
  const lead1 = "The innkeeper sets down his cloth, looks from one face to the next and lowers his voice until the fire is almost louder than he is.";
  const { events, message } = await play([[{ text: `${lead1} "Nobody goes down there," ` }, { wait: RUN_MS }, { text: `Rugo says. ${D}` }]], "I ask the innkeeper about the cellar.");
  assert.equal(events.filter((event) => event.type === "tts_stream").length, 2);
  assert.equal(spoken.filter((request) => request.input.includes("sets down his cloth")).length, 1, JSON.stringify(spoken));
  assert.ok(spoken.length > 1 && spoken.some((request) => request.input.includes("Nobody goes down there")), JSON.stringify(spoken));
  assert.ok(message.content.includes("sets down his cloth"));
});

await test("the next turn starting does not make the last passage forget its opening", async () => {
  const settings = { ttsVoice: "reader" };
  const words = "The bell tolls twice across the harbour, and every gull on the pier takes wing at once into the grey morning above the masts.";
  spoken.length = 0;
  void speakOpening(campaign.id, words, settings);
  const passage = enqueueNarrationAudio(campaign.id, "m-next-turn", `${words} Then it is still.`, [], settings);
  forgetOpening(campaign.id);
  await passage;
  assert.deepEqual(spoken.map((request) => request.input), [words, "Then it is still."]);
});

await test("a passage heard whole is saved and not offered to be played again", async () => {
  const settings = { ttsVoice: "reader" };
  const words = "The tide creeps over the flagstones and takes the last of the chalk marks with it, one careful line after another, until none is left.";
  const chunks = [];
  const stop = subscribe(campaign.id, (chunk) => chunks.push(chunk));
  spoken.length = 0;
  void speakOpening(campaign.id, words, settings);
  await enqueueNarrationAudio(campaign.id, "m-heard", words, [], settings);
  stop();
  assert.equal(spoken.length, 1);
  assert.ok(!chunks.some((chunk) => chunk.startsWith("event: tts_stream") && chunk.includes("m-heard")));
  assert.ok(chunks.some((chunk) => chunk.includes("event: tts_ready") && chunk.includes('"heard":true')), "the replay button gets its file");
});

await test("a story told anew after its opening is read from its start", async () => {
  // The first telling ends in a call that rolls, so its words are withheld.
  const FRESH = "Avery eases along the wall with one hand on the cold bricks, counting the paces to the cellar hatch and listening for the guard above. Loose gravel shifts beneath a boot, and a dog lifts its head beside the well.";
  const told = "The lantern goes out. Nobody moves.";
  const roll = { call: "request_roll", args: { characterId: avery.id, kind: "skill_check", skill: "stealth", difficulty: "easy" } };
  const { events, message } = await play([[{ text: `${FRESH} Then` }, { wait: 150 }, roll, { text: told }]], "I creep closer.");
  assert.ok(message.content.includes(told) && !message.content.includes("gravel"), message.content);
  const heard = events.filter((event) => event.type === "tts_stream");
  assert.equal(heard.length, 2);
  assert.equal(spoken.at(-1).input, told);
});

await test("a question already asked is not asked again, another one is, and a failed read is", async () => {
  const asked = [];
  const read = stateReaderOnce(campaign, {}, async (messages) => {
    asked.push(messages[0].content);
    return messages[0].content === "fails" ? null : "answer";
  });
  const ask = (content) => read([{ role: "user", content }]);
  await Promise.all([ask("one"), ask("one")]);
  await ask("one");
  await ask("two");
  await ask("fails");
  await ask("fails");
  assert.deepEqual(asked, ["one", "two", "fails", "fails"]);
});

await test("a reader answers at the least effort only where the admin chose none and the program lists it", () => {
  const program = { models: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }, { id: "plain", label: "Plain", efforts: [] }], defaultEfforts: ["low", "medium", "high"] };
  const config = { model: "opus", utilityModel: "", effort: "high", utilityEffort: "" };
  assert.equal(readerEffort(program, config), "low");
  assert.equal(readerEffort(program, { ...config, model: "" }), "low");
  assert.equal(readerEffort(program, { ...config, utilityEffort: "high" }), "high", "the admin's own choice stands");
  assert.equal(readerEffort(program, { ...config, utilityModel: "plain" }), "", "a model without efforts is asked for none");
  assert.equal(readerEffort(null, config), "high", "a program that said nothing runs as before");
});

server.close();
removeTempDir(dir);
fs.rmSync(path.join(process.cwd(), "public", "generated-audio", campaign.id), { recursive: true, force: true });
console.log(`${passed} tests passed`);
