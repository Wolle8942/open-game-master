// Finding the reader's place again once a passage is drawn anew
// (src/lib/reading-place-logic.ts, issue 1612).
import assert from "node:assert/strict";
import { register } from "node:module";
register("./lib/register-alias.mjs", import.meta.url);

const { isLetter, roomLeft, samePlace } = await import("../src/lib/reading-place-logic.ts");
const letters = (text) => [...text].filter(isLetter).join("");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const passage = 'The rain falls on the quay. "Go now," says Marla, and she lifts the lantern. The ferryman coils his rope and says nothing at all.';
const at = letters(passage).indexOf("Theferryman");

test("the same words without their marks are the same place", () => {
  const cards = "The rain falls on the quay.\nGo now, says Marla, and she lifts the lantern.\nThe ferryman coils his rope and says nothing at all.";
  assert.equal(samePlace(letters(passage), at, letters(cards)), at);
});

test("words added or cut before it move the place with them", () => {
  const cut = letters(passage.replace("The rain falls on the quay. ", ""));
  assert.equal(samePlace(letters(passage), at, cut), cut.indexOf("Theferryman"));
});

test("a passage reworded close by is found by the shorter stretch", () => {
  const reworded = letters(passage.replace("his rope and says nothing", "a line and waits"));
  assert.equal(samePlace(letters(passage), at, reworded), at);
});

test("of the same words told twice, the nearer is meant", () => {
  const twice = letters("The bell rings over the water twice. A gull cries. The bell rings over the water twice.");
  const second = twice.lastIndexOf("Thebellrings");
  assert.equal(samePlace(twice, second, `Later${twice}`), second + 5);
});

test("a passage that no longer says it has no such place, nor does its very end", () => {
  assert.equal(samePlace(letters(passage), at, letters("Der Regen fällt auf den Kai. Der Fährmann schweigt.")), null);
  assert.equal(samePlace(letters(passage), letters(passage).length - 3, letters(passage)), null);
});

test("new lines take up the room under the log, and it never grows", () => {
  const room = { px: 44, under: 700 };
  assert.equal(roomLeft(room, 700, true), 44);
  assert.equal(roomLeft(room, 720, true), 24);
  assert.equal(roomLeft(room, 900, true), 0);
  assert.equal(roomLeft(room, 300, true), 44, "a log that got shorter asks for no more");
});

test("a pane that is not shown keeps no room", () => {
  assert.equal(roomLeft({ px: 44, under: 700 }, 0, false), 0);
});

console.log(`test-reading-place: ${passed} passed`);
