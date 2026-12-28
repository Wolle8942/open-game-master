// The TV that brings its own sounds (src/lib/dm/board-voices.ts): one TV at
// a time, only while it keeps saying so, by spell name or by kind.
import { expect, test } from "vitest";
import { announceVoices, isVoicingScreen, momentKey, tvVoices, VOICES_HOLD_MS } from "../src/lib/dm/board-voices.ts";

const bolt = { kind: "attack", spell: "Fire Bolt" };

test("a moment is its spell's name, or its kind without one", () => {
  expect(momentKey(bolt)).toBe("fire bolt");
  expect(momentKey({ kind: "heal" })).toBe("kind heal");
});

test("the TV's word covers what it names, and nothing else", () => {
  announceVoices("a", "tv", ["Fire Bolt", "kind:heal"], 0);
  expect(tvVoices("a", bolt, 1)).toBe(true);
  expect(tvVoices("a", { kind: "heal" }, 1)).toBe(true);
  expect(tvVoices("a", { kind: "attack" }, 1)).toBe(false);
  expect(tvVoices("b", bolt, 1)).toBe(false);
});

test("a TV that falls silent gives the table its cues back", () => {
  announceVoices("c", "tv", ["fire bolt"], 0);
  expect(tvVoices("c", bolt, VOICES_HOLD_MS + 1)).toBe(false);
  announceVoices("c", "tv", ["fire bolt"], 0);
  announceVoices("c", "tv", [], 1);
  expect(tvVoices("c", bolt, 2)).toBe(false);
});

test("a second TV waits until the first is gone", () => {
  announceVoices("d", "one", ["fire bolt"], 0);
  announceVoices("d", "two", ["shield"], 1);
  expect(isVoicingScreen("d", "two", 2)).toBe(false);
  announceVoices("d", "two", [], 3);
  expect(isVoicingScreen("d", "one", 4)).toBe(true);
  announceVoices("d", "two", ["shield"], VOICES_HOLD_MS + 1);
  expect(isVoicingScreen("d", "two", VOICES_HOLD_MS + 2)).toBe(true);
});
