// A split party while one group fights (src/lib/dm/fight-break.ts). A hero who
// was not in the fight could do nothing for as long as it ran: the initiative
// owned the floor and the scene stayed with the fight, while the GM kept
// asking them what they did.
//   - they write at any time, and their move waits for the scene;
//   - once a round, as a player's turn begins, the scene goes to them for one
//     reply and comes back: round, pointer, board and conditions unchanged;
//   - meanwhile no time passes, no second fight starts, nobody leaves the
//     first, and whoever fights is told to wait;
//   - it works for two places and for one place with somebody left out;
//   - the storyteller is told not to ask those elsewhere for anything.
import assert from "node:assert/strict";
import { call as http } from "./lib/enforce-campaign.mjs";
import { suite } from "./lib/enforce-harness.mjs";
import { openWorld } from "./lib/enforce-world.mjs";
import { call, failure, fakeModel, reply, settleQueue } from "./lib/enforce-narrator.mjs";

const { test, finish } = suite("test-enforce-fight-break");
const { fightTakesBreak } = await import("../src/lib/dm/fight-break-logic.ts");
const { fightBreakDue } = await import("../src/lib/dm/fight-break.ts");
const { getParty } = await import("../src/lib/db/party.ts");
const { getFloor, setFloor } = await import("../src/lib/db/campaigns.ts");
const { getClock, advanceClock } = await import("../src/lib/db/clock.ts");
const { getWaitingFight, saveEncounter } = await import("../src/lib/db/encounters.ts");
const { getCurrentLocation } = await import("../src/lib/db/locations.ts");
const { listRecentMessages } = await import("../src/lib/db/messages.ts");
const { getBattleMapForEncounter, listTokens } = await import("../src/lib/db/battle-maps.ts");
const { setInitiativeFloor } = await import("../src/lib/dm/initiative-floor.ts");
const { setDmStatus } = await import("../src/lib/dm/status.ts");
const { composerGate } = await import("../src/app/campaigns/[campaignId]/composerGate.ts");
const model = await fakeModel();

const prompt = (request) => request.messages.map((message) => (typeof message.content === "string" ? message.content : "")).join("\n");

// Kael fights a goblin; Bram is elsewhere, or left out at the same place.
async function table({ samePlace = false } = {}) {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  model.pointAt(world);
  const users = new Map();
  const [kael, bram] = ["Kael", "Bram"].map((name) => {
    const user = world.addUser(name.toLowerCase());
    const hero = world.addHero({ user, name, class: "fighter", level: 3, maxHp: 30 });
    users.set(hero.id, user);
    return hero;
  });
  await world.invoke("move_party", { visionClear: false, name: "The Docks", layoutDescription: "A long quay under gulls." });
  if (!samePlace) {
    await world.invoke("move_party", { visionClear: false, name: "The Old Mill", layoutDescription: "A leaning mill.", characterIds: [kael.id] });
  }
  const started = await world.invoke("start_encounter", { enemies: [{ monster: "goblin", count: 1 }], ...(samePlace ? { absent: ["Bram"] } : {}) });
  assert.equal(started.ok, true, started.error);
  if (!world.encounter().orderReady) {
    const rolled = await world.invoke("request_roll", { characterId: kael.id, kind: "initiative", reason: "initiative" });
    assert.equal(rolled.ok, true, rolled.error);
  }
  // Kael is up, the goblin has gone: the moment between two turns.
  const ready = () => {
    const fight = world.encounter();
    fight.turnIndex = fight.order.findIndex((entry) => entry.characterId === kael.id);
    delete fight.legendary.due;
    fight.turnBudget = null;
    saveEncounter(fight);
    setFloor(world.campaignId, { mode: "open" });
    setInitiativeFloor(world.campaign(), fight);
  };
  const actions = await world.route("campaigns/[campaignId]/actions");
  const post = async (hero, content, kind = "do") => {
    world.signIn(users.get(hero.id));
    const { status, json } = await http(actions, "POST", { content, kind }, { campaignId: world.campaignId });
    return { status, body: json };
  };
  const lines = (type) => listRecentMessages(world.campaignId, 60).filter((message) => message.authorType === type).map((message) => message.content);
  const here = () => getCurrentLocation(world.campaignId)?.name;
  return { world, kael, bram, ready, post, lines, here, away: () => getParty(world.campaignId).away.map((group) => [group.place, group.ids]) };
}

