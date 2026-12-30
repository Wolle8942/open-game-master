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
const { onlyHeard } = await import("../src/lib/dm/distant-voice-logic.ts");
const { showsExit } = await import("../src/lib/dm/scene-exit-logic.ts");
const { publishPersisted } = await import("../src/lib/events.ts");
const { QUIET, QUIET_CAPTIVE, strayFollowers } = await import("../src/lib/dm/stray-followers.ts");
const { npcRosterForPrompt } = await import("../src/lib/dm/social-tools.ts");
const { heardInTheHead, pactPatron } = await import("../src/lib/dm/voice-only-logic.ts");
const encounters = await import("../src/lib/db/encounters.ts");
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
  // His record moves with him (whereabouts.ts), but for a place in the same
  // town, which is the case here.
  npcs.setNpcPlace(bram.id, { location: "The Old Mill" });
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

await test("one who leaves the party is off the screen with their goodbye, there and at every place after", async () => {
  for (const kind of ["party", "guest"]) {
    const t = await table();
    t.go("The Salt Lantern");
    const kes = t.person("Kes", { location: "The Salt Lantern", state: { withParty: true } });
    t.say("Kes takes up her pack and joins you.");
    const added = await t.world.invoke("add_companion", { name: "Kes", class: "fighter", gender: "Female", personality: "Wry.", kind });
    assert.ok(added.ok, added.error ?? added.result?.error);
    const sheet = t.world.sheets().find((each) => each.name === "Kes");
    assert.ok((await t.view()).party.includes(sheet.id), kind);
    t.say("Kes walks beside you.");
    assert.ok((await t.world.invoke("dismiss_companion", { characterId: sheet.id, reason: "home" })).ok);
    assert.equal(npcs.getNpcById(kes.id).state.withParty, false, "the record lets go of her too");
    // As a table played before that was so still has it.
    npcs.setNpcState(kes.id, { ...DEFAULT_NPC_STATE, withParty: true });
    const gone = async (when) => {
      const view = await t.view();
      assert.deepEqual([view.party, view.people], [[t.hero.id], []], `${kind}: ${when}`);
    };
    await gone("as she goes");
    t.say('"Farewell," says Kes, and the door closes behind her.', [kes, "Farewell,"]);
    await gone("her goodbye told");
    t.say("The stool where Kes sat stays empty.");
    await gone("spoken of");
    t.go("The Quay");
    t.say("Gulls cry. You think of Kes.");
    await gone("at the next place");
    t.say('"Did you miss me?" asks Kes.', [kes, "Did you miss me?"]);
    assert.deepEqual(await t.names(), ["Kes"], "back when she speaks up");
    t.world.close();
  }
});

await test("one who left long ago shows at home like anybody else", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const kes = t.person("Kes", { location: "The Old Mill" });
  assert.ok((await t.world.invoke("add_companion", { name: "Kes", class: "fighter", gender: "Female", personality: "Wry.", kind: "party" })).ok);
  assert.ok((await t.world.invoke("dismiss_companion", { characterId: t.world.sheets().find((each) => each.name === "Kes").id })).ok);
  t.say("Kes heads home.");
  npcs.setNpcPlace(kes.id, { location: "The Old Mill" });
  t.go("The Old Mill");
  t.say("Kes looks up from the millstone.");
  assert.deepEqual(await t.names(), ["Kes"]);
  t.world.close();
});

await test("one seen to walk out is gone with the next passage, wherever the record puts them, until they speak again", async () => {
  for (const state of [{}, { withParty: true }]) {
    const t = await table();
    t.go("The Salt Lantern");
    const kes = t.person("Kes", { location: "The Salt Lantern", state });
    t.say('"Good evening," says Kes.', [kes, "Good evening,"]);
    t.say("Kes nickt euch zu. Dann verlässt sie die Schenke.");
    assert.deepEqual(await t.names(), ["Kes"], "her going is read aloud with her there");
    t.say("Es wird still. Kes ist ein guter Mensch.");
    assert.deepEqual(await t.names(), []);
    t.say('"Vergessen," sagt Kes in der Tür.', [kes, "Vergessen,"]);
    assert.deepEqual(await t.names(), ["Kes"]);
    t.world.close();
  }
});

