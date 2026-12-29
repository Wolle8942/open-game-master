// The TV (/campaigns/<id>/table) opened from a guest's seat that plays no
// hero: the board was black through a whole fight while every phone drew it.
// It shows what the party's heroes see and have explored together, and
// nothing the players' own boards would keep from them.
// Run: npx vitest run scripts/test-tv-party-sight.mjs
import assert from "node:assert/strict";
import { fight, maps } from "./lib/moving-parts-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const campaigns = await import("../src/lib/db/campaigns.ts");
const { test, finish } = suite("test-tv-party-sight");
const { buildPlayerMapView } = await import("../src/lib/battlemap/view.ts");

const { createSheet } = await import("../src/lib/db/sheets.ts");
const { createSheetSchema } = await import("../src/lib/schemas/sheet.ts");
const bard = createSheetSchema.parse({
  name: "Mira", race: "human", class: "bard",
  abilities: { str: 14, dex: 17, con: 13, int: 12, wis: 12, cha: 11 },
  maxHp: 24, ac: 15, hitDice: { die: "d8", total: 3, spent: 0 },
  proficiencies: { saves: ["dex", "cha"], skills: [], languages: ["common"], tools: [], armor: [], weapons: [] },
  equipment: [], gold: 5,
});

// Two rooms with a solid wall between them.
const ROOMS = [
  "############",
  "#....##....#",
  "#....##....#",
  "#....##....#",
  "#....##....#",
  "############",
];
const at = (x, y) => y * ROOMS[0].length + x;

// A member of the table who made no hero.
function seatGuest(world) {
  const guest = world.addUser("telly");
  campaigns.setCampaignStatus(world.campaignId, "lobby");
  const joined = campaigns.joinByInviteCode(guest.id, world.campaign().inviteCode);
  campaigns.setCampaignStatus(world.campaignId, "active");
  assert.ok(!("error" in joined), JSON.stringify(joined));
  return guest;
}

async function tv(world, user, query = "?table=1") {
  world.signIn(user);
  const { GET } = await world.route("campaigns/[campaignId]/battle-map");
  const response = await GET(new Request(`http://test/api/campaigns/${world.campaignId}/battle-map${query}`), { params: Promise.resolve({ campaignId: world.campaignId }) });
  assert.equal(response.status, 200);
  return (await response.json()).view;
}
const enemies = (view) => view.tokens.filter((token) => token.kind === "enemy").map((token) => token.refId);

await test("a guest with no hero sees the heroes' room on the TV, and no foe behind the wall", async () => {
  const { world, hero, foe, map } = await fight([], { hero: { x: 2, y: 2 }, foe: { x: 9, y: 2 } }, ROOMS);
  const guest = seatGuest(world);
  const own = await tv(world, guest, "");
  assert.equal(own.visible.length, 0, "off the TV a seat with no hero still sees a dark field");
  assert.equal(own.terrain.trim(), "");

  const before = maps.getExplored(map.id, hero.id, map.width * map.height).size;
  const view = await tv(world, guest);
  assert.ok(view.visible.includes(at(3, 3)), "the heroes' room is drawn");
  assert.notEqual(view.terrain[at(3, 3)], " ");
  assert.ok(!view.explored.includes(at(9, 2)), "the other room is not");
  assert.equal(view.terrain[at(9, 2)], " ");
  assert.deepEqual(enemies(view), [], "nor is the foe in it");
  assert.ok(view.tokens.some((token) => token.refId === hero.id));
  assert.equal(view.myTokenId, null);
  assert.deepEqual(view.reachable, []);
  assert.equal(view.fullVision, false);
  assert.equal(maps.getExplored(map.id, hero.id, map.width * map.height).size, before, "looking at the TV explores nothing for the hero");

  maps.moveToken(maps.getTokenByRef(map.id, foe.id).id, 4, 2, 0);
  assert.deepEqual(enemies(await tv(world, guest)), [foe.id], "a foe a hero sees is on the TV");
  maps.setTokenHidden(maps.getTokenByRef(map.id, foe.id).id, true);
  assert.deepEqual(enemies(await tv(world, guest)), [], "one the GM hid is not");
  world.close();
});

