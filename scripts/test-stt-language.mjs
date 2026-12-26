// Speech is heard in the table's language. Without a language Whisper guesses
// English, so a clip recorded at a campaign is sent with that table's
// language, as Whisper names it, to whichever engine listens: the Whisper
// service, OpenAI, or the built-in engine (where STT_LANGUAGE, the server's
// own choice for every table, still wins). The campaign is honoured only for
// one of its members; a clip from anywhere else is heard as before. Calls the
// real route handlers (register-routes.mjs) with the speech servers stubbed.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-stt-language-"));
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.chdir(dir);

register("./lib/register-routes.mjs", import.meta.url);

const { whisperLanguageCode, builtinSpeechLanguage, deviceSpeechLanguage } = await import("../src/lib/stt-logic.ts");
const { TABLE_LANGUAGES } = await import("../src/lib/schemas/game-settings-options.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { mintSession } = await import("../src/lib/auth.ts");
const { createCampaign, updateGameSettings } = await import("../src/lib/db/campaigns.ts");

const route = (name) => import(new URL(`../src/app/api/${name}/route.ts`, import.meta.url).href);
const sttRoute = await route("stt");
const transcriptRoute = await route("campaigns/[campaignId]/voice/transcript");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const lead = createUser("lead", "x", { isAdmin: true });
const stranger = createUser("stranger", "x");
const as = (user) => {
  globalThis.__odmTestToken = mintSession(user.id).token;
};
const tableIn = (tableLanguage) => {
  const campaign = createCampaign(lead.id, { title: "T", description: "", theme: "", maxPlayers: 4, startingLevel: 1, difficulty: "normal" });
  updateGameSettings(campaign.id, { tableLanguage, voice: { ...campaign.gameSettings.voice, transcribe: true } });
  return campaign.id;
};

// Every transcription request the server makes, with the language it named.
const sent = [];
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/models")) {
    return Response.json({ data: [{ id: "whisper-1" }] });
  }
  sent.push({ url: String(url), language: init.body.get("language") });
  return Response.json({ text: "Il ponte è crollato." });
};

