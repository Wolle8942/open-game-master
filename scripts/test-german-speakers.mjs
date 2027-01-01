// A German line whose speaker the prose never names ("...", sagt der
// Priester): who the narration voices take it for, and which voice they get.
// The second half runs against a stand-in speech server.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-german-speakers-"));
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
for (const key of ["TTS_PROVIDER", "TTS_BASE_URL", "TTS_MODEL", "TTS_API_KEY", "TTS_VOICE"]) {
  delete process.env[key];
}
const previousCwd = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", import.meta.url);

const { germanLines, germanSpeakers, newSpeakerMemory } = await import("../src/lib/dm/german-speakers-logic.ts");
const { normalizeSpokenLines, quotedLines } = await import("../src/lib/dm/speech.ts");
const { enqueueNarrationAudio } = await import("../src/lib/tts.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { voiceRoster, setRosterVoice } = await import("../src/lib/tts-roster.ts");
const { modelTextLines } = await import("../src/lib/dm/speech-lines.ts");
const { libraryVoice } = await import("../src/lib/voice-library.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { createCampaign, getCampaignById, updateGameSettings } = await import("../src/lib/db/campaigns.ts");
const { upsertNpc } = await import("../src/lib/db/npcs.ts");
const { draftSpeech } = await import("../src/lib/dm/draft-speech.ts");
const { rereadSpeakers } = await import("../src/lib/dm/speech-reread.ts");
const { getCampaignMessage, insertCampaignMessage } = await import("../src/lib/db/messages.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const PEOPLE = [
  { kind: "npc", id: "1", name: "Pike", gender: "Male", role: "Wirt" },
  { kind: "npc", id: "2", name: "Mara Holt", aliases: ["Mara"], gender: "Female", role: "Händlerin" },
  { kind: "pc", id: "3", name: "Venn", gender: "Male" },
];
// Each quoted line's speaker, "-" for the narrator, "*" after a stranger.
const heard = (text, people = PEOPLE, memory = newSpeakerMemory(), lines = []) => {
  const found = germanSpeakers(text, lines, people, memory);
  const times = new Map();
  return quotedLines(text, lines).map(({ words }) => {
    times.set(words, (times.get(words) ?? 0) + 1);
    const entry = found.find((candidate) => candidate.line === words && (candidate.nth ?? times.get(words)) === times.get(words));
    return entry ? `${entry.heard.speaker.name}${entry.heard.role ? "*" : ""}` : "-";
  });
};
const reads = (cases) => {
  for (const [text, ...expected] of cases) {
    assert.deepEqual(heard(text), expected, text);
  }
};

await test("a role speaks for itself, in a tag, before its line and after it", () => {
  reads([
    ["„Willkommen“, sagt der Priester. „Setzt euch.“\n\nDie Wache an der Tür schnaubt. „Beeilt euch.“\n\n„Geduld“, erwidert der Priester ruhig.", "Priester*", "Priester*", "Wache*", "Priester*"],
    ["„Ihr seid spät“, begrüßt euch der Hauptmann. Seine Hand ruht am Schwert. „Sehr spät.“", "Hauptmann*", "Hauptmann*"],
    ["Dann sagt der alte Zwerg: „Kommt mit.“", "Zwerg*"],
    ["Die Tür fliegt auf, und ein Wächter stürmt herein. „Halt!“", "Wächter*"],
    ["„Drei Silber.“ Die Schmiedin hält die Hand auf.", "Schmiedin*"],
    ["Du fragst den Priester nach dem Buch. „Welches Buch?“", "Priester*"],
    ["Das Mädchen zupft an deinem Ärmel. „Hast du Brot?“, fragt es.", "Mädchen*"],
    ["„Was nun?“, fragt die erste Wache. „Warten“, sagt die zweite Wache.", "Erste Wache*", "Zweite Wache*"],
    ["„Ich will keinen Ärger!“, ruft der Händler. Schweiß steht ihm auf der Stirn. „Nehmt, was ihr wollt.“", "Händler*", "Händler*"],
    ["Ein älterer Mann löst sich aus dem Schatten. „Seid gegrüßt“, sagt er.\n\n„Ihr seht müde aus“, brummt der Alte.", "Mann*", "Mann*"],
    ["Der Fremde lächelt.\n\n„Ich habe gewartet.“\n\n„Worauf?“", "Fremde*", "-"],
  ]);
});

await test("a pronoun is whoever it can only mean", () => {
  reads([
    ["Pike mustert euch.\n\n„Setzt euch“, sagt er und wischt den Tresen.", "Pike"],
    ["Hinter dem Tresen richtet sich die Wirtin auf. „Was darf es sein?“\n\n„Bier“, brummt der Zwerg neben euch.\n\n„Und ihr?“, fragt sie.", "Wirtin*", "Zwerg*", "Wirtin*"],
    ["Pike und Venn sehen sich an.\n\n„Setzt euch“, sagt er.", "-"],
    ["Die Priesterin und die Wache streiten.\n\n„Genug!“, sagt sie.", "-"],
    ["Der Priester schweigt.\n\n„Genug!“, sagt sie.", "-"],
  ]);
});

await test("a player's character, a thing, a crowd and a bare voice stay the narrator's", () => {
  reads([
    ["Venn nickt. „Gehen wir“, sagt er.", "-"],
    ["Der Regen trommelt aufs Dach. „Halt!“", "-"],
    ["Der Keller riecht muffig. „Hallo?“", "-"],
    ["An der Wand hängt ein Schild. „Zum Krug“ steht darauf.", "-"],
    ["„Halt!“, rufen die Wächter.", "-"],
    ["Die Wachen sehen sich an. „Lasst sie durch.“", "-"],
    ["„Wer da?“, fragt eine raue Stimme.", "-"],
    ["„Lauft“, sagst du zum Priester.", "-"],
    ["„Ja“, sagt der Priester. „Ja“, sagt die Wache.", "Priester*", "Wache*"],
  ]);
});

await test("a stranger who says their name keeps being who they are, in later passages too", () => {
  const memory = newSpeakerMemory();
  assert.deepEqual(heard("Eine junge Priesterin tritt vor. „Kommt näher“, sagt sie. „Ich bin Selma Dorn.“", PEOPLE, memory), ["Selma Dorn*", "Selma Dorn*"]);
  assert.deepEqual(heard("„Hier entlang“, sagt sie.", PEOPLE, memory), ["Selma Dorn*"]);
  assert.deepEqual(heard("„Wartet“, ruft die Priesterin.", PEOPLE, memory), ["Selma Dorn*"]);
  // Once the cast has her, the lines are hers.
  const cast = [...PEOPLE, { kind: "npc", id: "4", name: "Selma Dorn", gender: "Female", role: "Priesterin" }];
  assert.deepEqual(heard("„Ich bin Selma Dorn“, sagt die Priesterin.", cast), ["Selma Dorn"]);
  assert.deepEqual(heard("„Ich bin Priester“, sagt der Mann.", cast), ["Mann*"]);
});

await test("the innkeeper is the one the story has named, and another innkeeper is not", () => {
  const memory = newSpeakerMemory();
  assert.deepEqual(heard("„Hallo“, sagt der Wirt."), ["Wirt*"], "nobody has met Pike yet");
  heard("Pike winkt euch heran.", PEOPLE, memory);
  assert.deepEqual(heard("„Hallo“, sagt der Wirt.", PEOPLE, memory), ["Pike"]);
  assert.deepEqual(heard("Vor dem anderen Haus steht ein Wirt. „Herein“, ruft er.", PEOPLE, memory), ["Wirt*"]);
});

const CROWD = [
  { kind: "npc", id: "5", name: "Selma Dorn", gender: "Female", role: "Botin" },
  { kind: "npc", id: "6", name: "Silas", gender: "Male", role: "" },
  { kind: "pc", id: "7", name: "Lioba", gender: "Female" },
  ...PEOPLE,
];
const readsIn = (cases) => {
  for (const [text, ...expected] of cases) {
    assert.deepEqual(heard(text, CROWD), expected, text);
  }
};

await test("a name in the genitive and a pronoun behind its verb still say who it is", () => {
  const deal = "Selmas Stimme klingt heiser, doch ihr Lächeln bleibt. Eine Weile mustert sie die Karte, als suche sie einen Fehler. Dann nickt sie, und die Falte auf ihrer Stirn glättet sich. „Einverstanden.“\n\nSie verliert keine Zeit. Mit dem Daumen prüft sie die Klinge. „Wir gehen bei Nacht.“";
  readsIn([
    [deal, "Selma Dorn", "Selma Dorn"],
    // Others of the scene, who are not the ones the paragraph is about.
    [`Mara wartet an der Tür. Lioba schweigt.\n\n${deal}`, "Selma Dorn", "Selma Dorn"],
    [deal.replace("Selmas", "Selma Dorns"), "Selma Dorn", "Selma Dorn"],
    ["Silas’ Blick wird hart. „Raus.“", "Silas"],
    ["In Selmas Augen blitzt es. „Niemals.“", "Selma Dorn"],
    ["Pike hebt den Krug. Dann nickt er Mara zu. „Auf dich.“", "Pike"],
  ]);
});

await test("what is somebody's is not always them", () => {
  readsIn([
    ["Selmas Bruder tritt vor. „Halt!“", "Bruder*"],
    ["Selma schweigt. Ihr Bruder lacht. „Narr!“", "Bruder*"],
    ["Selmas Männer lachen. „Narr!“", "-"],
    ["Selmas Krieger stürmen herein. „Halt!“", "-"],
    ["Selmas Messer liegt auf dem Tisch. „Wem gehört das?“", "-"],
    ["Auf Selmas Tisch liegt ein Brief. „Lest.“", "-"],
    ["Selma und Mara warten.\n\nDann lacht sie. „Kommt.“", "-"],
    ["Selma und Mara stehen auf. Dann gehen sie zur Tür. „Kommt.“", "-"],
    ["Selma dreht sich um. Dann packt sie Pike am Arm. „Weg hier.“", "-"],
    ["Selma steht am Fenster. Der Regen fällt, als warte er auf etwas. „Still.“", "-"],
    ["Selma wartet. Lioba tritt vor.\n\nSie nickt. „Gut.“", "-"],
    ["Selma sieht auf. Ihr folgt Mara. „Kommt.“", "Mara Holt"],
  ]);
});

await test("what is written is the narrator's, whoever spoke before it", () => {
  readsIn([
    ["„Endlich“, sagt Mara. An der Tür klebt ein Zettel: „HEUTE ZU.“", "Mara Holt", "-"],
    ["„Endlich“, sagt Mara. Ein Korb schwebt herab, an dem ein Zettel hängt. Krakelige Buchstaben: „BROT!“", "Mara Holt", "-"],
    ["„Endlich“, sagt Mara. Über der Tür hängt ein Schild. „Zum Krug“", "Mara Holt", "-"],
    ["„Endlich“, sagt Mara. „Zum Krug“ steht auf dem Schild.", "Mara Holt", "-"],
    ["Pike zeigt auf das Schild, auf dem „Zum Krug“ steht.", "-"],
    ["Mara reicht dir einen Brief. Darin steht: „Kommt allein.“", "-"],
    ["Mara reicht dir einen Brief. Darin steht:\n\n„Kommt allein.“", "-"],
    ["„Zutritt verboten“, verkündet das Schild.", "-"],
    ["„Hier ruht Bodo“, lautet die Inschrift.", "-"],
  ]);
});

const npc = (name) => {
  const { kind, id, name: known } = CROWD.find((person) => person.name === name);
  return { kind, id, name: known };
};
// The faces of a passage's quotes once the reader's lines are held to it.
const settled = (text, read) => quotedLines(text, germanLines(text, read.map(([line, name]) => ({ line, speaker: npc(name) })), CROWD)).map(({ spoken }) => spoken?.speaker.name ?? "-");

await test("two people who say the same words are two people", () => {
  const text = "„Einverstanden“, knurrt Pike.\n\nSilas hat bei „Fass“ kurz zu Venn geschaut, der still dasteht, und fragt lieber nicht nach. „Einverstanden“, sagt auch er. „Ich zahle.“";
  assert.deepEqual(settled(text, [["Einverstanden", "Pike"], ["Ich zahle.", "Silas"]]), ["Pike", "-", "Silas", "Silas"]);
  assert.deepEqual(heard(text, CROWD), ["Pike", "-", "Silas", "Silas"], "and so the voices read it on their own");
  assert.deepEqual(settled("„Ja“, sagt Pike. „Ja“, sagt Mara.", [["Ja", "Mara Holt"]]), ["Pike", "Mara Holt"]);
  assert.deepEqual(normalizeSpokenLines(JSON.parse(JSON.stringify([{ line: "Ja", nth: 2, speaker: npc("Pike") }]))), [{ line: "Ja", nth: 2, speaker: npc("Pike") }], "kept with the message");
});

await test("a reader's speaker the paragraph never brings up gives way to who \"er\" can mean", () => {
  const read = [["Gut", "Pike"]];
  assert.deepEqual(settled("Silas sieht Venn an und nickt. „Gut“, sagt er.", read), ["Silas"]);
  assert.deepEqual(settled("Silas sieht Venn an und nickt.\n\n„Gut“, sagt er.", read), ["Silas"]);
  assert.deepEqual(settled("Ein Wächter tritt vor. „Gut“, sagt er.", read), ["-"], "a stranger has no face");
  // The reader stands wherever the words do not say otherwise.
  assert.deepEqual(settled("Pike sieht Silas an. Silas nickt. „Gut“, sagt er.", read), ["Pike"]);
  assert.deepEqual(settled("Mara nickt. „Gut“, sagt er.", read), ["Pike"]);
  assert.deepEqual(settled("Silas nickt. „Gut“ – und geht.", read), ["Pike"]);
  assert.deepEqual(settled("„Gut“, sagt er.", read), ["Pike"]);
});

await test("whoever a line is said to does not say it", () => {
  const scene = "Vor dem Tor kommt euch ein durchnässter Mann entgegen. „Rad verloren“, krächzt er zu Pike hinüber. Dann sieht er den Karren. „Ist das eurer?“ Er senkt die Stimme. „Nehmt mich mit.“";
  const all = [["Rad verloren", "Pike"], ["Ist das eurer?", "Pike"], ["Nehmt mich mit.", "Pike"]];
  assert.deepEqual(settled(scene, all), ["-", "-", "-"], "the reader took them all for one voice");
  assert.deepEqual(settled(`Pike wartet. ${scene}`, all.slice(0, 1)), ["-", "-", "-"]);
  assert.deepEqual(heard(scene, CROWD), ["Mann*", "Mann*", "Mann*"], "and the voices know him for himself");
  assert.deepEqual(settled("Silas nickt. „Gut“, brüllt er zu Pike hinüber.", [["Gut", "Pike"]]), ["Silas"]);
  assert.deepEqual(settled("„Gut“, sagt Silas zu Pike.", [["Gut", "Pike"]]), ["Silas"]);
  assert.deepEqual(settled("„Lauft“, sagst du zu Pike.", [["Lauft", "Pike"]]), ["-"]);
  // Pike speaks again as soon as the prose turns to him.
  assert.deepEqual(settled("Silas nickt. „Gut“, sagt er zu Pike. Pike seufzt. „Na schön.“", [["Gut", "Pike"], ["Na schön.", "Pike"]]), ["Silas", "Pike"]);
  assert.deepEqual(settled("„Gut“, sagt Pike zu Silas.", [["Gut", "Pike"]]), ["Pike"]);
  assert.deepEqual(settled("„Gut“, sagt der Wirt Pike und gähnt.", [["Gut", "Pike"]]), ["Pike"]);
});

await test("somebody with a note in their hand still speaks", () => {
  readsIn([
    ["Mara faltet den Brief auf. „Merkwürdig.“", "Mara Holt"],
    ["Mara hebt den Zettel und sagt: „Das ist seine Schrift.“", "Mara Holt"],
    ["Pike liest den Brief vor: „Kommt allein.“", "Pike"],
    ["Pike hebt den Schild: „Zurück!“", "Pike"],
    ["„Nein“, sagt Pike. Stille. „Nie wieder.“", "Pike", "Pike"],
  ]);
});

await test("a line that has its speaker keeps them, and helps with the next", () => {
  const lines = [{ line: "Setzt euch", speaker: { kind: "npc", id: "2", name: "Mara Holt" } }];
  assert.deepEqual(heard("„Setzt euch.“ Sie winkt. „Setzt euch“, sagt sie.\n\n„Wein?“, fragt sie.", PEOPLE, newSpeakerMemory(), lines).at(-1), "Mara Holt");
});

// ---- against a server ----

const asked = [];
const server = http.createServer((request, response) => {
  if (request.url === "/v1/audio/voices") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ voices: ["george", "sarah"] }));
    return;
  }
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    asked.push(JSON.parse(body));
    response.writeHead(200, { "Content-Type": "audio/mpeg" });
    response.end("x");
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const NARRATOR = "ekJ0doQ5Wa25P7W5HCj7";
const owner = createUser("speakers-host", "x", { isAdmin: true });
const id = createCampaign(owner.id, { title: "Tisch", description: "", theme: "high-fantasy", maxPlayers: 4, startingLevel: 1, difficulty: "normal" }).id;
let seq = 0;
const tell = async (content, { model = "elevenlabs/eleven-v4-turbo", autoCast = true } = {}) => {
  asked.length = 0;
  globalThis.__odmSpeechClips = undefined;
  saveGlobalConfig({ speech: { ttsProvider: "openai", ttsBaseUrl: `http://127.0.0.1:${server.address().port}/v1`, ttsModel: model, ttsApiKey: "", ttsVoice: "" } });
  const message = insertCampaignMessage({ campaignId: id, seq: (seq += 1), authorType: "dm", content, speech: [] });
  await enqueueNarrationAudio(id, message.id, content, [], { ttsVoice: NARRATOR, ttsAutoCast: autoCast, tableLanguage: "german" });
  return Object.fromEntries(asked.map((sent) => [sent.input.replace(/^\[[^\]]+\] /, ""), sent.voice]));
};

