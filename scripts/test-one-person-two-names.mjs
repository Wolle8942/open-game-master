// "Theo" and "Theodoric Lamb" were two people at the table, with two
// faces: the names share no whole word and are no typo apart, so nothing saw
// they were close. A close name is now asked about before a second person
// exists, and two entries that are one person are folded into one from the
// Codex, everything kept and undone whole.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-one-person-two-names");
const { matchEntity, numberedApart } = await import("../src/lib/dm/entity-logic.ts");
const { closePairs, planMerge, pairKey } = await import("../src/lib/dm/entity-review-logic.ts");
const npcs = await import("../src/lib/db/npcs.ts");
const messages = await import("../src/lib/db/messages.ts");
const near = await import("../src/lib/dm/near-names.ts");
const { seated } = await import("../src/lib/dm/speech-lines.ts");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const merge = await import("../src/lib/codex/merge.ts");
const { getDatabase } = await import("../src/lib/db/core.ts");
const { getWorldDoc, saveWorldDoc } = await import("../src/lib/db/world-forge.ts");
const { getCampaignById } = await import("../src/lib/db/campaigns.ts");
const relationships = await import("../src/lib/db/relationships.ts");
const { codexMarks, setCodexMark } = await import("../src/lib/db/codex.ts");

const world = await openWorld();
const id = world.campaignId;
const hero = world.addHero({ class: "bard", level: 3 });
const db = getDatabase();
const named = (name) => npcs.getNpcByName(id, name);
const set = (args) => world.invoke("set_npc", { gender: "Male", ...args });

await test("A short form is a close name, never the same one.", () => {
  const match = matchEntity("Theo", ["Theodoric Lamb"]);
  assert.equal(match?.tier, "short");
  assert.equal(match.needsConfirmation, true);
  assert.equal(matchEntity("Theodoric Lamb", ["Theo"])?.tier, "short");
  assert.equal(matchEntity("Theo Lamb", ["Theodoric Lamb"])?.tier, "short");
});

await test("Different people with names alike are not taken for short forms.", () => {
  for (const [a, b] of [["Wirt", "Wirtin"], ["Priester", "Priesterin"], ["Theo Stein", "Theodoric Lamb"], ["Th", "Theodoric"], ["Dori", "Theodoric Lamb"]]) {
    assert.notEqual(matchEntity(a, [b])?.tier, "short", `${a} / ${b}`);
  }
  assert.equal(numberedApart("Wache 1", "Wache 2"), true);
  assert.equal(numberedApart("Wache 1", "Hauptmann 2"), false);
  assert.deepEqual(closePairs([{ name: "Wache 1", aliases: [] }, { name: "Wache 2", aliases: [] }], { aliases: true }), []);
});

await test("A form of address with one part of a name is close to the name in full.", () => {
  for (const [a, b] of [["Lady Mirelle", "Mirelle Ashdown"], ["Lady Ashdown", "Mirelle Ashdown"], ["Frau Ashdown", "Mirelle Ashdown"], ["Gräfin Mirelle", "Mirelle Ashdown"], ["Old Warden Mirelle", "Mirelle Ashdown"]]) {
    for (const [name, known] of [[a, b], [b, a]]) {
      const match = matchEntity(name, [known]);
      assert.equal(match?.tier, "address", `${name} / ${known}`);
      assert.equal(match.needsConfirmation, true);
    }
  }
  // One family, one rank, a married couple, and a title of two people.
  for (const [a, b] of [["Osric Ashdown", "Mirelle Ashdown"], ["Captain Marla", "Captain Venn"], ["Lord Ashdown", "Lady Ashdown"], ["Lady Mirelle", "Lady Corvane"], ["Lady Mirelle", "Osric Ashdown"]]) {
    assert.equal(matchEntity(a, [b]), null, `${a} / ${b}`);
  }
  const roster = ["Lady Mirelle", "Mirelle Ashdown", "Osric Ashdown"].map((name) => ({ name, aliases: [] }));
  assert.deepEqual(closePairs(roster, { aliases: false }).map(([a, b]) => `${a.name}/${b.name}`), ["Lady Mirelle/Mirelle Ashdown"]);
});

