// The library of German voices: what is in it, who is cast from it, and who
// stands in when a voice is gone. The last part runs against a stand-in
// speech server that refuses the voices it is told to.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-voice-library-"));
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
for (const key of ["TTS_PROVIDER", "TTS_BASE_URL", "TTS_MODEL", "TTS_API_KEY", "TTS_VOICE"]) {
  delete process.env[key];
}
const previousCwd = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", import.meta.url);

const { VOICE_LIBRARY, libraryLabel, libraryPool, libraryVoice, pickLibraryVoice, standInVoices, voiceHints } = await import("../src/lib/voice-library.ts");
const { voiceGender } = await import("../src/lib/tts-cast.ts");
const { libraryVoices, resolveTtsBackend, synthesizeSpeech } = await import("../src/lib/tts-backend.ts");
const { castUnvoiced, setRosterVoice, voiceRoster } = await import("../src/lib/tts-roster.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { createCampaign } = await import("../src/lib/db/campaigns.ts");
const { upsertNpc } = await import("../src/lib/db/npcs.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const STEFAN = "iMHt6G42evkXunaDU065";
const LUCIUS = "ekJ0doQ5Wa25P7W5HCj7";
const speaker = (name, gender, description = "", monster = false) => ({ name, gender, monster, ...voiceHints(description) });

await test("every voice is named once, and each gender and age has some", () => {
  assert.equal(new Set(VOICE_LIBRARY.map((voice) => voice.id)).size, VOICE_LIBRARY.length);
  assert.equal(new Set(VOICE_LIBRARY.map(libraryLabel)).size, VOICE_LIBRARY.length, "no two read alike in the picker");
  for (const voice of VOICE_LIBRARY) {
    assert.match(voice.id, /^[A-Za-z0-9]{20}$/, voice.name);
    assert.equal(voiceGender(voice.id), voice.gender);
  }
  for (const gender of ["f", "m"]) {
    for (const age of ["young", "middle", "old"]) {
      assert.ok(VOICE_LIBRARY.filter((voice) => voice.gender === gender && voice.age === age).length >= 5, `${gender} ${age}`);
    }
  }
  assert.equal(voiceGender("Sarah"), "f", "the stock voices, whichever case a server lists them in");
  assert.equal(voiceGender("george"), "m");
  assert.equal(voiceGender("river"), "");
});

await test("the narrator's voices are never cast, and another language has no library", () => {
  assert.ok(!libraryPool("german", "").some((voice) => voice.id === STEFAN));
  assert.ok(!libraryPool("german", LUCIUS).some((voice) => voice.id === LUCIUS));
  assert.deepEqual(libraryPool("english", ""), []);
  assert.deepEqual(libraryPool(undefined, ""), []);
});

await test("a description says how old someone is and how they come across", () => {
  for (const [description, age, tone] of [
    ["Ein alter, mürrischer Fischer.", "old", "rough"],
    ["Eine 72-jährige Kräuterfrau, gütig zu jedem.", "old", "warm"],
    ["Ein junger Barde, der zu viel redet.", "young", "lively"],
    ["Die strenge Hauptfrau der Wache, 41 Jahre.", "middle", "stern"],
    ["Eine bleiche Frau mit geheimnisvollem Lächeln.", "", "eerie"],
    ["Er hat eine alte Narbe und einen alten Freund in der Stadt.", "", ""],
    ["Sitzt im Raum und rauft sich die Haare.", "", ""],
    ["An elderly, kind innkeeper.", "old", "warm"],
    ["A 19 year old thug.", "young", "rough"],
    ["", "", ""],
  ]) {
    assert.deepEqual(voiceHints(description), { age, tone }, description);
  }
});

await test("a character gets a voice that fits, nobody else has, and stays the same", () => {
  const pool = libraryPool("german", STEFAN);
  const cast = (who, taken = []) => libraryVoice(pickLibraryVoice(who, pool, taken));
  const pike = speaker("Pike", "m", "Ein alter, mürrischer Fischer.");
  assert.deepEqual([cast(pike).gender, cast(pike).age, cast(pike).tone], ["m", "old", "rough"]);
  assert.equal(cast(pike).id, cast(pike).id);
  const plain = cast(speaker("Anna", "f"));
  assert.deepEqual([plain.gender, plain.age], ["f", "middle"], "no age given: neither a child nor a grandmother");
  assert.ok(["rough", "eerie"].includes(cast(speaker("Goblin", "", "Goblin", true)).tone));
  // Every woman has a voice of her own while there are any, then they repeat.
  const women = pool.filter((voice) => voice.gender === "f").length;
  const taken = [];
  for (let count = 0; count < women; count += 1) {
    taken.push(pickLibraryVoice(speaker(`Frau ${count}`, "f", "Eine alte Frau."), pool, taken));
  }
  assert.equal(new Set(taken).size, women);
  assert.ok(taken.every((id) => voiceGender(id) === "f"));
  assert.equal(voiceGender(pickLibraryVoice(speaker("Noch eine", "f"), pool, taken)), "f");
  assert.equal(pickLibraryVoice(pike, [], []), "");
});

await test("a lost voice is stood in for by one like it, never by the narrator's or a refused one", () => {
  const [first, second] = standInVoices(LUCIUS, "m", "george", () => false);
  assert.deepEqual([libraryVoice(first).gender, libraryVoice(first).age], ["m", "old"]);
  assert.equal(second, "george");
  assert.ok(!standInVoices(LUCIUS, "m", "", (id) => id === first).includes(first));
  assert.equal(standInVoices("typed-by-hand", "", "george", () => false)[0], "george");
  assert.ok(!standInVoices(STEFAN, "m", STEFAN, () => false).includes(STEFAN));
  assert.equal(voiceGender(standInVoices("sarah", "f", "", () => false)[0]), "f");
});

// ---- against a server ----

const asked = [];
let refuse = () => 0;
const server = http.createServer((request, response) => {
  if (request.url === "/v1/audio/voices") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ voices: ["george", "sarah"] }));
    return;
  }
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    const sent = JSON.parse(body);
    asked.push(sent);
    const status = refuse(sent);
    response.writeHead(status || 200, { "Content-Type": status ? "application/json" : "audio/mpeg" });
    response.end(status ? JSON.stringify({ error: { message: `no ${sent.voice}` } }) : `[${sent.voice}]`);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const backendFor = (model) => resolveTtsBackend({ provider: "openai", openaiUrl: `http://127.0.0.1:${server.address().port}/v1`, kokoroUrl: "", model, apiKey: "", voice: "george", sharedOpenAiKey: "" });