await test("the TV joins the sight of every hero, and remembers what any of them explored", async () => {
  const { world, foe, hero, map } = await fight([], { hero: { x: 2, y: 2 }, foe: { x: 9, y: 2 } }, ROOMS);
  const guest = seatGuest(world);
  const token = maps.getTokenByRef(map.id, hero.id);
  // The hero looks at the far room as their own player's board draws it.
  maps.moveToken(token.id, 8, 3, 0);
  const seen = buildPlayerMapView(world.campaignId, hero.userId);
  assert.deepEqual(enemies(seen), [foe.id]);
  maps.moveToken(token.id, 2, 2, 0);
  const view = await tv(world, guest);
  assert.ok(view.explored.includes(at(9, 2)), "the far room is remembered");
  assert.ok(!view.visible.includes(at(9, 2)), "and not in sight");
  assert.deepEqual(enemies(view), []);
  world.close();
});

await test("a player's own TV keeps to their hero's sight, and the GM's shows the party's, not the board behind the fog", async () => {
  const { world, hero, foe, map } = await fight([], { hero: { x: 2, y: 2 }, foe: { x: 9, y: 2 } }, ROOMS);
  const own = buildPlayerMapView(world.campaignId, hero.userId, { table: true });
  assert.ok(own.myTokenId);
  assert.deepEqual(enemies(own), []);
  // A GM's seat with no hero: its own screen draws everything, its TV only
  // what the heroes see (it used to draw the rooms nobody had entered).
  const gm = world.addUser("gm");
  campaigns.setCampaignStatus(world.campaignId, "lobby");
  campaigns.joinByInviteCode(gm.id, world.campaign().inviteCode);
  campaigns.setCampaignStatus(world.campaignId, "active");
  campaigns.setDmMode(world.campaignId, "steered", gm.id);
  assert.deepEqual(enemies(await tv(world, gm, "")), [foe.id]);
  const room = await tv(world, gm);
  assert.deepEqual(enemies(room), []);
  assert.equal(room.fullVision, false);
  assert.ok(room.visible.includes(at(3, 3)) && !room.explored.includes(at(9, 2)));
  maps.moveToken(maps.getTokenByRef(map.id, foe.id).id, 4, 2, 0);
  assert.deepEqual(enemies(await tv(world, gm)), [foe.id], "a foe a hero sees is on it");
  world.close();
});

await test("a player whose hero is not at this fight watches it as the TV does", async () => {
  const { world, hero, foe, map } = await fight([], { hero: { x: 2, y: 2 }, foe: { x: 4, y: 2 } }, ROOMS);
  const away = world.addUser("elsewhere");
  campaigns.setCampaignStatus(world.campaignId, "lobby");
  campaigns.joinByInviteCode(away.id, world.campaign().inviteCode);
  campaigns.setCampaignStatus(world.campaignId, "active");
  const sheet = createSheet(world.campaignId, away.id, 3, bard);
  const own = await tv(world, away, "");
  assert.ok(own.visible.includes(at(3, 3)), "their phone was black");
  assert.deepEqual(enemies(own), [foe.id]);
  assert.equal(own.terrain[at(9, 2)], " ", "what no hero has seen stays unseen");
  assert.equal(own.myTokenId, null);
  assert.deepEqual(own.reachable, []);
  assert.equal(maps.getExplored(map.id, sheet.id, map.width * map.height).size, 0);

  // On the place's own painted map the whole picture is known, a foe in the next room is not.
  maps.moveToken(maps.getTokenByRef(map.id, foe.id).id, 9, 2, 0);
  maps.setBattleMapBackdrop(map.id, "/uploads/place-6322ecf3-71e1-48c3-b439-236d24a12677.png", null);
  for (const user of [away, { id: hero.userId }]) {
    const view = buildPlayerMapView(world.campaignId, user.id);
    assert.equal(view.explored.length, map.width * map.height);
    assert.ok(!view.visible.includes(at(9, 2)));
    assert.deepEqual(enemies(view), []);
  }
  world.close();
});

finish();
