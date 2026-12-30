// A German table's region map showed one city twice: "Tiefwasser" with its
// wards, and across the water "Waterdeep", which the storyteller had named as
// the bigger place of the next house. A place is now found under the name
// another language's books give it, and two entries that are one place are
// folded into one from the Codex, everything kept and undone whole.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-one-place-two-names");
const world = await openWorld();
const { translatedPlaceName } = await import("../src/lib/overworld/place-name-pairs.ts");
const places = await import("../src/lib/db/locations.ts");
const { getOverworld } = await import("../src/lib/db/overworld.ts");
const { mergePlaces, placeMergeSuggestions } = await import("../src/lib/codex/merge-places.ts");
const { undoMerge } = await import("../src/lib/codex/merge.ts");
const { updateParty, getParty } = await import("../src/lib/db/party.ts");
const npcs = await import("../src/lib/db/npcs.ts");
const messages = await import("../src/lib/db/messages.ts");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { getDatabase } = await import("../src/lib/db/core.ts");
const { getWorldDoc, saveWorldDoc } = await import("../src/lib/db/world-forge.ts");

const id = world.campaignId;
const hero = world.addHero({ class: "bard", level: 3 });
const db = getDatabase();
const named = (name) => places.listLocations(id).find((place) => place.name === name) ?? null;
const move = (args) => world.invoke("move_party", { visionClear: false, ...args });

await test("A name pairs with its translation, whole and with or without an article.", () => {
  for (const [a, b] of [["Waterdeep", "Tiefwasser"], ["tiefwasser", "WATERDEEP"], ["Sword Coast", "die Schwertküste"], ["The Yawning Portal", "Das Gähnende Portal"]]) {
    assert.equal(translatedPlaceName(a, b), true, `${a} / ${b}`);
  }
  for (const [a, b] of [["Waterdeep", "Neverwinter"], ["Hafen von Tiefwasser", "Waterdeep"], ["Oakhollow", "Oakhollow"], ["", ""]]) {
    assert.equal(translatedPlaceName(a, b), false, `${a} / ${b}`);
  }
});

await test("A house said to be part of Waterdeep is filed under the Tiefwasser on record.", async () => {
  await move({ name: "Alte Mühle", partOf: "Tiefwasser" });
  await move({ name: "Rote Schmiede", partOf: "Waterdeep" });
  assert.equal(named("Rote Schmiede").parentName, "Tiefwasser");
  assert.equal(named("Waterdeep"), null, "a second city was made");
  assert.equal(places.getLocationByName(id, "Waterdeep").name, "Tiefwasser");
});

// The table as it was before the pairs: both cities on record.
const now = new Date().toISOString();
const german = named("Tiefwasser");
const englishId = crypto.randomUUID();
db.prepare(
  `INSERT INTO locations (id, campaign_id, name, layout_description, connections_json, visited, is_current, realm_id, map_image_json, created_at, updated_at)
   VALUES (?, ?, 'Waterdeep', 'A city by the sea.', '["Alte Mühle","Tiefwasser","Oakhollow"]', 1, 0, '', ?, ?, ?)`,
).run(englishId, id, JSON.stringify({ url: "/uploads/new.webp", kept: [{ url: "/uploads/old.webp" }] }), now, now);
places.insertKnownLocation({ campaignId: id, name: "Oakhollow", connections: ["Waterdeep"] });
db.prepare(`UPDATE locations SET parent_name = 'Waterdeep' WHERE id = ?`).run(named("Rote Schmiede").id);
db.prepare(`UPDATE locations SET map_image_json = ? WHERE id = ?`).run(JSON.stringify({ url: "/uploads/mine.webp" }), german.id);
npcs.upsertNpc({ campaignId: id, name: "Quillon", location: "waterdeep" });
db.prepare(`INSERT INTO shops (id, campaign_id, name, location_id, location_name, created_at, updated_at) VALUES (?, ?, 'Hats', ?, 'Waterdeep', ?, ?)`).run(crypto.randomUUID(), id, englishId, now, now);
const told = messages.insertCampaignMessage({ seq: allocateSeq(id), campaignId: id, authorType: "dm", userId: null, content: "Waterdeep lies before you.", locationId: englishId });
updateParty(id, (party) => ({ ...party, away: [{ place: "Waterdeep", ids: [hero.id], heard: 0, left: 0 }] }));
const doc = getWorldDoc(id);
const entry = { typeId: "", folderId: "", canon: "canon", article: "", hiddenTruth: "", notes: "", fields: {}, aliases: [], tags: [], image: "", wfId: "", bindings: [] };
doc.entries[`location:${englishId}`] = { ...entry, article: "Splendid." };
saveWorldDoc(id, doc);
getOverworld(id);