await test("Every close pair is offered, and an alias only to a reader who may know it.", () => {
  const roster = [{ name: "Theo", aliases: [] }, { name: "Marla", aliases: [] }, { name: "Theodoric Lamb", aliases: [] }, { name: "The Factor", aliases: ["Marla"] }];
  const pairs = (aliases) => closePairs(roster, { aliases }).map(([a, b]) => `${a.name}/${b.name}`);
  assert.deepEqual(pairs(true), ["Theo/Theodoric Lamb", "Marla/The Factor"]);
  assert.deepEqual(pairs(false), ["Theo/Theodoric Lamb"]);
});

await test("A keeper with a full list of names still learns the absorbed one.", () => {
  const plan = planMerge({ name: "Marla", aliases: Array.from({ length: 12 }, (_, at) => `Name ${at}`) }, { name: "Venn", aliases: [] });
  assert.equal(plan.aliases.length, 12);
  assert.ok(plan.aliases.includes("Venn"));
});

await test("set_npc asks before it registers a close name, and sameAs makes both names one person.", async () => {
  await set({ name: "Theodoric Lamb", attitude: "friendly" });
  const asked = await set({ name: "Theo" });
  assert.equal(asked.ok, false);
  assert.match(asked.error, /Theodoric Lamb is, and the names are close/);
  assert.equal(npcs.listNpcs(id).length, 1, "a second row was made before the answer");
  const told = await set({ name: "Theo", sameAs: "Theodoric Lamb", trait: "Writes guidebooks." });
  assert.equal(told.ok, true, told.error);
  assert.equal(npcs.listNpcs(id).length, 1);
  assert.equal(named("Theo").id, named("Theodoric Lamb").id);
  assert.equal(named("Theo").attitude, "friendly");
});

await test("A name that could be any of a family is asked about with all of them named.", async () => {
  for (const name of ["Osric Ashdown", "Mirelle Ashdown"]) assert.equal((await set({ name })).ok, true);
  const asked = await set({ name: "Lady Ashdown" });
  assert.equal(asked.ok, false);
  assert.match(asked.error, /Osric Ashdown/);
  assert.match(asked.error, /Mirelle Ashdown/);
  assert.equal((await set({ name: "Lady Ashdown", sameAs: "Mirelle Ashdown" })).ok, true);
  assert.equal(named("Lady Ashdown").id, named("Mirelle Ashdown").id);
  assert.equal((await set({ name: "Lady Mirelle" })).ok, false, "and the first name with a title is asked about too");
});

await test("Two people with close names stay two: the same call again registers the second.", async () => {
  await set({ name: "Marla Venn" });
  assert.equal((await set({ name: "Marla" })).ok, false);
  const again = await set({ name: "Marla" });
  assert.equal(again.ok, true, again.error);
  assert.notEqual(named("Marla").id, named("Marla Venn").id);
  const both = await set({ name: "Marla", sameAs: "Marla Venn" });
  assert.equal(both.ok, false, "two tracked people were folded by a tool call");
  assert.notEqual(named("Marla").id, named("Marla Venn").id);
});

await test("A line spoken under a close name starts no second person, and finds its speaker once the narrator says who it is.", () => {
  npcs.upsertNpc({ campaignId: id, name: "Bartholomew Finch" });
  const campaign = getCampaignById(id);
  const [spoken] = seated(campaign, [{ line: "Good evening!", speaker: { kind: "npc", id: "", name: "Bart", proposed: true } }]);
  assert.deepEqual(spoken.speaker, { kind: "npc", id: "", name: "Bart" });
  assert.equal(named("Bart"), null);
  const message = messages.insertCampaignMessage({ seq: allocateSeq(id), campaignId: id, authorType: "dm", userId: null, content: "\"Good evening!\" says Bart.", speech: [spoken] });
  assert.match(near.nearNamesForPrompt(id), /"Bart" spoke and is not tracked; Bartholomew Finch is/);
  assert.ok("npc" in near.takeSameAs(id, "Bart", "Bartholomew Finch"));
  assert.equal(messages.getCampaignMessage(message.id).speech[0].speaker.id, named("Bartholomew Finch").id);
  assert.equal(near.nearNamesForPrompt(id), "");
  // A name close to nobody's is registered as it always was.
  const [stranger] = seated(campaign, [{ line: "Halt!", speaker: { kind: "npc", id: "", name: "Quillon", proposed: true } }]);
  assert.equal(stranger.speaker.id, named("Quillon").id);
});

// ---- the merge ----

