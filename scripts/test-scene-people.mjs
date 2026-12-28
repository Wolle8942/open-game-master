// The faces beside the map on the TV's place view (src/lib/dm/scene-people.ts):
// the party in the scene, and only those of the Cast the story has shown at
// the place. The whole room reads that screen, so somebody waiting out of
// sight, only talked about or not yet named must not be given away by it.
// Run: npx vitest run scripts/test-scene-people.mjs
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-scene-people");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const locations = await import("../src/lib/db/locations.ts");
const npcs = await import("../src/lib/db/npcs.ts");
const { DEFAULT_NPC_STATE } = await import("../src/lib/dm/npc-state-logic.ts");
const { LINGER } = await import("../src/lib/dm/scene-people-logic.ts");
const { stepLimitMs, tellingStep } = await import("../src/app/campaigns/[campaignId]/told-aloud-logic.ts");

async function table() {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const id = world.campaignId;
  const hero = world.addHero({ name: "Tamsin" });
  const person = (name, { location = "", face = true, met = true, aliases = [], state = {} } = {}) => {
    const npc = npcs.upsertNpc({ campaignId: id, name, trait: "ZQSECRET", location });
    if (face) npcs.setNpcPortrait(npc.id, `/uploads/${name.replace(/\W/g, "")}.png`);
    if (met) npcs.markNpcMet(npc.id);
    if (aliases.length) npcs.renameNpc(npc.id, name, aliases);
    if (Object.keys(state).length) npcs.setNpcState(npc.id, { ...DEFAULT_NPC_STATE, ...state });
    return npc;
  };
  const say = (content, ...lines) =>
    insertCampaignMessage({
      campaignId: id, seq: allocateSeq(id), authorType: "dm", content, imageRequest: null,
      speech: lines.map(([npc, line]) => ({ line, speaker: { kind: "npc", id: npc.id, name: npc.name } })),
    });
  const go = (name) => locations.upsertCurrentLocation({ campaignId: id, name });
  const { GET } = await world.route("campaigns/[campaignId]/scene-people");
  const view = async () => {
    world.signIn(world.owner);
    const response = await GET(new Request("http://test/x"), { params: Promise.resolve({ campaignId: id }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { world, hero, person, say, go, view, names: async () => (await view()).people.map((each) => each.name) };
}

await test("somebody shows once the story has shown them at the place, never from the record alone", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  t.person("Orla Fenn", { location: "The Salt Lantern" });
  t.say("The tavern is loud and warm.");
  assert.deepEqual(await t.names(), [], "on the record as here, and nobody has seen her");
  const passage = t.say("Orla Fenn wipes the counter and nods at you.");
  const view = await t.view();
  assert.deepEqual(view.people.map((each) => [each.name, each.shownIn]), [["Orla Fenn", passage.id]]);
  assert.deepEqual(view.party, [t.hero.id]);
  assert.ok(!JSON.stringify(view).includes("ZQSECRET"), "nothing of the GM's notes goes along");
  t.world.close();
});

await test("not one who is only talked about, has no portrait, is dead or was never seen", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const orla = t.person("Orla Fenn", { location: "The Salt Lantern" });
  t.person("Marrek", { location: "The Salt Lantern" });
  t.person("Pell", { location: "The Salt Lantern", face: false });
  t.person("Hod", { location: "The Salt Lantern", state: { condition: "dead" } });
  t.person("Vesna", { location: "The Salt Lantern", met: false });
  t.say('"Marrek owes me money," she says. Pell sweeps. Hod lies still. They speak of Vesna.', [orla, "Marrek owes me money,"]);
  assert.deepEqual(await t.names(), ["Orla Fenn"]);
  t.world.close();
});

await test("leaving the place takes its people off the screen, and coming back does not bring them before the story does", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  t.person("Orla Fenn", { location: "The Salt Lantern" });
  t.say("Orla Fenn waves.");
  t.go("The Quay");
  t.say("Gulls cry over the quay. Orla Fenn would like it here.");
  assert.deepEqual(await t.names(), []);
  t.go("The Salt Lantern");
  assert.deepEqual(await t.names(), []);
  t.say("Behind the counter stands Orla Fenn.");
  assert.deepEqual(await t.names(), ["Orla Fenn"]);
  t.world.close();
});

await test("one who talks to the party away from their usual place is there, for a while after their last line", async () => {
  const t = await table();
  t.go("The Quay");
  const bram = t.person("Bram", { location: "The Old Mill" });
  t.say('"Evening," says Bram.', [bram, "Evening,"]);
  assert.deepEqual(await t.names(), ["Bram"]);
  for (let told = 1; told < LINGER; told += 1) t.say("The rain goes on.");
  assert.deepEqual(await t.names(), ["Bram"]);
  t.say("The rain stops.");
  assert.deepEqual(await t.names(), []);
  t.world.close();
});

await test("one who travels with the party comes along, unless the split left them behind", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const kes = t.person("Kes", { state: { withParty: true } });
  assert.deepEqual(await t.names(), [], "nobody has heard of them yet");
  t.say("Kes takes up her pack and joins you.");
  t.go("The Quay");
  assert.deepEqual((await t.view()).people.map((each) => [each.name, each.shownIn]), [["Kes", null]]);
  npcs.setNpcPlace(kes.id, { location: "The Salt Lantern" });
  assert.deepEqual(await t.names(), []);
  t.world.close();
});

await test("a name the table has not heard is not written under the face", async () => {
  const t = await table();
  t.go("The Quay");
  t.person("Baron Ilvar", { location: "The Quay", aliases: ["the hooded man"] });
  t.say("At the end of the pier waits the hooded man.");
  assert.deepEqual(await t.names(), ["the hooded man"]);
  t.say("He draws back his hood: Baron Ilvar.");
  assert.deepEqual(await t.names(), ["Baron Ilvar"]);
  t.world.close();
});

await test("somebody new waits for the voice, and no step of it can keep them off for good", () => {
  const passage = { voiced: true, heard: undefined, making: undefined, audible: false };
  assert.equal(tellingStep({ ...passage, voiced: false }), "told");
  assert.equal(tellingStep(passage), "asked");
  assert.equal(tellingStep({ ...passage, making: "generating" }), "coming");
  assert.equal(tellingStep({ ...passage, making: "failed" }), "told");
  assert.equal(tellingStep({ ...passage, audible: true }), "ready");
  assert.equal(tellingStep({ ...passage, audible: true, heard: "playing" }), "heard");
  assert.equal(tellingStep({ ...passage, audible: true, heard: "done" }), "told");
  for (const step of ["asked", "coming", "ready", "heard"]) {
    const limit = stepLimitMs(step, 500);
    assert.ok(limit > 0 && Number.isFinite(limit), step);
  }
});

finish();