const everything = () =>
  Object.fromEntries(
    ["locations", "npcs", "shops", "campaign_messages", "overworld_maps", "codex_marks", "world_forge", "campaigns"].map((table) => [
      table,
      db.prepare(`SELECT * FROM ${table} WHERE ${table === "campaigns" ? "id" : "campaign_id"} = ? ORDER BY 1, 2`).all(id).map((row) => ({ ...row, updated_at: "" })),
    ]),
  );
const merge = (keepId, mergeId) => mergePlaces({ campaignId: id, keepId, mergeId, userId: "" });

await test("Two entries become one: parts, ways, people, shops, passages, the split party and both maps.", () => {
  const before = everything();
  const spot = getOverworld(id).anchors[german.id];
  const done = merge(german.id, englishId);
  assert.ok("merge" in done, done.error);
  const one = places.getLocationByName(id, "Waterdeep");
  assert.equal(one.id, german.id);
  assert.equal(one.name, "Tiefwasser");
  assert.equal(one.visited, true);
  assert.equal(one.layoutDescription, `${german.layoutDescription}\n\nA city by the sea.`);
  assert.deepEqual([...one.connections].sort(), ["Alte Mühle", "Oakhollow"]);
  assert.deepEqual(named("Oakhollow").connections, ["Tiefwasser"]);
  assert.equal(named("Rote Schmiede").parentName, "Tiefwasser");
  assert.equal(npcs.getNpcByName(id, "Quillon").location, "Tiefwasser");
  assert.deepEqual({ ...db.prepare(`SELECT location_id, location_name FROM shops WHERE campaign_id = ?`).get(id) }, { location_id: german.id, location_name: "Tiefwasser" });
  assert.equal(messages.getCampaignMessage(told.id).locationId, german.id);
  assert.match(messages.getCampaignMessage(told.id).content, /^Waterdeep/, "told prose was rewritten");
  assert.equal(getParty(id).away[0].place, "Tiefwasser");
  const map = JSON.parse(db.prepare(`SELECT map_image_json AS map FROM locations WHERE id = ?`).get(german.id).map);
  assert.deepEqual([map.url, ...map.kept.map((image) => image.url)], ["/uploads/mine.webp", "/uploads/new.webp", "/uploads/old.webp"]);
  assert.deepEqual(getOverworld(id).anchors[german.id], spot, "the city moved on the region map");
  assert.equal(getWorldDoc(id).entries[`location:${german.id}`].article, "Splendid.");
  assert.ok(!JSON.stringify(everything()).includes(englishId), "something still points at the row that is gone");

  const undone = undoMerge(id, done.merge.id);
  assert.equal(undone.kept, 0, undone.error);
  assert.deepEqual(everything(), before, "the undo did not put the table back");
  assert.ok("error" in undoMerge(id, done.merge.id), "undone twice");
});

await test("Whichever name stays, the party stands in one place, also after an undo it walked on before.", async () => {
  db.prepare(`UPDATE locations SET is_current = (id = ?) WHERE campaign_id = ?`).run(german.id, id);
  const current = () => places.listLocations(id).filter((place) => place.isCurrent).map((place) => place.name);
  const done = merge(englishId, german.id);
  assert.ok("merge" in done, done.error);
  assert.deepEqual(current(), ["Waterdeep"]);
  assert.equal(named("Alte Mühle").parentName, "Waterdeep");
  await move({ name: "Oakhollow" });
  assert.ok(!("error" in undoMerge(id, done.merge.id)));
  assert.deepEqual(current(), ["Oakhollow"]);
  assert.equal(named("Alte Mühle").parentName, "Tiefwasser");
  assert.equal(places.getLocationByName(id, "Tiefwasser").id, german.id);
});