await test("a guest whose parting after a fight was only told is not walked along, nor fielded, for good", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const kes = t.person("Kes", { location: "The Salt Lantern", state: { withParty: true } });
  t.say('"Good evening," says Kes.', [kes, "Good evening,"]);
  const fielded = () => encounters.listEnemies(encounters.getActiveEncounter(t.world.campaignId).id).some((row) => row.npcId === kes.id);
  const fight = async () => (await t.world.beginFight([{ monster: "wolf" }]));
  const wolvesDie = async () => {
    for (const row of encounters.listEnemies(encounters.getActiveEncounter(t.world.campaignId).id)) if (row.slug === "wolf") encounters.patchEnemyHp(row.id, 0, "dead");
    return t.world.invoke("end_encounter", { outcome: "victory" });
  };
  assert.ok((await t.world.invoke("add_companion", { name: "Kes", class: "fighter", gender: "Female", personality: "Wry.", kind: "guest" })).ok);
  await fight();
  assert.match(JSON.stringify(await wolvesDie()), /Kes fought as a guest[^"]*withParty false/, "the GM is asked whether she parts");
  t.go("The Quay");
  t.say("Kes looks out over the water.");
  assert.deepEqual(await t.names(), ["Kes"], "she went on along");
  await fight();
  assert.equal(fielded(), true, "and fights beside them");
  await wolvesDie();
  for (let told = 0; told < QUIET; told += 1) t.say("The road goes on.");
  assert.deepEqual([...strayFollowers(t.world.campaignId)], [kes.id]);
  t.go("The Old Mill");
  t.say("The wheel turns.");
  assert.deepEqual(await t.names(), []);
  assert.match(npcRosterForPrompt(t.world.campaignId).find((each) => each.name === "Kes").state, /not seen with it lately/);
  await fight();
  assert.equal(fielded(), false);
  await wolvesDie();
  t.say('"Wait for me," calls Kes.', [kes, "Wait for me,"]);
  assert.deepEqual(await t.names(), ["Kes"]);
  assert.equal(strayFollowers(t.world.campaignId).size, 0, "back as soon as the story has her");
  npcs.setNpcState(kes.id, { ...DEFAULT_NPC_STATE, withParty: true, custody: "captive", heldBy: "Tamsin" });
  for (let told = 0; told < QUIET; told += 1) t.say("The road goes on.");
  assert.equal(strayFollowers(t.world.campaignId).size, 0, "a quiet prisoner is still on the cart");
  t.world.close();
});

await test("a prisoner the party left behind walks along no more; one it still has stays", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const sedge = t.person("Sedge", { location: "The Salt Lantern", state: { custody: "captive", heldBy: "Tamsin", restraint: "bound" } });
  t.person("Kes", { location: "The Salt Lantern" });
  t.say("Sedge sits bound by the hearth. Kes keeps an eye on her.");
  for (let told = 0; told < QUIET; told += 1) t.say("The evening goes on.");
  assert.equal(strayFollowers(t.world.campaignId).size, 0, "quiet, and the party has not moved");
  t.go("The Quay");
  t.say("Sedge stumbles along on her rope.");
  assert.deepEqual(await t.names(), ["Sedge"]);
  for (let told = 0; told < QUIET_CAPTIVE; told += 1) t.say("The road goes on.");
  assert.deepEqual(await t.names(), ["Sedge"], "still the same place");
  t.go("The Old Mill");
  t.say("The wheel turns.");
  t.say("(ooc) Sedge is not in this scene.");
  assert.deepEqual(await t.names(), [], "nobody has said a word of her since the quay, and table talk is none");
  assert.match(npcRosterForPrompt(t.world.campaignId).find((each) => each.name === "Sedge").state, /heldBy for whoever holds them now/);
  const started = await t.world.beginFight([{ monster: "wolf" }]);
  assert.ok(started);
  assert.equal(encounters.listEnemies(encounters.getActiveEncounter(t.world.campaignId).id).some((row) => row.npcId === sedge.id), false);
  for (const row of encounters.listEnemies(encounters.getActiveEncounter(t.world.campaignId).id)) encounters.patchEnemyHp(row.id, 0, "dead");
  await t.world.invoke("end_encounter", { outcome: "victory" });
  t.say("Sedge tugs at her rope.");
  assert.deepEqual(await t.names(), ["Sedge"], "back with a word of her");
  // Handed over in the record at last: she is where her keepers are.
  const told = await t.world.invoke("npc_state", { name: "Sedge", heldBy: "Kes und Marrek" });
  assert.match(JSON.stringify(told), /has Sedge at The Salt Lantern/);
  assert.equal(npcs.getNpcById(sedge.id).location, "The Salt Lantern");
  t.go("The Quay");
  assert.equal(npcs.getNpcById(sedge.id).location, "The Salt Lantern");
  t.world.close();
});

