// The light and weather over a place's map on the TV: rain falls under the
// open sky alone, a map's lights and water are read off it once, and the card
// for a found thing names what the story gave.
// Run: npx vitest run scripts/test-tv-mood.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-tv-mood");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = path.join(process.cwd(), "script.json");
const { SCENERY_PROMPT, parseScenery } = await import("../src/lib/scene/scenery-logic.ts");
const { skyAbove } = await import("../src/lib/scene/sky-above.ts");
const { moodOf, moves } = await import("../src/app/campaigns/[campaignId]/tv-mood-logic.ts");
const { findsAfter } = await import("../src/app/campaigns/[campaignId]/tv-found-logic.ts");
const { PLACE_KIND_OF_SCENE } = await import("../src/lib/dm/notice-logic.ts");

const scene = (dayPart, sky, extra = {}) => ({ hour: 12, dayPart, isDark: false, climate: "temperate", season: "autumn", summary: "", at: 0, weather: { sky, temperature: "mild", wind: "calm", precipitation: 2 }, ...extra });
const mood = (dayPart, sky, kind, inside) => moodOf(scene(dayPart, sky), kind, skyAbove(kind, inside));

await test("it rains only where the place is known to lie under the open sky", () => {
  for (const [kind, over] of Object.entries(PLACE_KIND_OF_SCENE)) {
    for (const inside of [true, null, undefined]) {
      const falls = mood("day", "rain", kind, inside).falling;
      if (over !== "outdoors" || inside === true) assert.equal(falls, null, `${kind}, inside ${inside}`);
    }
  }
  assert.equal(mood("day", "rain", "forest", undefined).falling, "rain");
  assert.equal(mood("day", "rain", "town", null).falling, null, "a town's shop is filed under the town: unsettled, no rain");
  assert.equal(mood("day", "rain", "town", false).falling, "rain");
  assert.equal(mood("day", "storm", "tavern", false).falling, null, "a taproom is never wet, whatever was read off its map");
  assert.equal(mood("day", "rain", null, undefined).falling, null);
  assert.equal(mood("day", "snow", null, false).falling, "snow");
});

await test("under the ground there is no hour, only the dark and its lights", () => {
  for (const part of ["day", "night"]) {
    const deep = mood(part, "storm", "cave", null);
    assert.deepEqual([deep.washes, deep.lit, deep.gale], [["ground"], true, false], part);
  }
  assert.equal(mood("day", "clear", "tavern", true).lit, false);
  assert.equal(mood("night", "clear", "tavern", true).lit, true);
  for (const part of ["dusk", "evening", "night"]) {
    assert.deepEqual(mood(part, "rain", "tavern", true).washes, ["lamplit"], `a room at ${part} is lit, not left in the night`);
    assert.deepEqual(mood(part, "rain", "town", null).washes, ["lamplit"], "nor a place that may be a room");
  }
  assert.deepEqual(mood("night", "clear", "forest", false).washes, ["night"]);
});

await test("a map with nothing on it that moves is not drawn over and over", () => {
  const empty = { inside: true, lights: [], chimneys: [], water: [], glows: [] };
  assert.equal(moves(mood("day", "rain", "tavern", true), empty), false);
  assert.equal(moves(mood("night", "rain", "tavern", true), null), false);
  assert.equal(moves(mood("night", "rain", "tavern", true), { ...empty, lights: [{ x: 0.5, y: 0.5, kind: "candle" }] }), true);
});

await test("an answer becomes places on the picture, and what is malformed is left out of it", () => {
  const read = parseScenery(JSON.stringify({
    inside: false,
    lights: [[500, 100, "fire"], [250, 300, "sun"], [2000, 10, "lamp"], ["100", "50", "candle"], "here"],
    chimneys: [[10, 20]],
    water: [[600, 0, 1200, 400], [5, 5, 5, 9]],
    glows: [[1, 2, "blue"], [1, 2, "mauve"]],
  }), 1000, 400);
  assert.deepEqual(read, {
    inside: false,
    lights: [{ x: 0.5, y: 0.25, kind: "fire" }, { x: 0.1, y: 0.125, kind: "candle" }],
    chimneys: [{ x: 0.01, y: 0.05 }],
    water: [{ left: 0.6, top: 0, right: 1, bottom: 1 }],
    glows: [{ x: 0.001, y: 0.005, colour: "blue" }],
  });
  assert.equal(parseScenery('{"none":true}', 10, 10), null);
  assert.equal(parseScenery("a fine map", 10, 10), null);
  assert.equal(parseScenery('{"inside":"maybe"}', 10, 10).inside, null);
});

await test("what a hero took in one go is one card, and a purchase or an undone gift is none", () => {
  const row = (seq, characterId, kind, name, extra = {}) => ({ id: `r${seq}`, seq, characterId, kind, delta: { name, qty: 1 }, ...extra });
  const rows = [row(1, "a", "grant_item", "Rope"), row(4, "a", "grant_item", "Ring"), row(2, "b", "grant_item", "Letter"), row(5, "a", "purchase", "Bread"), row(6, "a", "grant_item", "Key"), row(7, "b", "grant_item", "Cup", { revertedAt: "now" })];
  assert.deepEqual(findsAfter(rows, 1).map((find) => [find.characterId, find.items.map((item) => item.name), find.seq]), [["b", ["Letter"], 2], ["a", ["Ring", "Key"], 6]]);
});

const { encodePng } = await import("../src/lib/image-variants.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { getCurrentLocation, setLocationMap, upsertCurrentLocation } = await import("../src/lib/db/locations.ts");
const { readPlaceScenery } = await import("../src/lib/dm/place-scenery.ts");
const { subscribe } = await import("../src/lib/events.ts");

await test("a map is read once, behind the turn, and the screens hear of it", async () => {
  const world = await openWorld({ gameSettings: { ttsEnabled: false } });
  const id = world.campaignId;
  saveGlobalConfig({ harness: { id: "claude", model: "fake-model" }, text: { provider: "harness" } });
  updateStorySettings(id, { textProvider: "harness" });
  upsertCurrentLocation({ campaignId: id, name: "The Crow Quay" });
  const place = getCurrentLocation(id);
  const file = path.join(process.cwd(), "public", "generated", "quay.png");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await encodePng({ data: new Uint8ClampedArray(192 * 128 * 4).fill(200), width: 192, height: 128 }));
  setLocationMap(place.id, { url: "/generated/quay.png", prompt: "a quay" });
  globalThis.__odmFakeHarnessLog = [];
  const asked = () => globalThis.__odmFakeHarnessLog.filter((entry) => entry.kind === "pictures").length;
  fs.writeFileSync(process.env.HARNESS_FAKE_SCRIPT, JSON.stringify([[{ text: '{"inside":false,"lights":[[576,384,"lamp"]]}' }]]));
  const heard = [];
  const stop = subscribe(id, (chunk) => heard.push(chunk));
  await readPlaceScenery(world.campaign(), place.id);
  await readPlaceScenery(world.campaign(), place.id);
  stop();
  assert.equal(asked(), 1);
  const { scenery } = getCurrentLocation(id).mapImage;
  assert.deepEqual([scenery.inside, scenery.lights], [false, [{ x: 0.5, y: 0.5, kind: "lamp" }]]);
  assert.ok(heard.some((chunk) => /location_map_ready/.test(chunk) && /"scenery"/.test(chunk)));
  assert.match(SCENERY_PROMPT, /open sky/);
  world.close();
});

await finish();