await test("two strangers are heard in two voices that fit, and keep them", async () => {
  const quiet = await tell("„Nur zu“, sagt der Priester.", { autoCast: false });
  assert.deepEqual([...new Set(Object.values(quiet))], [NARRATOR], "a table that casts nobody hears the narrator");
  const other = await tell("„Nur zu“, sagt der Priester.", { model: "gpt-4o-mini-tts" });
  assert.equal(new Set(Object.values(other)).size, 1, "and so does any other model");
  assert.deepEqual(voiceRoster(id), []);

  const first = await tell("„Willkommen“, sagt der alte Priester.\n\nEine Wächterin tritt vor. „Waffen weg“, befiehlt sie.");
  assert.deepEqual([libraryVoice(first.Willkommen).gender, libraryVoice(first.Willkommen).age], ["m", "old"]);
  assert.equal(libraryVoice(first["Waffen weg"]).gender, "f");
  const later = await tell("„Danke“, sagt sie. „Geht nur“, sagt der Priester.");
  assert.equal(later["Geht nur"], first.Willkommen);
  assert.equal(later.Danke, first["Waffen weg"]);
  assert.deepEqual(voiceRoster(id).map((entry) => entry.name).sort(), ["Priester", "Wächterin"], "listed, so the table can change them");
  const priest = voiceRoster(id).find((entry) => entry.name === "Priester");
  setRosterVoice(id, priest, { voiceId: "5KvpaGteYkNayiswuX2h", speed: 1 });
  assert.equal((await tell("„Lebt wohl“, sagt der Priester."))["Lebt wohl"], "5KvpaGteYkNayiswuX2h");
});