const clip = (campaignId) => {
  const form = new FormData();
  form.set("audio", new File(["voice"], "speech.webm", { type: "audio/webm" }));
  if (campaignId !== undefined) {
    form.set("campaignId", campaignId);
  }
  return form;
};
const dictate = async (campaignId) => {
  const response = await sttRoute.POST(new Request("http://test/api/stt", { method: "POST", body: clip(campaignId) }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  return sent.at(-1).language;
};

await test("each table language has Whisper's code; Irish, which Whisper does not know, has none", () => {
  const codes = Object.fromEntries(TABLE_LANGUAGES.map((language) => [language, whisperLanguageCode(language)]));
  assert.deepEqual(codes, {
    danish: "da",
    dutch: "nl",
    english: "en",
    finnish: "fi",
    french: "fr",
    german: "de",
    hungarian: "hu",
    indonesian: "id",
    irish: null,
    italian: "it",
    norwegian: "no",
    portuguese: "pt",
    russian: "ru",
    spanish: "es",
    swedish: "sv",
    turkish: "tr",
  });
});

await test("the built-in engine hears the server's STT_LANGUAGE when it is set, else the clip's table's, else nothing", () => {
  assert.equal(builtinSpeechLanguage("italian", "de", true), "italian");
  assert.equal(builtinSpeechLanguage("", "de", true), "de");
  assert.equal(builtinSpeechLanguage("", null, true), null);
});

await test("an English-only built-in model is never handed a table's language, which transformers.js refuses for every clip", () => {
  // whisper-base.en and its kind: naming any language, English included,
  // throws "Cannot specify `task` or `language` for an English-only model".
  for (const code of ["en", "it", "de"]) {
    assert.equal(builtinSpeechLanguage("", code, false), null, code);
  }
  assert.equal(builtinSpeechLanguage("english", "it", false), "english", "the operator's own STT_LANGUAGE is theirs to set");
});

await test("the phone's own recognizer is asked for every table language as Android names it, Irish and Norwegian included; outside a campaign, for none", () => {
  const tags = Object.fromEntries(TABLE_LANGUAGES.map((language) => [language, deviceSpeechLanguage(language)]));
  assert.equal(tags.irish, "ga", "the phone may know Irish where Whisper does not");
  assert.equal(tags.norwegian, "nb", "Android's Norwegian is Bokmal");
  assert.equal(tags.turkish, "tr-TR");
  for (const language of TABLE_LANGUAGES.filter((each) => each !== "turkish")) {
    assert.match(tags[language], /^[a-z]{2}$/, language);
    if (language !== "irish" && language !== "norwegian") {
      assert.equal(tags[language], whisperLanguageCode(language), language);
    }
  }
  assert.equal(deviceSpeechLanguage(null), null);
});

process.env.STT_URL = "http://stt.test:8870";
process.env.STT_MODEL = "large-v3";

await test("the Whisper service hears a member's clip in the table's language", async () => {
  as(lead);
  for (const [language, code] of [["english", "en"], ["italian", "it"], ["french", "fr"], ["spanish", "es"], ["german", "de"], ["turkish", "tr"]]) {
    assert.equal(await dictate(tableIn(language)), code, language);
    assert.equal(sent.at(-1).url, "http://stt.test:8870/v1/audio/transcriptions");
  }
  assert.equal(await dictate(tableIn("irish")), null, "Irish goes with no hint");
});

await test("a clip with no campaign, or one naming a campaign its sender is not a member of, is heard with no language", async () => {
  as(lead);
  assert.equal(await dictate(undefined), null);
  const italian = tableIn("italian");
  as(stranger);
  assert.equal(await dictate(italian), null, "a non-member's campaignId never applies that table's language");
  assert.equal(await dictate("no-such-campaign"), null);
});

await test("the voice-chat transcript sends its ring in the table's language", async () => {
  as(lead);
  const german = tableIn("german");
  const form = new FormData();
  form.set("audio", new Blob(["ring"], { type: "audio/webm" }));
  form.set("seconds", "30");
  const response = await transcriptRoute.POST(new Request("http://test/", { method: "POST", body: form }), { params: Promise.resolve({ campaignId: german }) });
  assert.equal(response.status, 200, JSON.stringify(await response.json()));
  assert.equal(sent.at(-1).language, "de");
});

await test("OpenAI hears a member's clip in the table's language too", async () => {
  process.env.STT_URL = "off";
  delete process.env.STT_MODEL;
  process.env.OPENAI_API_KEY = "sk-test";
  process.env.OPENAI_IMAGE_BASE_URL = "http://127.0.0.1:9/v1";
  process.env.STT_OPENAI_MODEL = "whisper-1";
  as(lead);
  assert.equal(await dictate(tableIn("spanish")), "es");
  assert.equal(sent.at(-1).url, "http://127.0.0.1:9/v1/audio/transcriptions");
  as(stranger);
  assert.equal(await dictate(tableIn("spanish")), null);
});

// OpenRouter: the clip as JSON, with the names the party knows for the models
// that take a phrase list, and nothing it has not come across.
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { namesToHear, nameHints, MAX_HEARD_NAMES } = await import("../src/lib/transcription-request-logic.ts");
const { upsertNpc, markNpcMet } = await import("../src/lib/db/npcs.ts");
const { insertKnownLocation, upsertCurrentLocation } = await import("../src/lib/db/locations.ts");

await test("names go once each, in order, up to the ceiling, and only to a model that takes them", () => {
  assert.deepEqual(namesToHear([" Balthasar  Locke ", "balthasar locke", "", "x".repeat(81), "Faen"]), ["Balthasar Locke", "Faen"]);
  assert.equal(namesToHear(Array.from({ length: 400 }, (_, index) => `Name ${index}`)).length, MAX_HEARD_NAMES);
  assert.equal(nameHints("openai/gpt-transcribe", ["Faen"]), null);
  assert.equal(nameHints("microsoft/mai-transcribe-2.5", []), null);
});

const openRouterTable = () => {
  delete process.env.OPENAI_IMAGE_BASE_URL;
  delete process.env.STT_OPENAI_MODEL;
  saveGlobalConfig({ images: { openaiBaseUrl: "https://openrouter.ai/api/v1", openaiApiKey: "sk-or" }, speech: { sttOpenaiModel: "microsoft/mai-transcribe-2.5" } });
  const id = tableIn("german");
  markNpcMet(upsertNpc({ campaignId: id, name: "Grenna Kettelhand" }).id);
  upsertNpc({ campaignId: id, name: "Der Geheime" });
  return id;
};
const wavClip = (campaignId) => {
  const form = new FormData();
  form.set("audio", new File(["voice"], "speech.wav", { type: "audio/wav" }));
  form.set("campaignId", campaignId);
  return new Request("http://test/api/stt", { method: "POST", body: form });
};

await test("OpenRouter gets the clip, the language and the known names; an unmet person and an unvisited place stay home", async () => {
  as(lead);
  const id = openRouterTable();
  upsertCurrentLocation({ campaignId: id, name: "Zum Kessel" });
  insertKnownLocation({ campaignId: id, name: "Verborgene Gruft" });
  const asked = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.Authorization });
    return Response.json({ text: " Ich frage Grenna Kettelhand. " });
  };
  try {
    const response = await sttRoute.POST(wavClip(id));
    assert.deepEqual(await response.json(), { text: "Ich frage Grenna Kettelhand." });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].url, "https://openrouter.ai/api/v1/audio/transcriptions");
    assert.equal(asked[0].auth, "Bearer sk-or");
    assert.deepEqual(asked[0].body, {
      model: "microsoft/mai-transcribe-2.5",
      input_audio: { data: Buffer.from("voice").toString("base64"), format: "wav" },
      language: "de",
      provider: { options: { azure: { phraseList: { phrases: ["Grenna Kettelhand", "Zum Kessel"] } } } },
    });
    // A stranger naming the table gets neither its language nor its names.
    as(stranger);
    await sttRoute.POST(wavClip(id));
    assert.deepEqual(Object.keys(asked.at(-1).body), ["model", "input_audio"]);
  } finally {
    globalThis.fetch = before;
  }
});

