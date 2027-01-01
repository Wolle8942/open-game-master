// A map drawn small on blank paper is shown without most of that paper, and
// every other map whole.
// Run: npx vitest run scripts/test-map-frame.mjs
import assert from "node:assert/strict";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-map-frame");
const { FRAME_ACROSS, FRAME_DOWN, mapFrame } = await import("../src/lib/scene/map-frame-logic.ts");

const PAPER = [225, 205, 170];
// Blotched the way painted parchment is, with rooms given in fractions.
function sheet(rooms, paper = PAPER) {
  const data = new Uint8ClampedArray(FRAME_ACROSS * FRAME_DOWN * 4);
  for (let y = 0; y < FRAME_DOWN; y += 1) {
    for (let x = 0; x < FRAME_ACROSS; x += 1) {
      const [across, down] = [x / FRAME_ACROSS, y / FRAME_DOWN];
      const drawn = rooms.some(([left, top, right, bottom]) => across >= left && across < right && down >= top && down < bottom);
      const blotch = ((x * 7 + y * 13) % 25) - 12;
      data.set([...(drawn ? [80, 60, 45] : paper.map((part) => part + blotch)), 255], (y * FRAME_ACROSS + x) * 4);
    }
  }
  return data;
}
const holds = (frame, [left, top, right, bottom]) => frame.x < left && frame.y < top && frame.x + frame.width > right && frame.y + frame.height > bottom;

await test("a small room is closed in on, with paper left around it", () => {
  const room = [0.3, 0.25, 0.7, 0.75];
  const frame = mapFrame(sheet([room]));
  assert.ok(frame && holds(frame, room));
  assert.ok(frame.width < 0.65);
  assert.equal(frame.width, frame.height, "the picture keeps its proportions");
});

await test("every room on the sheet is in the frame", () => {
  const rooms = [[0.3, 0.3, 0.55, 0.6], [0.55, 0.35, 0.8, 0.55]];
  const frame = mapFrame(sheet(rooms));
  assert.ok(frame);
  for (const room of rooms) assert.ok(holds(frame, room));
});

await test("a room near the edge keeps the frame on the sheet", () => {
  const frame = mapFrame(sheet([[0.06, 0.08, 0.4, 0.4]]));
  assert.ok(frame && frame.x >= 0 && frame.y >= 0);
});

await test("a tiny room is not blown up without end, and a stain moves nothing", () => {
  const frame = mapFrame(sheet([[0.45, 0.45, 0.55, 0.55]]));
  assert.ok(frame && frame.width >= 0.45);
  assert.deepEqual(mapFrame(sheet([[0.45, 0.45, 0.55, 0.55], [0.8, 0.8, 0.805, 0.81]])), frame);
});

await test("a map that fills its picture, a dark sheet and an empty one are shown whole", () => {
  assert.equal(mapFrame(sheet([[0.04, 0.05, 0.96, 0.95]])), null);
  assert.equal(mapFrame(sheet([[0, 0, 1, 1]])), null);
  assert.equal(mapFrame(sheet([[0, 0.4, 1, 0.6], [0.4, 0, 0.6, 1]])), null, "a street running off the picture");
  assert.equal(mapFrame(sheet([[0.3, 0.3, 0.6, 0.6]], [40, 38, 36])), null);
  assert.equal(mapFrame(sheet([])), null);
});

finish();
