// The two switches for people in a table's pictures (StorySettings mapPeople
// and npcPortraits): a place's map shows who the narrator says is openly
// there, and a person the party has met or heard speak is painted unasked,
// from the story's own words and never from the storyteller's notes. The
// prompts are read off the scripted fake agent standing in as the backend.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-people-pictures-"));
const scriptFile = path.join(dir, "fake-script.json");
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = scriptFile;
const home = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", new URL(`file://${path.join(home, "scripts", "x.mjs")}`));


const { locationMapPrompt } = await import("../src/lib/art-direction.ts");
const { normalizeSettings } = await import("../src/lib/db/settings.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { allocateSeq, createCampaign, getCampaignById, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { getCurrentLocation, getLocationPeople } = await import("../src/lib/db/locations.ts");
const { getNpcById, markNpcMet, setNpcPortrait, upsertNpc } = await import("../src/lib/db/npcs.ts");
const { enqueueLocationMap } = await import("../src/lib/dm/maps.ts");
const { dmTurnTools } = await import("../src/lib/dm/turn-tools.ts");
const { handleLocationCall } = await import("../src/lib/dm/turn-location.ts");
const { knownToPaint, paintKnownCast, passagesAbout, repaintKnown } = await import("../src/lib/dm/known-portraits.ts");
const { imageVariantsSettled } = await import("../src/lib/image-variants.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

try {
  saveGlobalConfig({
    harness: { id: "codex", images: "native", imagesVerifiedAt: new Date().toISOString() },
    text: { provider: "harness" },
    images: { defaultBackend: "harness" },
  });
  const lead = createUser("rowan", "x");
  const { id } = createCampaign(lead.id, {
    title: "The Drowned Ford",
    description: "",
    theme: "",
    maxPlayers: 4,
    startingLevel: 3,
    difficulty: "normal",
    gameSettings: { tableLanguage: "english" },
  });
  const campaign = () => getCampaignById(id);
  const tool = (name) => dmTurnTools(campaign(), false, true, false).find((entry) => entry.function.name === name);
  const fields = (name) => Object.keys(tool(name).function.parameters.properties);
  fs.writeFileSync(scriptFile, JSON.stringify(Array.from({ length: 20 }, () => [{ paint: [48, 32] }, { text: "done" }])));
  const prompts = () => (globalThis.__odmFakeHarnessLog ?? []).filter((entry) => entry.kind === "prompt").map((entry) => String(entry.detail));
  const move = (args) => handleLocationCall(campaign(), "move_party", JSON.stringify({ visionClear: false, ...args }), true);

  await test("both switches are off for a new table and for one saved before they existed", () => {
    assert.equal(campaign().settings.mapPeople, false);
    assert.equal(campaign().settings.npcPortraits, false);
    assert.equal(normalizeSettings({}).mapPeople, false);
  });

  await test("a map without people reads as it always did", () => {
    const place = { name: "Ford", layout: "a crossing" };
    assert.equal(locationMapPrompt("ink", { ...place, people: "" }), locationMapPrompt("ink", place));
  });

  await test("the location tools ask who is in sight only with the switch on", () => {
    assert.ok(!fields("move_party").includes("visiblePeople"));
    updateStorySettings(id, { mapPeople: true });
    assert.ok(fields("move_party").includes("visiblePeople"));
    assert.ok(fields("update_location").includes("visiblePeople"));
  });

  await test("who is in sight reaches the map's painter, and no seat's copy of the place", async () => {
    const result = move({ name: "The Lantern", layoutDescription: "a taproom with a long bar", visiblePeople: "six guests at three tables" });
    assert.equal(result.ok, true, JSON.stringify(result));
    const place = getCurrentLocation(id);
    assert.equal(getLocationPeople(place.id), "six guests at three tables");
    assert.doesNotMatch(JSON.stringify(place), /six guests/);
    globalThis.__odmFakeHarnessLog = [];
    await enqueueLocationMap(campaign(), place.id);
    assert.match(prompts().at(-1), /seen from directly above like the furniture: six guests at three tables/);
    updateStorySettings(id, { mapPeople: false });
    globalThis.__odmFakeHarnessLog = [];
    await enqueueLocationMap(campaign(), place.id);
    assert.doesNotMatch(prompts().at(-1), /six guests/, "switched off, a redraw is the empty place");
  });

  await test("coming back with nobody named clears the last visit's guests", () => {
    const place = getCurrentLocation(id);
    move({ name: "The Yard", layoutDescription: "a yard" });
    move({ name: "The Lantern" });
    assert.equal(getCurrentLocation(id).id, place.id);
    assert.equal(getLocationPeople(place.id), "");
  });

  // ---- faces ----
  const person = (name) => upsertNpc({ campaignId: id, name, attitude: "indifferent", trait: "secretly the duke's assassin", role: "assassin", gender: "Male", race: "gnome" });
  const says = (content, speech = []) =>
    insertCampaignMessage({ campaignId: id, seq: allocateSeq(id), authorType: "dm", content, speech, imageRequest: null });
  const keeper = person("Tobbin");
  const rumour = person("Lord Vane");
  const unseen = person("Merrow");
  const line = "Welcome in!";
  says(`A gnome with a lavender coat looks up. "${line}" says Tobbin, and warns you of Lord Vane.`, [{ line, speaker: { kind: "npc", id: keeper.id, name: "Tobbin" } }]);

  await test("switched off, nobody is painted", async () => {
    await settle();
    assert.deepEqual(knownToPaint(campaign()), []);
    assert.equal(getNpcById(keeper.id).portraitUrl, "");
  });

  await test("switched on, whoever spoke or was met is painted; whoever is only named or unknown is not", () => {
    updateStorySettings(id, { npcPortraits: true });
    assert.deepEqual(knownToPaint(campaign()).map((npc) => npc.name), ["Tobbin"]);
    const asked = [];
    const queue = (_campaign, npc) => asked.push(npc);
    paintKnownCast(id, { queue });
    paintKnownCast(id, { queue });
    assert.deepEqual(asked.map((npc) => npc.id), [keeper.id], "asked once");
    assert.doesNotMatch(JSON.stringify(asked), /assassin|duke/, "nothing of the storyteller's notes");
    paintKnownCast(id, { queue, again: true });
    assert.equal(asked.length, 2, "the switch turned on again asks again");
    assert.ok(!knownToPaint(campaign()).some((npc) => npc.id === rumour.id || npc.id === unseen.id));
  });

  await test("the painter reads the passages that name them and no others", () => {
    says("Rain falls on the empty yard.");
    const { about } = passagesAbout(id, keeper);
    assert.equal(about.length, 1);
    assert.match(about[0], /lavender coat/);
  });

  await test("a look told before the name, and a line spoken without it, are read too", () => {
    const smith = person("Odda Brandt");
    says("An old smith with a burnt cheek and three teeth squints at you.");
    says(`She spits.\n\n"Odda Brandt. Remember it."\n\nHer apron is black with soot.`);
    const unnamed = "Mind the step.";
    says(`"${unnamed}" The smith limps ahead.`, [{ line: unnamed, speaker: { kind: "npc", id: smith.id, name: "Odda Brandt" } }]);
    const { before, about } = passagesAbout(id, smith);
    assert.match(before.join("\n"), /burnt cheek and three teeth/);
    assert.match(about[0], /black with soot/);
    assert.match(about[1], /limps ahead/);
    setNpcPortrait(smith.id, "/uploads/odda.webp");
  });

  await test("a face that is wrong is painted again on request, and nobody the story has not shown", () => {
    const asked = [];
    const queue = (_campaign, npc) => asked.push(npc);
    assert.equal(repaintKnown(campaign(), getNpcById(keeper.id), queue), true);
    assert.deepEqual(asked.map((npc) => npc.id), [keeper.id]);
    assert.doesNotMatch(JSON.stringify(asked), /assassin|duke/);
    assert.equal(repaintKnown(campaign(), getNpcById(unseen.id), queue), false);
    assert.equal(asked.length, 1);
    assert.equal(repaintKnown(campaign(), getNpcById(keeper.id), queue), true);
    assert.equal(asked.length, 1, "a second press right away asks for the same picture");
  });

  await test("what comes out about someone later is read as well as how they first seemed", () => {
    const tinker = person("Pell");
    says("Pell, a shy figure in a leather apron, looks up.");
    for (let turn = 0; turn < 6; turn += 1) says(`Pell sorts screws, tray ${turn}.`);
    says("The apron slips.\n\nUnder it, Pells chest is brass and turning gears: a construct.");
    for (let turn = 0; turn < 4; turn += 1) says(`Pell hums, verse ${turn}.`);
    const told = passagesAbout(id, tinker).about.join("\n");
    assert.match(told, /leather apron/);
    assert.match(told, /turning gears/);
    setNpcPortrait(tinker.id, "/uploads/pell.webp");
  });

  await test("a person met later is painted by the table itself, from the looks the story gave", async () => {
    setNpcPortrait(keeper.id, "/uploads/tobbin.webp");
    await settle();
    fs.writeFileSync(
      scriptFile,
      JSON.stringify([[{ text: JSON.stringify({ being: "clockwork construct", looks: "a stooped brass body in a patched grey cloak" }) }]]),
    );
    globalThis.__odmFakeHarnessLog = [];
    // A tool marks them met before the passage that shows them is stored:
    // no face is painted from nothing.
    markNpcMet(unseen.id);
    await settle();
    assert.ok(!prompts().some((prompt) => prompt.includes("Character portrait")), "nothing painted before the story showed them");
    says("Merrow, a stooped gnome in a patched grey cloak, waves you closer.");
    for (let waited = 0; waited < 10_000 && !prompts().some((prompt) => prompt.includes("Character portrait")); waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const painted = prompts().find((prompt) => prompt.includes("Character portrait"));
    assert.ok(painted, prompts().join("\n---\n"));
    assert.match(painted, /patched grey cloak/);
    assert.match(painted, /Male clockwork construct\. /, "what they are stands where their people would");
    assert.doesNotMatch(painted, /gnome/i);
    assert.match(painted, /not a human/);
    assert.match(painted, /not idealized/);
    assert.doesNotMatch(prompts().join(" "), /assassin/);
    assert.equal(getNpcById(rumour.id).portraitUrl, "");
  });

  console.log(`test-people-pictures: ${passed} passed`);
} finally {
  await imageVariantsSettled();
  process.chdir(home);
  removeTempDir(dir);
}