const eleven = backendFor("elevenlabs/eleven-v4-turbo");
const say = async (voice, backend = eleven, options = {}) => String(await synthesizeSpeech("Wer da?", voice, 1, backend, options));
const fresh = (rule) => {
  asked.length = 0;
  globalThis.__odmLostVoices = undefined;
  refuse = rule;
};

await test("a voice the server no longer has does not silence the passage, and is not asked for every line", async () => {
  for (const status of [400, 404, 422]) {
    fresh((sent) => (sent.voice === LUCIUS ? status : 0));
    const heard = await say(LUCIUS, eleven, { how: "whisper" });
    assert.notEqual(heard, `[${LUCIUS}]`);
    assert.equal(asked.at(-1).input, "[whispers] Wer da?", "said the same way by whoever stands in");
    const before = asked.length;
    assert.equal(await say(LUCIUS), heard, "the same stand-in for the next line");
    assert.equal(asked.length, before + 1, "asked for at once");
  }
  fresh((sent) => (sent.voice === LUCIUS ? 502 : 0));
  await say(LUCIUS);
  refuse = () => 0;
  assert.equal(await say(LUCIUS), `[${LUCIUS}]`, "a gateway's trouble is not held against the voice");
});

await test("trouble that is not the voice's is told as it is, and other models keep their one try", async () => {
  fresh(() => 422);
  await assert.rejects(say(LUCIUS), (error) => error.detail === `no ${LUCIUS}`);
  refuse = () => 0;
  assert.equal(await say(LUCIUS), `[${LUCIUS}]`, "a refusal of every voice counts against none");
  for (const status of [401, 429, 500]) {
    fresh(() => status);
    await assert.rejects(say(LUCIUS));
    assert.deepEqual([...new Set(asked.map((sent) => sent.voice))], [LUCIUS], `HTTP ${status}`);
  }
  fresh(() => 404);
  await assert.rejects(say("nova", backendFor("gpt-4o-mini-tts")));
  assert.deepEqual(asked.map((sent) => sent.voice), ["nova"]);
});

await test("a German table on ElevenLabs is cast from the library; any other as before", async () => {
  fresh(() => 0);
  const owner = createUser("library-host", "x", { isAdmin: true });
  const table = (title) => {
    const id = createCampaign(owner.id, { title, description: "", theme: "high-fantasy", maxPlayers: 4, startingLevel: 1, difficulty: "normal" }).id;
    upsertNpc({ campaignId: id, name: "Pike", trait: "Ein alter, mürrischer Fischer.", gender: "Male" });
    upsertNpc({ campaignId: id, name: "Mara", trait: "Eine junge, fröhliche Diebin.", gender: "Female" });
    return id;
  };
  const voices = (id) => Object.fromEntries(voiceRoster(id).map((entry) => [entry.name, entry.voice?.voiceId]));
  const german = table("Deutsch");
  assert.equal(await castUnvoiced(german, voiceRoster(german), STEFAN, { backend: eleven, language: "german" }), 2);
  const cast = voices(german);
  assert.deepEqual([libraryVoice(cast.Pike).age, libraryVoice(cast.Pike).tone], ["old", "rough"]);
  assert.deepEqual([libraryVoice(cast.Mara).gender, libraryVoice(cast.Mara).age, libraryVoice(cast.Mara).tone], ["f", "young", "lively"]);
  // Someone's own choice is never recast.
  setRosterVoice(german, voiceRoster(german).find((entry) => entry.name === "Pike"), { voiceId: "sarah", speed: 1 });
  assert.equal(await castUnvoiced(german, voiceRoster(german), STEFAN, { backend: eleven, language: "german" }), 0);
  assert.equal(voices(german).Pike, "sarah");
  for (const [title, backend, language] of [["English", eleven, "english"], ["Other", backendFor("gpt-4o-mini-tts"), "german"]]) {
    const id = table(title);
    await castUnvoiced(id, voiceRoster(id), "nova", { backend, language });
    assert.deepEqual(voices(id), { Pike: "george", Mara: "sarah" }, `${title}: the server's own voices, by gender`);
  }
});

await test("the picker offers the library beside an ElevenLabs server's own voices, and nowhere else", () => {
  const offered = libraryVoices(eleven, ["george", LUCIUS]);
  assert.equal(offered.length, VOICE_LIBRARY.length - 1, "a voice the server lists itself is not offered twice");
  assert.ok(offered.some((voice) => voice.id === STEFAN), "the narrator's too: the same list picks the narrator");
  assert.equal(libraryLabel(libraryVoice(LUCIUS)), "Lucius (Mann, alt: tief und dramatisch)");
  assert.deepEqual(libraryVoices(backendFor("gpt-4o-mini-tts"), []), []);
});

await new Promise((resolve) => server.close(resolve));
process.chdir(previousCwd);
removeTempDir(dir);
console.log(`\n${passed} voice library checks passed`);