const everything = () =>
  Object.fromEntries(
    ["npcs", "relationships", "world_facts", "campaign_messages", "shops", "codex_marks", "world_forge"].map((table) => [
      table,
      db.prepare(`SELECT * FROM ${table} WHERE campaign_id = ? ORDER BY 1, 2, 3`).all(id).map((row) => ({ ...row, updated_at: "" })),
    ]),
  );

function twoRows() {
  const long = npcs.upsertNpc({ campaignId: id, name: "Aldemar Quist", trait: "Owes the guild." });
  const short = npcs.upsertNpc({ campaignId: id, name: "Ald", trait: "Wears a green hat.", gender: "Male", location: "The Goose" });
  npcs.setNpcPortrait(long.id, "/uploads/11111111-1111-4111-8111-111111111111.webp");
  npcs.setNpcPortrait(short.id, "/uploads/22222222-2222-4222-8222-222222222222.webp");
  npcs.setNpcVoice(id, short.id, { voiceId: "voice-a", speed: 1 });
  npcs.markNpcMet(short.id);
  const now = new Date().toISOString();
  relationships.ensureRelationship({ campaignId: id, characterId: hero.id, characterName: hero.name, subjectKind: "npc", subjectName: "Aldemar Quist", subjectId: long.id });
  const bond = relationships.ensureRelationship({ campaignId: id, characterId: hero.id, characterName: hero.name, subjectKind: "npc", subjectName: "Ald", subjectId: short.id });
  relationships.patchRelationship(bond.id, { approval: 35 });
  db.prepare(`INSERT INTO shops (id, campaign_id, name, keeper_npc_id, created_at, updated_at) VALUES (?, ?, 'Hats', ?, ?, ?)`).run(crypto.randomUUID(), id, short.id, now, now);
  const message = messages.insertCampaignMessage({ seq: allocateSeq(id), campaignId: id, authorType: "dm", userId: null, content: "\"A hat?\" says Ald.", speech: [{ line: "A hat?", speaker: { kind: "npc", id: short.id, name: "Ald" } }] });
  setCodexMark(id, "person", short.id, { pinned: true });
  const doc = getWorldDoc(id);
  const entry = { typeId: "", folderId: "", canon: "canon", article: "", hiddenTruth: "", notes: "", fields: {}, aliases: [], tags: [], image: "", wfId: "", bindings: [] };
  doc.entries[`npc:${long.id}`] = { ...entry, article: "A clerk." };
  doc.entries[`npc:${short.id}`] = { ...entry, article: "A hatter." };
  const link = { veracity: "true", oneway: false, rank: "" };
  doc.links.push({ id: "l1", from: `npc:${short.id}`, to: `npc:${named("Marla").id}`, label: "sister", ...link }, { id: "l2", from: `npc:${short.id}`, to: `npc:${long.id}`, label: "rival", ...link });
  saveWorldDoc(id, doc);
  return { long, short, message };
}

const { long, short, message } = twoRows();

await test("Two entries become one: chosen name and face, the other's voice, notes, bond, lines, shop and World page.", () => {
  const before = everything();
  const done = merge.mergePeople({ campaignId: id, keepId: long.id, mergeId: short.id, picture: "merge", userId: "" });
  assert.ok("merge" in done, done.error);
  const one = named("Ald");
  assert.equal(one.id, long.id);
  assert.equal(one.name, "Aldemar Quist");
  assert.match(one.portraitUrl, /22222222/);
  assert.equal(one.voice.voiceId, "voice-a");
  assert.equal(one.trait, "Owes the guild. Wears a green hat.");
  assert.equal(one.location, "The Goose");
  assert.equal(one.gender, "Male");
  assert.ok(one.metAt);
  assert.equal(relationships.getRelationship(id, hero.id, "Aldemar Quist").approval, 35);
  assert.equal(messages.getCampaignMessage(message.id).speech[0].speaker.id, long.id);
  assert.equal(db.prepare(`SELECT keeper_npc_id AS keeper FROM shops WHERE campaign_id = ?`).get(id).keeper, long.id);
  assert.equal(codexMarks(id).get(`person:${long.id}`).pinned, true);
  const doc = getWorldDoc(id);
  assert.equal(doc.entries[`npc:${long.id}`].article, "A clerk.\n\nA hatter.");
  assert.deepEqual(doc.links.map((link) => [link.from, link.label]), [[`npc:${long.id}`, "sister"]]);
  // Nothing at the table still points at the row that is gone.
  assert.ok(!JSON.stringify(everything()).includes(short.id));

  const undone = merge.undoMerge(id, done.merge.id);
  assert.equal(undone.kept, 0, undone.error);
  assert.deepEqual(everything(), before, "the undo did not put the table back");
  assert.ok("error" in merge.undoMerge(id, done.merge.id), "undone twice");
});