await test("A place folded into its own part leaves no place inside itself.", () => {
  db.prepare(`UPDATE locations SET parent_name = 'Waterdeep' WHERE id = ?`).run(german.id);
  const done = merge(german.id, englishId);
  assert.ok("merge" in done, done.error);
  assert.ok(!named("Tiefwasser").parentName);
  assert.ok(!("error" in undoMerge(id, done.merge.id)));
  assert.equal(named("Tiefwasser").parentName, "Waterdeep");
  db.prepare(`UPDATE locations SET parent_name = '' WHERE id = ?`).run(german.id);
});

await test("No merge while a reply is being written.", () => {
  const turn = crypto.randomUUID();
  db.prepare(`UPDATE dm_turns SET status = 'done' WHERE campaign_id = ?`).run(id);
  const row = db.prepare(`SELECT * FROM dm_turns WHERE campaign_id = ? LIMIT 1`).get(id);
  const copy = { ...row, id: turn, actor: "ai", status: "running", created_at: "2999-01-01T00:00:00.000Z" };
  db.prepare(`INSERT INTO dm_turns (${Object.keys(copy).join(", ")}) VALUES (${Object.keys(copy).map(() => "?").join(", ")})`).run(...Object.values(copy));
  assert.match(merge(german.id, englishId).error ?? "", /still answering/);
  db.prepare(`DELETE FROM dm_turns WHERE id = ?`).run(turn);
  assert.ok(named("Waterdeep") && named("Tiefwasser"));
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

await test("Behind the spoiler shield the lead is offered the pair, merges it and takes it back.", async () => {
  places.insertKnownLocation({ campaignId: id, name: "Schwertküste" });
  places.setLocationHidden(id, named("Schwertküste").id, true);
  assert.equal((await send(world.owner, "PUT", "campaigns/[campaignId]/spoiler-shield", { body: { on: true } })).status, 200);
  const listed = await send(world.owner, "GET", CODEX);
  assert.deepEqual(listed.body.placeMergeSuggestions.map(({ a, b }) => [a.name, b.name].sort()), [["Tiefwasser", "Waterdeep"]]);
  const secret = await send(world.owner, "POST", `${CODEX}/merge`, { body: { action: "merge", kind: "place", keepId: german.id, mergeId: named("Schwertküste").id } });
  assert.equal(secret.status, 404);
  const done = await send(world.owner, "POST", `${CODEX}/merge`, { body: { action: "merge", kind: "place", keepId: german.id, mergeId: englishId } });
  assert.equal(done.status, 200, done.body.error);
  const read = await send(world.owner, "GET", `${CODEX}/[kind]/[entryId]`, { params: { kind: "place", entryId: german.id } });
  assert.equal(read.body.merged.mergeName, "Waterdeep");
  const undone = await send(world.owner, "DELETE", `${CODEX}/merge/[mergeId]`, { params: { mergeId: done.body.merge.id } });
  assert.equal(undone.status, 200, undone.body.error);
  assert.equal((await send(world.owner, "POST", `${CODEX}/merge`, { body: { action: "dismiss", kind: "place", keepId: german.id, mergeId: englishId } })).status, 200);
  assert.deepEqual(placeMergeSuggestions(id, new Set([german.id, englishId])), []);
});

await test("A player who does not run the table is offered no merge of places and may make none.", async () => {
  const player = world.addUser("pat");
  world.addHero({ user: player, name: "Pat" });
  assert.equal((await send(player, "GET", CODEX)).body.placeMergeSuggestions, undefined);
  assert.equal((await send(player, "POST", `${CODEX}/merge`, { body: { action: "merge", kind: "place", keepId: german.id, mergeId: englishId } })).status, 403);
});

finish();