await test("a take waits on nothing but the service, and its log line holds times and no words", async () => {
  as(lead);
  const id = openRouterTable();
  delete process.env.STT_URL;
  const asked = [];
  const lines = [];
  const before = globalThis.fetch;
  const log = console.log;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return Response.json({ text: "Geheimes Wort." });
  };
  console.log = (line) => lines.push(line);
  try {
    const form = new FormData();
    form.set("audio", new File([new Uint8Array(64_044)], "speech.wav", { type: "audio/wav" }));
    form.set("campaignId", id);
    form.set("preparedMs", "120");
    await sttRoute.POST(new Request("http://test/api/stt", { method: "POST", body: form }));
  } finally {
    globalThis.fetch = before;
    console.log = log;
    process.env.STT_URL = "off";
  }
  assert.deepEqual(asked, ["https://openrouter.ai/api/v1/audio/transcriptions"], "the default Whisper address is not probed first");
  const line = lines.find((each) => each.startsWith("[timing]"));
  assert.match(line, / dictation engine=openai status=200 clipSeconds=2 preparedMs=120 uploadMs=\d+ chooseMs=\d+ engineMs=\d+$/);
  assert.ok(!lines.join().includes("Geheimes"));
});

await test("a refusal of the names is asked once more without them; a service that fails says so", async () => {
  as(lead);
  const id = openRouterTable();
  const asked = [];
  const before = globalThis.fetch;
  const quiet = console.error;
  console.error = () => {};
  try {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      asked.push(body);
      return body.provider ? Response.json({ error: {} }, { status: 400 }) : Response.json({ text: "Gut." });
    };
    assert.deepEqual(await (await sttRoute.POST(wavClip(id))).json(), { text: "Gut." });
    assert.equal(asked.length, 2);
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const down = await sttRoute.POST(wavClip(id));
    assert.equal(down.status, 502);
    assert.equal((await down.json()).error, "Could not reach the transcription service.");
  } finally {
    globalThis.fetch = before;
    console.error = quiet;
  }
});

await test("with the built-in engine installed, a service that fails costs no words", async () => {
  as(lead);
  const id = openRouterTable();
  const { BUILTIN_STT_MODEL } = await import("../src/lib/stt-builtin.ts");
  const root = path.join(dir, "models", "speech", BUILTIN_STT_MODEL);
  fs.mkdirSync(path.join(root, "onnx"), { recursive: true });
  for (const file of ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"]) {
    fs.writeFileSync(path.join(root, file), "");
  }
  globalThis.__odmSpeechPipes = new Map([[BUILTIN_STT_MODEL, Promise.resolve(async () => ({ text: "Aus dem Rechner." }))]]);
  const { encodeWav } = await import("../src/lib/speech-wav.ts");
  const form = new FormData();
  form.set("audio", new File([encodeWav(new Float32Array(1600))], "speech.wav", { type: "audio/wav" }));
  form.set("campaignId", id);
  const before = globalThis.fetch;
  const quiet = console.error;
  console.error = () => {};
  globalThis.fetch = async () => Response.json({ error: {} }, { status: 500 });
  try {
    const response = await sttRoute.POST(new Request("http://test/api/stt", { method: "POST", body: form }));
    assert.deepEqual(await response.json(), { text: "Aus dem Rechner." });
  } finally {
    globalThis.fetch = before;
    console.error = quiet;
  }
});

process.chdir(os.tmpdir());
removeTempDir(dir);
console.log(`test-stt-language: ${passed} passed`);