await test("the rule: between two turns, once a round, with nothing of the fight left open", () => {
  const moment = { floor: "initiative", round: 2, awayRound: 1, playerUp: true, foesOwed: false, foeStanding: true, turnBegun: false, moveWaits: false, diceWait: false };
  assert.equal(fightTakesBreak(moment), true);
  for (const change of [{ awayRound: 2 }, { playerUp: false }, { foesOwed: true }, { foeStanding: false }, { turnBegun: true }, { moveWaits: true }, { diceWait: true }, { floor: "open" }]) {
    assert.equal(fightTakesBreak({ ...moment, ...change }), false, JSON.stringify(change));
  }
});

for (const samePlace of [false, true]) {
  await test(`${samePlace ? "left out of a fight at the same place" : "at another place"}: one reply there, and the fight goes on as it stood`, async () => {
    const { world, kael, bram, ready, post, lines, here, away } = await table({ samePlace });
    const fightPlace = here();
    ready();
    const before = world.encounter();
    const tokens = listTokens(getBattleMapForEncounter(before.id).id).length;
    const clock = getClock(world.campaignId).instant;
    model.script([reply({ text: "The fishwife squints at Bram. What do you tell her?" })]);
    const sent = await post(bram, "I ask the fishwife about the tide.");
    assert.equal(sent.status, 202, JSON.stringify(sent.body));
    await settleQueue(world.campaignId);
    assert.equal(lines("dm").at(-1), "The fishwife squints at Bram. What do you tell her?");
    assert.match(prompt(model.requests.at(-1)), /A fight at .* \(Kael\) stands still for this one reply/);
    const after = world.encounter();
    assert.equal(after?.id, before.id, "the same fight is on again");
    assert.deepEqual([after.round, after.turnIndex, after.order], [before.round, before.turnIndex, before.order]);
    assert.equal(after.legendary.awayRound, before.round);
    assert.equal(listTokens(getBattleMapForEncounter(after.id).id).length, tokens);
    assert.equal(getFloor(world.campaignId).mode, "initiative");
    assert.deepEqual(getFloor(world.campaignId).userIds, [kael.userId]);
    assert.equal(here(), fightPlace);
    assert.deepEqual(away(), [["The Docks", [bram.id]]]);
    assert.equal(getClock(world.campaignId).instant, clock, "no time passed");
    assert.equal(getParty(world.campaignId).fightWaits, null);

    // A second move in the same round waits for the next.
    const asked = model.requests.length;
    assert.equal((await post(bram, "I follow her along the quay.")).status, 202);
    await settleQueue(world.campaignId);
    assert.equal(model.requests.length, asked, "no reply before the round is over");
    assert.equal(world.encounter()?.id, before.id);
    const fight = world.encounter();
    fight.round += 1;
    saveEncounter(fight);
    ready();
    assert.ok(fightBreakDue(world.campaign()), "due again in the next round");
  });
}

