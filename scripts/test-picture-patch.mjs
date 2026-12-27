// Only what an edit really changed is taken from it
// (src/lib/picture-patch-logic.ts): the rest of the picture stays to the
// pixel, and a picture painted anew is told from an edit.
import assert from "node:assert/strict";
import { patchPicture } from "../src/lib/picture-patch-logic.ts";

const WIDTH = 480;
const HEIGHT = 320;
function sheet(color) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) data.set([...color(x, y), 255], (y * WIDTH + x) * 4);
  }
  return { data, width: WIDTH, height: HEIGHT };
}
const at = (picture, x, y) => [...picture.data.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)];
const grain = (x, y) => ((x * 7919 + y * 104729) % 23) - 11;
const room = (x, y) => (x % 120 < 12 || y % 100 < 12 ? [70, 60, 50] : [190, 170, 140]);
const before = sheet((x, y) => room(x, y).map((value) => value + grain(x, y)));
const door = (x, y) => x >= 240 && x < 280 && y >= 100 && y < 140;

// The door is open, the grain is another and the sheet is a shade warmer.
const edit = sheet((x, y) => (door(x, y) ? [20, 90, 160] : room(x, y).map((value, c) => value + grain(y, x) + (c ? 0 : 8))));
const patch = patchPicture(before, edit, 0.35);
assert.equal(patch.kind, "patched");
assert.ok(patch.share < 0.03, String(patch.share));
assert.deepEqual(at(patch.picture, 20, 20), at(before, 20, 20));
assert.deepEqual(at(patch.picture, 460, 300), at(before, 460, 300));
const [red, , blue] = at(patch.picture, 260, 120);
assert.ok(red < 40 && blue > 130, "the door is in it");

assert.equal(patchPicture(before, sheet((x, y) => room(x, y).map((value) => value + grain(y, x))), 0.35).kind, "same", "another grain is no change");
assert.equal(patchPicture(before, sheet((x, y) => (Math.hypot(x - 240, y - 160) < 130 ? [40, 90, 60] : [220, 210, 190])), 0.35).kind, "redrawn");
const half = sheet((x, y) => (x < 200 ? [30, 90, 40] : room(x, y).map((value) => value + grain(x, y))));
assert.equal(patchPicture(before, half, 0.35).kind, "redrawn", "more than one change may take up");
assert.equal(patchPicture(before, half, 0.5).kind, "patched");
assert.throws(() => patchPicture(before, { ...before, width: 10 }, 0.35));
console.log("picture patch: ok");