await test("a warlock's patron is a voice: in no fight and on no road, beside the map while they speak, and there in body when the GM says so", async () => {
  const t = await table();
  const warlock = t.world.addHero({ name: "Orin Vale", class: "warlock", level: 2, backstory: "Er schloss einen Pakt mit Ysmere, um den Winter zu überleben." });
  assert.ok(warlock);
  t.go("The Salt Lantern");
  const ysmere = t.person("Ysmere", { location: "The Salt Lantern", state: { withParty: true } });
  const quill = t.person("Quill", { state: { withParty: true } });
  npcs.upsertNpc({ campaignId: t.world.campaignId, name: "Ysmere", attitude: "friendly" });
  t.say('"Listen," says Ysmere. Quill looks up.', [ysmere, "Listen,"]);
  assert.deepEqual((await t.names()).sort(), ["Quill", "Ysmere"]);
  t.say("Ysmere is silent. Quill waits.");
  assert.deepEqual(await t.names(), ["Quill"], "named is not there");
  const rows = () => encounters.listEnemies(encounters.getActiveEncounter(t.world.campaignId).id);
  const over = async () => {
    for (const row of rows()) if (row.slug === "wolf") encounters.patchEnemyHp(row.id, 0, "dead");
    await t.world.invoke("end_encounter", { outcome: "victory" });
  };
  const opened = await t.world.invoke("start_encounter", { enemies: [{ monster: "wolf" }], summary: "A wolf leaps at Ysmere and Quill." });
  assert.match(JSON.stringify(opened), /Ysmere is only a voice[^"]*presence voice/);
  assert.deepEqual(rows().map((row) => row.npcId).filter(Boolean), [quill.id]);
  await over();
  assert.match(npcRosterForPrompt(t.world.campaignId).find((each) => each.name === "Ysmere").state, /NOT HERE IN BODY/);
  assert.match(JSON.stringify(await t.world.invoke("npc_state", { name: "Ysmere", withParty: true })), /presence body/, "going along takes a body");
  assert.ok((await t.world.invoke("npc_state", { name: "Ysmere", presence: "voice" })).ok);
  assert.equal(npcs.getNpcById(ysmere.id).state.withParty, false);
  assert.ok((await t.world.invoke("npc_state", { name: "Ysmere", presence: "body", withParty: true })).ok);
  await t.world.invoke("start_encounter", { enemies: [{ monster: "wolf" }], summary: "Another wolf." });
  assert.ok(rows().some((row) => row.npcId === ysmere.id), "come in person, they fight");
  t.world.close();
});

await test("who is a voice is read from the pact and from a voice told in the head, not from a patron who pays", () => {
  const warlocks = [{ name: "Orin Vale", texts: ["Mein Schutzherr ist Ysmere. Sein Onkel Bram brachte ihm das Lesen bei."] }];
  assert.equal(pactPatron(["Ysmere"], "", warlocks), true);
  assert.equal(pactPatron(["Bram"], "", warlocks), false);
  assert.equal(pactPatron(["Kesh"], "Orins Patron, kalt und alt", warlocks), true);
  assert.equal(pactPatron(["Kesh"], "a rich patron of the arts", warlocks), false);
  assert.equal(pactPatron(["Kesh"], "Übernatürlicher Schutzherr", warlocks), true);
  assert.equal(pactPatron(["Kesh"], "Schutzherr der Gilde", warlocks), false);
  assert.equal(pactPatron(["Kesh"], "ein Hexenmeister", warlocks), false, "a warlock is no patron");
  assert.equal(pactPatron(["Ysmere"], "otherworldly patron", []), false, "no warlock, no pact");
  const head = (narrated, speaks = true) => ({ narrated, speaks });
  assert.equal(heardInTheHead(["Kesh"], [head("In deinem Kopf regt sich etwas."), head("Die Stimme klingt in deinen Gedanken.")]), true);
  assert.equal(heardInTheHead(["Kesh"], [head("Kesh speaks in your mind."), head("Kesh sits down."), head("Kesh pours the ale.")]), false);
  assert.equal(heardInTheHead(["Kesh"], [head("Im Kopf rechnest du nach. Kesh lacht.", false), head("Kesh nickt.", false)]), false);
});

await test("somebody at their own place goes from the screen when the story stops showing them, and a new session shows its own", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  t.person("Orla Fenn", { location: "The Salt Lantern" });
  t.say("Orla Fenn wipes the counter.");
  for (let told = 1; told < LINGER; told += 1) t.say("The rain goes on.");
  assert.deepEqual(await t.names(), ["Orla Fenn"]);
  t.say("The rain stops.");
  assert.deepEqual(await t.names(), []);
  t.say("Orla Fenn yawns.");
  assert.deepEqual(await t.names(), ["Orla Fenn"]);
  publishPersisted(t.world.campaignId, "session_started", { at: new Date().toISOString(), number: 2 });
  assert.deepEqual(await t.names(), [], "nobody is there from the last session");
  t.say("Orla Fenn brings breakfast.");
  assert.deepEqual(await t.names(), ["Orla Fenn"]);
  t.world.close();
});

await test("a going is read only of the one who goes", () => {
  const goes = (text) => showsExit(text, ["Kes"], ["Tamsin", "Orla Fenn"]);
  for (const text of [
    "Kes verabschiedet sich.", "Kes dreht sich um und geht ohne ein weiteres Wort hinaus.", "Dann verlässt Kes die Schenke.", "Kes hebt die Hand. Er macht sich auf den Heimweg.",
    "Kes ist längst weg.", "Kes nods and walks out.", "With a sigh, Kes leaves.",
  ]) assert.equal(goes(text), true, text);
  for (const text of [
    "Kes fährt fort.", "Kes verlässt euch nicht.", "Ihr verlasst die Schenke, Kes folgt euch.", "Tamsin verlässt die Schenke, Kes bleibt.", "Kes winkt, als Tamsin die Schenke verlässt.",
    "Kes lacht. Orla Fenn verlässt den Raum.", "Er verlässt die Schenke.", "You leave the tavern with Kes.", "Kes geht zum Tresen.",
  ]) assert.equal(goes(text), false, text);
});

await test("one only heard from next door is not in the room, nor put down as being there", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const pell = t.person("Pell Marrow");
  const ysmere = t.person("Ysmere");
  const kes = t.person("Kes", { location: "The Salt Lantern" });
  const wail = "Kes lehnt am Türpfosten. Drüben hört Tamsin, wie jemand sucht: Ein Schrank kippt um. „Hier ist nichts!“, jammert Pell Marrow. „Hier war nie etwas!“ Eine Antwort bekommt er nicht. Dann kracht tief unten Holz. „Jetzt der Keller“, sagt Ysmere.";
  t.say(wail, [pell, "Hier ist nichts!"], [pell, "Hier war nie etwas!"], [ysmere, "Jetzt der Keller"]);
  assert.deepEqual((await t.names()).sort(), ["Kes", "Ysmere"]);
  assert.equal(npcs.getNpcById(pell.id).location, "");
  assert.equal(npcs.getNpcById(ysmere.id).location, "The Salt Lantern");
  t.say("„Kommt heraus!“, dringt die Stimme von Kes durch die schwere Tür.", [kes, "Kommt heraus!"]);
  t.say("Pell Marrow kommt herein. „Guten Abend“, sagt er.", [pell, "Guten Abend"]);
  assert.ok((await t.names()).includes("Pell Marrow"), "come over, he is there");
  t.world.close();
});

