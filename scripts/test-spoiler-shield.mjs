// The spoiler shield (src/lib/dm/viewer.ts shieldCaps): whoever steers a
// table the AI narrates can play at it without reading ahead. What each
// route then keeps back is swept in test-seat-visibility.mjs; this suite
// holds what the shield is, whose it is, and what still works behind it.
// Run: npx vitest run scripts/test-spoiler-shield.mjs
import assert from "node:assert/strict";
import { fight, maps } from "./lib/moving-parts-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-spoiler-shield");
const campaigns = await import("../src/lib/db/campaigns.ts");
const locations = await import("../src/lib/db/locations.ts");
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
  for (const right of ["secretStory", "enemyNumbers", "fullMap", "steersStory", "storytellerSecrets", "adjudicates"]) {
    assert.equal(behind[right], false, right);
  }
  assert.ok(behind.runsTable && isShielded(behind));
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
  assert.equal(caps.steersStory, false);
  assert.equal(caps.runsTable, true);
  const changed = { userId: world.owner.id };
  assert.deepEqual(payloadForViewer("spoiler_shield_changed", changed, viewerFor(world.campaignId, world.owner.id)), {}, "their own screens are told");
  assert.equal(payloadForViewer("spoiler_shield_changed", changed, viewerFor(world.campaignId, player.id)), null, "nobody else's");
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
  assert.equal(event(locations.getLocation(far.id)), null, "nor does the stream bring it");
  assert.ok(event(locations.getLocationByName(id, "Saltmere")));
  locations.upsertCurrentLocation({ campaignId: id, name: "Greywatch" });
  assert.deepEqual(await names(TABLE), ["Saltmere", "Greywatch"], "once they get there it shows");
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