await test("An undo keeps what play changed since.", () => {
  const done = merge.mergePeople({ campaignId: id, keepId: long.id, mergeId: short.id, picture: "keep", userId: "" });
  assert.match(named("Ald").portraitUrl, /11111111/);
  npcs.setNpcAttitude(long.id, "hostile", "turn");
  npcs.addNpcAlias(long.id, "The Clerk");
  assert.ok(!("error" in merge.undoMerge(id, done.merge.id)));
  assert.equal(named("Ald").id, short.id);
  assert.equal(named("Aldemar Quist").attitude, "hostile");
  assert.deepEqual(named("Aldemar Quist").aliases, ["The Clerk"]);
});

await test("A pair is suggested until it is dismissed or merged, and only among the people listed.", () => {
  const all = new Set(npcs.listNpcs(id).map((npc) => npc.id));
  const pairs = (listed) => merge.mergeSuggestions(id, listed, false).map(({ a, b }) => [a.name, b.name].sort().join("/"));
  assert.ok(pairs(all).includes("Ald/Aldemar Quist"));
  assert.ok(!pairs(new Set([long.id])).length);
  npcs.dismissMerge(id, pairKey("Ald", "Aldemar Quist"));
  assert.ok(!pairs(all).includes("Ald/Aldemar Quist"));
});

// ---- the routes ----

const send = async (user, method, name, { body, params = {} } = {}) => {
  world.signIn(user);
  const handler = (await world.route(name))[method];
  const response = await handler(
    new Request("http://test/x", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }),
    { params: Promise.resolve({ campaignId: id, ...params }) },
  );
  return { status: response.status, body: await response.json() };
};
const CODEX = "campaigns/[campaignId]/codex";

await test("Behind the spoiler shield the lead still merges people the party knows, and is told of nobody else.", async () => {
  const stranger = npcs.upsertNpc({ campaignId: id, name: "Quillonard Ash" });
  assert.equal((await send(world.owner, "PUT", "campaigns/[campaignId]/spoiler-shield", { body: { on: true } })).status, 200);
  const known = npcs.upsertNpc({ campaignId: id, name: "Rosamund Vale" });
  const brief = npcs.upsertNpc({ campaignId: id, name: "Rosa" });
  npcs.markNpcHeard(known.id);
  npcs.markNpcHeard(brief.id);
  npcs.markNpcHeard(named("Quillon").id);
  const listed = await send(world.owner, "GET", CODEX);
  assert.equal(listed.body.curates, false, "the shield is not up");
  assert.deepEqual(listed.body.mergeSuggestions.map(({ a, b }) => [a.name, b.name].sort()), [["Rosa", "Rosamund Vale"]]);
  const secret = await send(world.owner, "POST", `${CODEX}/merge`, { body: { action: "merge", keepId: named("Quillon").id, mergeId: stranger.id } });
  assert.equal(secret.status, 404);
  assert.ok(!JSON.stringify(secret.body).includes("Quillonard"));
  const done = await send(world.owner, "POST", `${CODEX}/merge`, { body: { action: "merge", keepId: known.id, mergeId: brief.id } });
  assert.equal(done.status, 200, done.body.error);
  const entry = await send(world.owner, "GET", `${CODEX}/[kind]/[entryId]`, { params: { kind: "person", entryId: known.id } });
  assert.equal(entry.body.merged.mergeName, "Rosa");
  const undone = await send(world.owner, "DELETE", `${CODEX}/merge/[mergeId]`, { params: { mergeId: done.body.merge.id } });
  assert.equal(undone.status, 200, undone.body.error);
  assert.equal(named("Rosa").id, brief.id);
});

await test("A player who does not run the table is offered no merge and may make none.", async () => {
  const player = world.addUser("pat");
  world.addHero({ user: player, name: "Pat" });
  assert.equal((await send(player, "GET", CODEX)).body.mergeSuggestions, undefined);
  const tried = await send(player, "POST", `${CODEX}/merge`, { body: { action: "merge", keepId: long.id, mergeId: short.id } });
  assert.equal(tried.status, 403);
});

finish();