await test("the turn that ends in the fight hands over to the one who waits, and Kael's own move goes first", async () => {
  const { world, kael, bram, ready, post, lines } = await table();
  ready();
  const { round } = world.encounter();
  // The GM is busy with Kael's turn as Bram writes.
  setDmStatus(world.campaignId, "narrating");
  const waited = world.encounter();
  waited.legendary.awayRound = round;
  saveEncounter(waited);
  assert.equal((await post(bram, "I ask the fishwife about the tide.")).status, 202);
  setDmStatus(world.campaignId, "idle");
  model.script([
    reply({ calls: [call("end_turn", { characterId: kael.id })] }),
    reply({ text: "Kael circles the goblin." }),
    reply({ text: "The fishwife squints at Bram." }),
  ]);
  assert.equal((await post(kael, "I circle and end my turn.")).status, 202);
  await settleQueue(world.campaignId);
  const told = lines("dm");
  assert.ok(told.indexOf("Kael circles the goblin.") >= 0, JSON.stringify(told));
  assert.ok(told.indexOf("The fishwife squints at Bram.") > told.indexOf("Kael circles the goblin."), JSON.stringify(told));
  assert.ok(world.encounter(), "the fight is on again");
  const inFight = model.requests.map(prompt).find((text) => /While this fight runs/.test(text));
  assert.match(inFight, /never ask them for anything here/);
  assert.doesNotMatch(inFight, /\[Bram[^\n]*fishwife/, "the fight's turn does not read Bram's move");
});

await test("while the fight stands still no hours pass, no second fight starts, nobody leaves it, and its player waits", async () => {
  const { world, kael, bram, ready, post } = await table();
  ready();
  let seen = null;
  model.script([
    reply({ calls: [call("take_rest", { kind: "short", reason: "a breather" })] }),
    reply({ calls: [call("start_encounter", { enemies: [{ monster: "goblin", count: 1 }] })] }),
    reply({ calls: [call("move_party", { name: "The Docks", characterIds: ["everyone"] })] }),
    reply({ text: "The fishwife squints at Bram." }),
  ]);
  const first = model.requests.length;
  assert.equal((await post(bram, "I ask the fishwife about the tide.")).status, 202);
  const until = Date.now() + 10_000;
  while (!getWaitingFight(world.campaignId) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  if (getWaitingFight(world.campaignId)) {
    assert.match(advanceClock(world.campaignId, 8, "hours").error ?? "", /only moments pass/);
    seen = await post(kael, "I strike the goblin.");
  }
  await settleQueue(world.campaignId);
  assert.equal(seen?.status, 409, "Kael is told to wait");
  assert.match(seen.body.error, /goes on right after/);
  const answers = model.results(model.requests.at(-1)).map((entry) => entry.result.error ?? "");
  assert.ok(answers.some((error) => /second one can start/.test(error)), JSON.stringify([first, answers]));
  assert.ok(answers.some((error) => /cannot leave it now/.test(error)), JSON.stringify(answers));
  assert.ok(answers.some((error) => /rest/.test(error)), JSON.stringify(answers));
  assert.ok(world.encounter());
});

await test("a reply that failed leaves nobody stuck: the fighter's next move sets the fight going again", async () => {
  const { world, kael, bram, ready, post, lines } = await table();
  ready();
  model.script(Array.from({ length: 8 }, () => failure(400, "no such model")));
  assert.equal((await post(bram, "I ask the fishwife about the tide.")).status, 202);
  await settleQueue(world.campaignId);
  assert.ok(getWaitingFight(world.campaignId), "it stands still for the Retry");
  model.script([reply({ text: "Kael strikes." }), reply({ text: "The fishwife squints." })]);
  assert.equal((await post(kael, "I shout at the goblin.")).status, 202);
  await settleQueue(world.campaignId);
  assert.ok(world.encounter(), "the fight is on");
  assert.ok(lines("dm").includes("Kael strikes."), JSON.stringify(lines("dm")));
});

await test("a hero who runs to the fight is at its place as it goes on, and joins it by their initiative", async () => {
  const { world, bram, ready, post, here, away } = await table();
  ready();
  model.script([reply({ calls: [call("move_party", { name: "The Old Mill", characterIds: [bram.id] })] }), reply({ text: "Bram bursts through the mill door." })]);
  assert.equal((await post(bram, "I run to the old mill to help.")).status, 202);
  await settleQueue(world.campaignId);
  assert.equal(here(), "The Old Mill");
  assert.deepEqual(away(), []);
  assert.deepEqual(world.encounter()?.awayIds, [bram.id]);
});

await test("the fight over, those left out at its place are with the others again", async () => {
  const { world, kael, ready, post, away } = await table({ samePlace: true });
  ready();
  assert.equal(away().length, 1);
  model.script([reply({ calls: [call("end_encounter", { outcome: "truce", reason: "they talk" })] }), reply({ text: "Blades are lowered." })]);
  const sent = await post(kael, "I lower my sword and offer peace.");
  assert.equal(sent.status, 202, JSON.stringify([sent.body, world.encounter()?.order, world.encounter()?.turnIndex]));
  await settleQueue(world.campaignId);
  assert.equal(world.encounter(), null);
  assert.deepEqual(away(), []);
});

const en = (key, vars = {}) => key.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));

await test("the box is open to a hero outside the fight, and says why it waits to one whose fight stands still", () => {
  const floor = { mode: "initiative", userIds: ["kael-user"], currentName: "Kael", round: 2 };
  const base = { floor, sheets: [], meUserId: "bram-user", kind: "do", myName: "Bram", leadPrivate: false, openingNarrationPlaying: false };
  assert.equal(composerGate(en, base).inputBlocked, true, "as before without it");
  const open = composerGate(en, { ...base, outsideFight: true });
  assert.deepEqual([open.inputBlocked, open.placeholder], [false, "What does Bram do?"]);
  assert.equal(composerGate(en, { ...base, floor: { mode: "hold", next: floor }, enemyTurns: true, outsideFight: true }).inputBlocked, false);
  assert.equal(composerGate(en, { ...base, floor: { mode: "hold", next: { mode: "open" } }, outsideFight: true }).inputBlocked, true, "the lead's own hold holds everyone");
  const waits = composerGate(en, { ...base, meUserId: "kael-user", floor: { mode: "open" }, fightWaits: true });
  assert.equal(waits.inputBlocked, true);
  assert.match(waits.placeholder, /goes on right after/);
  assert.equal(composerGate(en, { ...base, kind: "ooc", floor: { mode: "open" }, fightWaits: true }).inputBlocked, false);
});

model.close();
await finish();
