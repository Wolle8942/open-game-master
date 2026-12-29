// The spoiler shield (src/lib/dm/viewer.ts shieldCaps): whoever steers a
// table the AI narrates can play at it without reading ahead. What each
// route then keeps back is swept in test-seat-visibility.mjs; this suite
// holds what the shield is, whose it is, and what still works behind it.
// Run: npx vitest run scripts/test-spoiler-shield.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fight, maps } from "./lib/moving-parts-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-spoiler-shield");
const campaigns = await import("../src/lib/db/campaigns.ts");
const locations = await import("../src/lib/db/locations.ts");
const notes = await import("../src/lib/db/notes.ts");
const { patchSheet } = await import("../src/lib/db/sheets.ts");
const events = await import("../src/lib/events.ts");
const { capsForRole, isShielded, shieldCaps } = await import("../src/lib/dm/viewer.ts");
const { payloadForViewer, viewerFor } = await import("../src/lib/table-delivery.ts");
const { openWorld } = await import("./lib/enforce-world.mjs");

function caller(world) {
  return async (user, method, name, { body, query = "", params = {} } = {}) => {
    world.signIn(user);
    const mod = await world.route(name);
    const response = await mod[method](
      new Request(`http://test/x${query}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      { params: Promise.resolve({ campaignId: world.campaignId, ...params }) },
    );
    const text = await response.text();
    return { status: response.status, text, json: () => JSON.parse(text) };
  };
}
const SHIELD = "campaigns/[campaignId]/spoiler-shield";
const TABLE = "campaigns/[campaignId]";

await test("the shield takes every secret and leaves the seat's own standing", () => {
  const lead = capsForRole("lead", "ai");
  assert.ok(lead.secretStory && lead.runsTable, "a lead at an AI table holds the secrets");
  const behind = shieldCaps(lead, "on");
  for (const right of ["secretStory", "enemyNumbers", "fullMap", "storytellerSecrets", "adjudicates"]) {
    assert.equal(behind[right], false, right);
  }
  assert.ok(behind.runsTable && behind.steersStory && isShielded(behind), "steering shows nothing and stays");
  assert.equal(behind.needsCharacter, lead.needsCharacter);
  assert.equal(behind.countsInParty, lead.countsInParty);
  const lifted = shieldCaps(lead, "lifted");
  assert.ok(lifted.secretStory && !isShielded(lifted) && lifted.spoilerShield === "lifted");
  assert.equal(shieldCaps(lead, "off"), lead);
  const player = capsForRole("player", "ai");
  assert.equal(shieldCaps(player, "on"), player, "a player has nothing to be shielded from");
});

await test("it is one member's own: off to begin with, kept, and refused to a player", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  const player = world.addUser("pat");
  world.addHero({ name: "Lead" });
  world.addHero({ user: player, name: "Pat" });
  assert.equal((await call(world.owner, "GET", TABLE)).json().caps.spoilerShield, undefined);
  assert.equal((await call(player, "PUT", SHIELD, { body: { on: true } })).status, 403);
  assert.equal((await call(world.owner, "PUT", SHIELD, { body: {} })).status, 400);
  assert.equal((await call(world.owner, "PUT", SHIELD, { body: { on: true } })).status, 200);
  assert.equal(campaigns.getMemberSpoilerShield(world.campaignId, world.owner.id), "on");
  assert.equal(campaigns.getMemberSpoilerShield(world.campaignId, player.id), "off");
  const caps = (await call(world.owner, "GET", TABLE)).json().caps;
  assert.equal(caps.spoilerShield, "on");
  assert.equal(caps.secretStory, false);
  assert.equal(caps.runsTable, true);
  const changed = { userId: world.owner.id };
  assert.deepEqual(payloadForViewer("spoiler_shield_changed", changed, viewerFor(world.campaignId, world.owner.id)), {}, "their own screens are told");
  assert.equal(payloadForViewer("spoiler_shield_changed", changed, viewerFor(world.campaignId, player.id)), null, "nobody else's");
  world.close();
});

await test("the campaign's playUnspoiled and the switch at the top of the table are one switch", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  world.addHero({ name: "Lead" });
  const id = world.campaignId;
  const setting = () => campaigns.getCampaignById(id).gameSettings.playUnspoiled;
  const caps = () => campaigns.capsFor(campaigns.getCampaignById(id), world.owner.id);
  const settings = (playUnspoiled) => call(world.owner, "PATCH", "campaigns/[campaignId]/settings", { body: { playUnspoiled } });
  // A table from before the two were one: only the member's own shield is up.
  campaigns.setMemberSpoilerShield(id, world.owner.id, "on");
  assert.ok(isShielded(caps()) && !setting(), "an update takes no shield down");
  await call(world.owner, "PUT", SHIELD, { body: { on: false } });
  assert.ok(caps().secretStory);
  await settings(true);
  assert.ok(isShielded(caps()));
  assert.equal(campaigns.getMemberSpoilerShield(id, world.owner.id), "on");
  await call(world.owner, "PUT", SHIELD, { body: { on: false } });
  assert.equal(setting(), false, "taken down at the top of the table, it is down");
  assert.equal(caps().spoilerShield, "lifted");
  await call(world.owner, "PUT", SHIELD, { body: { on: true } });
  assert.equal(setting(), true);
  await settings(false);
  assert.equal(caps().spoilerShield, "lifted");
  // An unrelated change says nothing of it.
  await call(world.owner, "PUT", SHIELD, { body: { on: true } });
  await call(world.owner, "PATCH", "campaigns/[campaignId]/settings", { body: { ttsEnabled: false } });
  assert.ok(isShielded(caps()));
  world.close();
});

await test("a GM who set up a table the AI narrates has the same switch, and still directs the narrator behind it", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  world.addHero({ name: "Lead" });
  const gm = world.addUser("gm");
  const id = world.campaignId;
  campaigns.setCampaignStatus(id, "lobby");
  campaigns.joinByInviteCode(gm.id, world.campaign().inviteCode);
  campaigns.setCampaignStatus(id, "active");
  campaigns.setDmMode(id, "steered", gm.id);
  assert.equal((await call(gm, "PUT", SHIELD, { body: { on: true } })).status, 200);
  assert.equal(campaigns.getCampaignById(id).gameSettings.playUnspoiled, false, "the lead's setting is not the GM's to move");
  assert.equal((await call(gm, "GET", "campaigns/[campaignId]/arc")).status, 403);
  assert.equal((await call(gm, "GET", "campaigns/[campaignId]/dm/maps")).status, 403);
  assert.equal((await call(gm, "POST", "campaigns/[campaignId]/director", { body: { absoluteCommand: "A storm rolls in." } })).status, 200);
  world.close();
});

await test("behind it only places the party has been to are sent, a module's unmarked ones included", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  world.addHero({ name: "Lead" });
  const id = world.campaignId;
  locations.upsertCurrentLocation({ campaignId: id, name: "Saltmere", layoutDescription: "A harbour." });
  const far = locations.insertKnownLocation({ campaignId: id, name: "Greywatch", layoutDescription: "A keep." });
  const names = async (name, query = "") => {
    const body = (await call(world.owner, "GET", name, { query })).text;
    return ["Saltmere", "Greywatch"].filter((place) => body.includes(place));
  };
  const event = (place) => payloadForViewer("location_updated", { location: place }, viewerFor(id, world.owner.id));
  assert.deepEqual(await names(TABLE), ["Saltmere", "Greywatch"]);
  await call(world.owner, "PUT", SHIELD, { body: { on: true } });
  assert.deepEqual(await names(TABLE), ["Saltmere"], "the list the TV draws");
  assert.deepEqual(await names("campaigns/[campaignId]/overworld"), ["Saltmere"]);
  assert.deepEqual(await names("campaigns/[campaignId]/export", "?format=json"), ["Saltmere"], "nor a copy of the campaign");
  assert.equal(event(locations.getLocation(far.id)), null, "nor does the stream bring it");
  assert.ok(event(locations.getLocationByName(id, "Saltmere")));
  locations.upsertCurrentLocation({ campaignId: id, name: "Greywatch" });
  assert.deepEqual(await names(TABLE), ["Saltmere", "Greywatch"], "once they get there it shows");
  world.close();
});

await test("behind it a map can be redrawn where the party has been, and nowhere else", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  const player = world.addUser("pat");
  world.addHero({ name: "Lead" });
  world.addHero({ user: player, name: "Pat" });
  const id = world.campaignId;
  const here = locations.upsertCurrentLocation({ campaignId: id, name: "Saltmere", layoutDescription: "A harbour." });
  const far = locations.insertKnownLocation({ campaignId: id, name: "Greywatch", layoutDescription: "A keep." });
  const MAP = "campaigns/[campaignId]/locations/[locationId]/map";
  const redraw = (user, place, body) => call(user, "POST", MAP, { params: { locationId: place.id }, body });
  await call(world.owner, "PUT", SHIELD, { body: { on: true } });
  // This world has no image model, which is said only to who may redraw.
  assert.equal((await redraw(world.owner, here)).status, 409);
  const kept = await redraw(world.owner, far);
  assert.equal(kept.status, 404);
  assert.ok(!kept.text.includes("Greywatch"));
  assert.equal((await redraw(player, here)).status, 403);
  const upload = await redraw(world.owner, here, { imageUrl: "/uploads/00000000-0000-4000-8000-000000000000.png" });
  // The maps it has shown are listed and put back by the same rule.
  const pictures = path.join(process.cwd(), "public", "generated");
  fs.mkdirSync(pictures, { recursive: true });
  const painted = (name) => {
    fs.writeFileSync(path.join(pictures, `${name}.png`), "x");
    return { id: name, url: `/generated/${name}.png`, prompt: name, mode: "fast", aspect: "landscape", width: 3, height: 2 };
  };
  const hang = (place, image) => {
    locations.setLocationMap(place.id, image);
    events.publishPersisted(id, "location_map_ready", { locationId: place.id, image });
  };
  const [one, two, gone] = [painted("1-map-one"), painted("2-map-two"), painted("3-map-gone")];
  hang(here, one);
  locations.setMapBoard(id, one.url, null);
  hang(here, gone);
  hang(here, two);
  fs.rmSync(path.join(pictures, "3-map-gone.png"));
  hang(far, painted("4-map-far"));
  const list = (user, place) => call(user, "GET", MAP, { params: { locationId: place.id } });
  assert.deepEqual((await list(world.owner, here)).json().versions.map((entry) => entry.url), [two.url, one.url], "newest first, none whose picture is gone, none of another place");
  assert.equal((await list(world.owner, far)).status, 404);
  assert.equal((await list(player, here)).status, 403);
  assert.equal((await redraw(player, here, { version: one.url })).status, 403);
  assert.equal((await redraw(world.owner, here, { version: "/generated/4-map-far.png" })).status, 404, "another place's map is not one of its own");
  assert.equal((await redraw(world.owner, here, { version: one.url })).status, 200);
  const back = locations.getLocation(here.id).mapImage;
  assert.equal(back.url, one.url);
  assert.equal(back.board, null, "what was read off it came back with it");
  assert.equal(back.prompt, one.prompt, "later changes start from what it shows");
  assert.deepEqual(locations.listKeptMaps(here.id), [], "the drawing it replaced is not a room for the story to go back to");
  assert.deepEqual((await list(world.owner, here)).json().versions.map((entry) => entry.url), [two.url, one.url], "switching moves none");
  locations.setLocationMap(here.id, two, { keepOld: true });
  assert.equal((await redraw(world.owner, here, { version: one.url })).status, 200);
  assert.deepEqual(locations.listKeptMaps(here.id).map((image) => image.url), [two.url], "between two rooms the other stays put by");
  assert.equal(upload.status, 200, "their own picture for a place they know is steering");
  assert.equal((await redraw(world.owner, far, { imageUrl: "/uploads/00000000-0000-4000-8000-000000000000.png" })).status, 404);
  assert.equal((await call(world.owner, "DELETE", MAP, { params: { locationId: far.id } })).status, 404);
  await call(world.owner, "PUT", SHIELD, { body: { on: false } });
  assert.equal((await redraw(world.owner, far)).status, 409, "lifted, every place again");
  world.close();
});

await test("the TV is sent only what the room may read, however the shield of whoever opened it stands", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  const id = world.campaignId;
  const lead = world.addHero({ name: "Lead" });
  const pat = world.addUser("pat");
  world.addHero({ user: pat, name: "Pat" });
  patchSheet(lead.id, { notes: "ZQSHEETNOTE" });
  notes.insertNote({ campaignId: id, characterId: null, authorUserId: world.owner.id, title: "ZQPRIVATE", body: "mine", visibility: "private", status: "active", seq: 1 });
  locations.upsertCurrentLocation({ campaignId: id, name: "Saltmere", layoutDescription: "A harbour." });
  const far = locations.insertKnownLocation({ campaignId: id, name: "Greywatch", layoutDescription: "A keep." });
  const own = (await call(world.owner, "GET", TABLE)).text;
  const SECRETS = ["ZQSHEETNOTE", "ZQPRIVATE", "Greywatch"];
  assert.deepEqual(SECRETS.filter((mark) => own.includes(mark)), SECRETS, "their own screen has them all");

  const heard = [];
  const leave = events.subscribe(id, (chunk) => heard.push(chunk), world.owner.id, { tableScreen: true });
  const replayed = async (from) => {
    const seen = [];
    await events.replayEventsSince(id, from, { each: (event) => seen.push(JSON.stringify(event)), stopped: () => false, viewerUserId: world.owner.id, tableScreen: true });
    return seen.join("\n");
  };
  for (const on of [null, true, false]) {
    const label = on === null ? "never raised" : on ? "raised" : "lifted again";
    if (on !== null) await call(world.owner, "PUT", SHIELD, { body: { on } });
    const tv = await call(world.owner, "GET", TABLE, { query: "?table=1" });
    assert.deepEqual(SECRETS.filter((mark) => tv.text.includes(mark)), [], `the snapshot, shield ${label}`);
    const body = tv.json();
    assert.deepEqual(body.locations.map((place) => place.name), ["Saltmere"]);
    assert.ok(!body.caps.runsTable && !body.caps.adjudicates && !body.caps.fullMap);
    const from = campaigns.latestSeq(id);
    events.publishPersisted(id, "location_updated", { location: locations.getLocation(far.id) });
    assert.ok(!heard.join("").includes("Greywatch"), `live, shield ${label}`);
    assert.ok(!(await replayed(from)).includes("Greywatch"), `replayed, shield ${label}`);
  }
  assert.ok(!heard.join("").includes("spoiler_shield_changed"), "the switch is nothing to the TV");
  events.publishPersisted(id, "location_updated", { location: locations.getLocationByName(id, "Saltmere") });
  assert.ok(heard.join("").includes("Saltmere"), "a place they have been to still comes");
  leave();
  // A guest's TV is the same screen: a module's unmarked places are not on it.
  const guest = (await call(pat, "GET", TABLE, { query: "?table=1" })).json();
  assert.deepEqual(guest.locations.map((place) => place.name), ["Saltmere"]);
  world.close();
});

await test("the table can still be run from behind it", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const call = caller(world);
  world.addHero({ name: "Lead" });
  await call(world.owner, "PUT", SHIELD, { body: { on: true } });
  const works = [
    ["PATCH", "campaigns/[campaignId]/settings", { body: { ttsEnabled: false } }],
    ["GET", "campaigns/[campaignId]/story-settings", {}],
    ["GET", "campaigns/[campaignId]/rules", {}],
    ["POST", "campaigns/[campaignId]/floor", { body: { mode: "open" } }],
    ["POST", "campaigns/[campaignId]/director", { body: { absoluteCommand: "A storm rolls in." } }],
    ["DELETE", "campaigns/[campaignId]/director", {}],
  ];
  for (const [method, name, options] of works) {
    const answer = await call(world.owner, method, name, options);
    assert.ok(answer.status < 300, `${method} ${name} answered ${answer.status}: ${answer.text.slice(0, 160)}`);
  }
  assert.equal((await call(world.owner, "GET", "campaigns/[campaignId]/arc")).status, 403);
  world.close();
});

await test("a GM with no hero sees the board as the party does", async () => {
  const ROOMS = ["############", "#....##....#", "#....##....#", "#....##....#", "############"];
  const { world, hero, foe, map } = await fight([], { hero: { x: 2, y: 2 }, foe: { x: 9, y: 2 } }, ROOMS);
  const call = caller(world);
  const gm = world.addUser("gm");
  campaigns.setCampaignStatus(world.campaignId, "lobby");
  campaigns.joinByInviteCode(gm.id, world.campaign().inviteCode);
  campaigns.setCampaignStatus(world.campaignId, "active");
  campaigns.setDmMode(world.campaignId, "steered", gm.id);
  const board = async () => (await call(gm, "GET", "campaigns/[campaignId]/battle-map")).json().view;
  const enemies = (view) => view.tokens.filter((token) => token.kind === "enemy").map((token) => token.refId);
  assert.deepEqual(enemies(await board()), [foe.id], "unshielded, the foe behind the wall is drawn");
  await call(gm, "PUT", SHIELD, { body: { on: true } });
  const view = await board();
  assert.deepEqual(enemies(view), []);
  assert.equal(view.fullVision, false);
  assert.ok(view.visible.length > 0, "and not a black board either");
  assert.ok(view.tokens.some((token) => token.refId === hero.id));
  maps.moveToken(maps.getTokenByRef(map.id, foe.id).id, 4, 2, 0);
  assert.deepEqual(enemies(await board()), [foe.id], "a foe the heroes see is there");
  world.close();
});

finish();
