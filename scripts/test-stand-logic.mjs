// Where the story has everyone as a fight opens (src/lib/battlemap/
// stand-logic.ts): on 2026-12-30 two heroes behind the bar and the men at the
// front door all opened a fight in a knot by the stairs.
import assert from "node:assert/strict";
import { register } from "node:module";
import { suite } from "./lib/enforce-harness.mjs";

register("./lib/register-alias.mjs", import.meta.url);
const { test, finish } = suite("test-stand-logic");
const { doorsOf, landmarksLine, landmarksOf, standAsTold, withWayBehind } = await import("../src/lib/battlemap/stand-logic.ts");
const { largestGround } = await import("../src/lib/battlemap/place-board-logic.ts");
const { spawnsOnGround } = await import("../src/lib/battlemap/generate.ts");

// A taproom: the bar at the top left with a strip behind it, stairs at the
// top right, a store room behind an inner door, the entrance at the bottom.
const ROWS = [
  "################",
  "#.......#......#",
  "#|||||||#......#",
  "#.......#...,,.#",
  "#.......####+###",
  "#..,,..........#",
  "#..,,....,,....#",
  "#........,,....#",
  "#..............#",
  "#######+########",
];
const ground = { terrain: ROWS.join(""), width: 16, height: 10, theme: "interior" };
const at = (x, y) => ({ x, y });
const people = [
  { id: "m", name: "Mira Vale", side: "party", at: at(12, 5) },
  { id: "b", name: "Bram", side: "party", at: at(13, 5) },
  { id: "o", name: "Old Tess", side: "party", at: at(14, 5) },
  { id: "g1", name: "Goblin 1", side: "enemies", at: at(12, 6) },
  { id: "g2", name: "Goblin 2", side: "enemies", at: at(13, 6) },
];

await test("The strip behind the bar gets a way out, and a yard's fence stays shut.", () => {
  assert.equal(largestGround(ground.terrain, 16, 10).has(17), false, "the strip starts walled in");
  const opened = withWayBehind(ground);
  assert.equal(largestGround(opened.terrain, 16, 10).has(17), true);
  assert.equal([...opened.terrain].filter((ch, index) => ch !== ground.terrain[index]).length, 1, "one square of the bar and no more");
  const field = { terrain: `${"......".repeat(4)}||||||${"......".repeat(3)}`, width: 6, height: 8 };
  assert.equal(withWayBehind(field).terrain, field.terrain);
});

await test("The door that leads outside comes before the inner ones.", () => {
  const [first, ...rest] = doorsOf(ground);
  assert.deepEqual(first, { label: "door", tiles: [at(7, 9)], outer: true });
  assert.ok(rest.every((door) => !door.outer), "the other joins two rooms");
});

await test("Heroes behind the counter, enemies at the entrance, the rest beside their own.", () => {
  const board = withWayBehind(ground);
  const marks = landmarksOf(board, [], true);
  const stood = standAsTold(["Mira and Bram behind the counter", "enemies at entrance"], board, marks, people, 6);
  assert.equal(stood.spots.get("m").y, 1);
  assert.equal(stood.spots.get("b").y, 1);
  for (const id of ["g1", "g2"]) {
    const spot = stood.spots.get(id);
    assert.ok(Math.hypot(spot.x - 7, spot.y - 9) < 2, `${id} is at the door: ${JSON.stringify(spot)}`);
  }
  assert.equal(stood.spots.size, 5);
  assert.equal(new Set([...stood.spots.values()].map((spot) => `${spot.x},${spot.y}`)).size, 5, "nobody shares a square");
  assert.deepEqual(stood.unknown, []);
});

await test("German words, a creature's kind, and a name over its side.", () => {
  const board = withWayBehind(ground);
  const marks = landmarksOf(board, [{ label: "stairs", tiles: [at(12, 3), at(13, 3)] }], true);
  const stood = standAsTold(["Goblins am Eingang", "party hinter dem Tresen", "Bram an der Treppe"], board, marks, people, 6);
  assert.ok(Math.hypot(stood.spots.get("g2").x - 7, stood.spots.get("g2").y - 9) < 2);
  assert.equal(stood.spots.get("m").y, 1);
  assert.ok(Math.abs(stood.spots.get("b").y - 3) <= 1 && stood.spots.get("b").x >= 11);
});

await test("Only the enemies placed: the party stands the asked distance off.", () => {
  const stood = standAsTold(["enemies at the door"], ground, landmarksOf(ground, [], true), people, 4);
  const foes = ["g1", "g2"].map((id) => stood.spots.get(id));
  const mira = stood.spots.get("m");
  const near = Math.min(...foes.map((foe) => Math.hypot(foe.x - mira.x, foe.y - mira.y)));
  assert.ok(Math.abs(near - 4) < 1, `stands ${near} off`);
});

await test("What the board lacks and what is no place move nobody.", () => {
  const stood = standAsTold(["Mira behind the throne", "nonsense", ""], ground, landmarksOf(ground, [], true), people, 6);
  assert.equal(stood.spots.size, 0);
  assert.deepEqual(stood.unknown, ["Mira behind the throne"]);
});

await test("The board's line names the counter and a square behind it.", () => {
  assert.match(landmarksLine(landmarksOf(ground, [], true), ground), /door \(7,9\).*counter \(1,2\), behind it \(\d,1\)/);
});

await test("With nothing told, a party comes in by the outer door.", () => {
  for (let seed = 1; seed < 9; seed += 1) {
    const { pcSpawns } = spawnsOnGround(ground, { seed, pcCount: 2, enemyCount: 2, ambush: false });
    assert.ok(pcSpawns.every((spot) => Math.hypot(spot.x - 7, spot.y - 9) < 3), JSON.stringify(pcSpawns));
  }
});

finish();
