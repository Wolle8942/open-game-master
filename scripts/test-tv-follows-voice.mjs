// With the party split up, the scene cuts to the other half while the voice
// still reads the first (src/lib/dm/party-split.ts). The TV stays with the
// voice, the narrator says the cut aloud, and neither waits for a voice that
// never comes.
// Run: npx vitest run scripts/test-tv-follows-voice.mjs
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-tv-follows-voice");
const { placeStep } = await import("../src/app/campaigns/[campaignId]/tv-place-logic.ts");
const { LISTENER_MS } = await import("../src/app/campaigns/[campaignId]/outcome-hold-logic.ts");
const { germanWhere } = await import("../src/lib/language/german-place.ts");
const { cutSpoken, cutWords } = await import("../src/lib/scene-bridge-logic.ts");
const { planSpeech, speechRequests } = await import("../src/lib/tts-segments.ts");
const { segmentsOf } = await import("../src/lib/dm/speech.ts");
const { installCatalog, translate } = await import("../src/lib/i18n/translate.ts");
const { default: german } = await import("../src/lib/i18n/de.json", { with: { type: "json" } });
installCatalog("de", german);
const tOf = (locale) => Object.assign((key, vars) => translate(locale, key, vars), { locale });

const at = (input) => placeStep({ shown: "mill", current: "docks", known: true, untold: [], reading: "", writing: false, ...input });
const told = (id, place, step) => ({ id, place, step, length: 400 });

await test("the screen stays with the passage being read and turns with the next one's first word", () => {
  const reading = at({ untold: [told("m1", "mill", "heard")], reading: "m1", writing: true });
  assert.deepEqual([reading.place, reading.held], ["mill", true], "the scene has cut, the voice has not");
  const queued = at({ untold: [told("m1", "mill", "heard"), told("m2", "docks", "heard")], reading: "m1" });
  assert.equal(queued.place, "mill");
  assert.equal(queued.wait.id, "m1", "the passage in line behind it does not run out of time");
  const between = at({ untold: [told("m2", "docks", "ready")] });
  assert.deepEqual([between.place, between.held], ["mill", false], "a fight at the new place shows without waiting for its telling");
  const turned = at({ untold: [told("m1", "mill", "heard"), told("m2", "docks", "heard")], reading: "m2" });
  assert.deepEqual([turned.place, turned.passed], ["docks", ["m1"]], "and the one before is over");
});

await test("a scene that moves on while the GM still writes keeps the old place, but never for good", () => {
  const writing = at({ writing: true });
  assert.equal(writing.place, "mill");
  assert.ok(writing.wait.ms > 0 && writing.wait.ms <= 300_000);
  assert.equal(at({}).place, "docks", "nothing to be told: the scene's own place");
  assert.equal(at({ untold: [told("m2", "docks", "ready")] }).wait.ms, LISTENER_MS, "nobody plays it: seconds, then on");
  assert.ok(at({ untold: [told("m1", "mill", "heard")] }).wait.ms <= 15_000, "a screen took it and fell silent");
  assert.equal(at({ known: false, writing: true }).place, "docks", "the place has left the map");
  assert.equal(at({ shown: "" }).place, "docks");
});

await test("a German place is said in its own gender, or not at all", () => {
  for (const [place, where] of [
    ["Keller des Eulen-Anwesens", "im Keller des Eulen-Anwesens"],
    ["Der Alte Keller", "im Alten Keller"],
    ["Eulen-Anwesen", "im Eulen-Anwesen"],
    ["Schankstube", "in der Schankstube"],
    ["Eulengasse", "in der Eulengasse"],
    ["Marktplatz", "auf dem Marktplatz"],
    ["Dachboden der Mühle", "auf dem Dachboden der Mühle"],
    ["Das Lagerhaus am Hafen", "im Lagerhaus am Hafen"],
    ["Dunkle Gasse", "in der Dunklen Gasse"],
    ["Die Docks", "an den Docks"],
    ["Haus Morgenrot", null],
    ["Silbersund", null],
    ["Hamburg", null],
    ["The Old Mill", null],
    ["The Docks", null],
    ["Zum Krummen Hund", null],
    ["", null],
  ]) {
    assert.equal(germanWhere(place), where, place);
  }
});

const LINE = "Meanwhile, at Keller des Eulen-Anwesens: Tamsin and Bram.";