await test("a turn stores both of them, each with their row", () => {
  const table = createCampaign(owner.id, { title: "Zwei", description: "", theme: "high-fantasy", maxPlayers: 4, startingLevel: 1, difficulty: "normal" });
  const [pike, silas] = ["Pike", "Silas"].map((name) => upsertNpc({ campaignId: table.id, name, gender: "Male" }));
  const text = "„Einverstanden“, knurrt Pike.\n\nSilas nickt. „Einverstanden“, sagt auch er.";
  const read = [{ line: "Einverstanden", speaker: { kind: "npc", id: pike.id, name: "Pike" } }];
  const stored = (tableLanguage) => modelTextLines({ ...table, gameSettings: { ...table.gameSettings, tableLanguage } }, text, read);
  assert.deepEqual(stored("german"), [
    { line: "Einverstanden", nth: 1, speaker: { kind: "npc", id: pike.id, name: "Pike" } },
    { line: "Einverstanden", nth: 2, speaker: { kind: "npc", id: silas.id, name: "Silas" } },
  ]);
  assert.deepEqual(stored("italian"), read, "another language is read as before");
});

await test("no reading by the words alone gives a line to whoever it is said to", async () => {
  const table = createCampaign(owner.id, { title: "Drei", description: "", theme: "high-fantasy", maxPlayers: 4, startingLevel: 1, difficulty: "normal" });
  updateGameSettings(table.id, { ...table.gameSettings, tableLanguage: "german" });
  const german = getCampaignById(table.id);
  assert.equal(german.gameSettings.tableLanguage, "german");
  upsertNpc({ campaignId: table.id, name: "Pike", gender: "Male" });
  const text = "Ein durchnässter Mann kommt euch entgegen. „Rad verloren“, krächzt er zu Pike hinüber.";
  const draft = draftSpeech(german);
  assert.deepEqual([...draft.push(text), ...draft.end()], [], "not while it streams");
  assert.deepEqual(modelTextLines(german, text, []), [], "nor when it is stored");
  const message = insertCampaignMessage({ campaignId: table.id, seq: 1, authorType: "dm", content: text, speech: [] });
  await rereadSpeakers(table.id);
  assert.deepEqual(getCampaignMessage(message.id).speech, [], "nor when the transcript is read again");
});

await test("a stranger the cast takes in by name keeps the voice they had", async () => {
  const before = await tell("Eine Heilerin beugt sich über euch. „Ich bin Selma Dorn“, sagt sie.");
  upsertNpc({ campaignId: id, name: "Selma Dorn", role: "Heilerin", gender: "Female" });
  const after = await tell("„Ruht euch aus“, sagt Selma Dorn.");
  assert.equal(after["Ruht euch aus"], before["Ich bin Selma Dorn"]);
  assert.equal(voiceRoster(id).filter((entry) => entry.name === "Selma Dorn").length, 1);
});

await new Promise((resolve) => server.close(resolve));
process.chdir(previousCwd);
removeTempDir(dir);
console.log(`\n${passed} German speaker checks passed`);