await test("a prisoner kept elsewhere is not brought here by one stray line", async () => {
  const t = await table();
  t.go("The Salt Lantern");
  const thug = t.person("Schläger der Asche", { location: "The Old Mill", state: { custody: "captive", heldBy: "Marrek und seine Leute" } });
  t.say("Ein Mann taumelt heran. „Lasst mich rein“, krächzt er.", [thug, "Lasst mich rein"]);
  assert.deepEqual(await t.names(), []);
  t.say("„Bitte“, sagt er.", [thug, "Bitte"]);
  assert.deepEqual(await t.names(), ["Schläger der Asche"], "the story means it");
  t.go("The Old Mill");
  t.say("Der Schläger der Asche hockt in der Ecke.");
  assert.deepEqual(await t.names(), ["Schläger der Asche"], "and where he is kept he shows");
  t.world.close();
});

await test("a voice from elsewhere is told by where it is heard from", () => {
  const heard = (content, line = "Hallo") => onlyHeard(content, line, ["Kes"]);
  for (const text of [
    "Von draußen dringt eine Stimme herein. „Hallo“, ruft jemand.", "„Hallo“, hörst du die fröhliche Stimme von Kes.", "„Hallo“, klingt es dumpf durch die Wand.",
    'From across the street you hear Kes. "Hallo," she calls.', "Drüben hört ihr Lärm. „Weg da!“, schreit Kes. „Hallo“, ruft er.",
  ]) assert.equal(heard(text), true, text);
  for (const text of [
    "Drüben am Fenster sitzt Kes. „Hallo“, sagt er.", "Drüben hört ihr Lärm. Kes tritt ein. „Hallo“, sagt er.", "„Hallo“, sagt Kes mit leiser Stimme.",
    "„Weg da!“, dringt es durch die schwere Tür. „Los.“ Kes schluckt. „Hallo“, flüstert er.",
    "Von draußen dringt Lärm herein.\n\n„Hallo“, sagt Kes.", "„Hört ihr das nebenan?“, fragt Kes. „Hallo“, sagt er.",
  ]) assert.equal(heard(text), false, text);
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