await test("the cut is written and said in clean words, once", () => {
  const de = tOf("de");
  assert.equal(cutWords(de, LINE), "Währenddessen im Keller des Eulen-Anwesens: Tamsin und Bram.");
  assert.equal(cutSpoken(de, LINE, "Es ist kalt."), "Währenddessen, im Keller des Eulen-Anwesens, bei Tamsin und Bram.");
  assert.equal(cutSpoken(de, "Meanwhile, at Silbersund: Bram.", "Es ist kalt."), "Währenddessen bei Bram.");
  assert.equal(cutSpoken(de, LINE, "Währenddessen tropft es im Keller."), "", "the storyteller has said it");
  assert.equal(cutSpoken(tOf("en"), "Meanwhile, at The Mill: Bram.", "It is cold."), "Meanwhile, at The Mill: Bram.");
  assert.equal(cutWords(de, "Bram joins the others at The Mill."), null);
});

await test("the narrator says it, also ahead of somebody else's line", () => {
  const lines = [{ line: "Drei Fragen.", speaker: { kind: "npc", id: "n", name: "Orla" } }];
  const plan = (text) => speechRequests(planSpeech(text, { narratorVoice: "N", cast: [{ name: "Orla", voiceId: "O", speed: 1 }], lines, bridge: "Währenddessen bei Bram." })).map((request) => [request.voice, request.text]);
  assert.deepEqual(plan("Es ist kalt."), [["N", "Währenddessen bei Bram. Es ist kalt."]]);
  assert.deepEqual(plan("„Drei Fragen.“"), [["N", "Währenddessen bei Bram."], ["O", "Drei Fragen."]]);
});

await test("a line set in italics leaves no asterisk behind", () => {
  const lines = ["Drei Fragen.", "Geh."].map((line) => ({ line, speaker: { kind: "npc", id: "n", name: "Orla" } }));
  const prose = (text) => segmentsOf(text, lines).filter((segment) => segment.kind === "prose").map((segment) => segment.text.trim());
  assert.deepEqual(prose("*„Drei Fragen.“*\n\nEs wird kalt."), ["Es wird kalt."]);
  assert.deepEqual(prose("Eis knackt. *„Drei Fragen.“* Es wird *sehr* kalt. **„Geh.“**"), ["Eis knackt.", "Es wird *sehr* kalt."]);
  assert.deepEqual(prose("*Es knackt.* „Geh.“"), ["*Es knackt.*"], "whole emphasis stays");
});

await test("whose faces stand beside the map is told as of the passage being read", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const [kael, bram] = [world.addHero({ name: "Kael" }), world.addHero({ name: "Bram" })];
  const locations = await import("../src/lib/db/locations.ts");
  const npcs = await import("../src/lib/db/npcs.ts");
  const { listRecentMessages } = await import("../src/lib/db/messages.ts");
  const id = world.campaignId;
  locations.upsertCurrentLocation({ campaignId: id, name: "The Docks" });
  const person = (name, location) => {
    const npc = npcs.upsertNpc({ campaignId: id, name, trait: "", location });
    npcs.setNpcPortrait(npc.id, `/uploads/${name}.png`);
    npcs.markNpcMet(npc.id);
  };
  person("Orla", "The Docks");
  person("Marla", "The Old Mill");
  world.say("dm", "Orla coils a rope.");
  const first = listRecentMessages(id, 1)[0];
  assert.ok(first.toldAtId);
  const moved = await world.invoke("move_party", { name: "The Old Mill", characterIds: [kael.id], visionClear: false });
  assert.equal(moved.ok, true, moved.error);
  world.say("dm", "Marla looks up from the millstone.");
  const { GET } = await world.route("campaigns/[campaignId]/scene-people");
  const view = async (query) => {
    world.signIn(world.owner);
    const body = await (await GET(new Request(`http://test/x${query}`), { params: Promise.resolve({ campaignId: id }) })).json();
    return [body.party, body.people.map((each) => each.name)];
  };
  assert.deepEqual(await view(""), [[kael.id], ["Marla"]]);
  assert.deepEqual(await view(`?asOf=${first.id}`), [[bram.id], ["Orla"]]);
  assert.deepEqual(await view("?asOf=nonsense"), [[kael.id], ["Marla"]]);
  world.close();
});

finish();
