// The level-up on the TV: who is announced and who has climbed, read off the
// sheets, what a level's cards say first, the hero's figure from the host's
// folder, and the sound the TV hands on.
// Run: npx vitest run scripts/test-tv-level-up.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-tv-level-up");
const { climbs, firstSentence, gainsOf, lookOf, owedLevel } = await import("../src/app/campaigns/[campaignId]/tv-level-up-logic.ts");

const hero = (extra = {}) => ({ id: "a", level: 1, xp: 0, isCompanion: false, class: "warlock", subclass: "", classes: [], features: [], feats: [], spellcasting: null, ...extra });

await test("a level is announced once, when the experience for it comes in", () => {
  const before = hero({ xp: 290 });
  const now = hero({ xp: 310 });
  assert.equal(owedLevel(now), 2);
  assert.deepEqual(climbs([before], [now]).earned, ["a"]);
  assert.deepEqual(climbs([now], [hero({ xp: 320 })]).earned, [], "more experience on the way is no news");
  assert.deepEqual(climbs([], [now]).earned, [], "nor is a level owed as the TV came up");
  assert.deepEqual(climbs([before], [{ ...now, isCompanion: true }]).earned, [], "a companion's level is nobody's to choose");
});

await test("a hero climbs when the level is taken, not when it is earned or lost", () => {
  const owed = hero({ xp: 310 });
  const taken = hero({ xp: 310, level: 2 });
  assert.deepEqual(climbs([owed], [taken]), { earned: [], taken: [{ id: "a", before: owed }] });
  assert.deepEqual(climbs([taken], [owed]), { earned: [], taken: [] });
  assert.equal(owedLevel(taken), null);
});

await test("the player's own choices come first, and a pick stands for the feature that allowed it", () => {
  const casting = (known, max) => ({ ability: "cha", slots: {}, prepared: [], cantrips: ["Eldritch Blast"], known, pact: { level: 1, max, used: 0 } });
  const before = hero({ features: [{ name: "Pact Magic", source: "class", level: 1 }], spellcasting: casting(["Hex"], 1) });
  const now = hero({
    level: 2,
    features: [
      ...before.features,
      { name: "Eldritch Invocations", source: "class", level: 2 },
      { name: "Invocation: Devil's Sight", source: "choice", level: 2 },
      { name: "A favour owed", source: "story" },
    ],
    spellcasting: casting(["Hex", "Armor of Agathys"], 2),
  });
  assert.deepEqual(gainsOf(before, now), [
    { kind: "feature", name: "Invocation: Devil's Sight", classId: "warlock" },
    { kind: "spell", name: "Armor of Agathys", classId: "warlock" },
    { kind: "slots", from: 1, to: 2 },
  ]);
  assert.deepEqual(gainsOf(now, now), []);
  assert.deepEqual(gainsOf(hero(), hero({ subclass: "The Fiend" }))[0], { kind: "subclass", name: "The Fiend", classId: "warlock" });
});

await test("a card carries a rule's first sentence", () => {
  assert.equal(firstSentence("You gain a **+2** bonus to attack rolls. It applies to ranged weapons."), "You gain a +2 bonus to attack rolls.");
  assert.equal(firstSentence("No full stop here"), "No full stop here");
});

await test("every look has its sound on the disk", () => {
  const magics = new Set(["warlock", "ranger", "wizard", "a-workshop-class"].map((id) => lookOf(id).magic));
  assert.equal(magics.size, 3);
  for (const name of [...magics, "party"]) assert.ok(fs.existsSync(path.join("public/assets/sounds", `level-up-${name}.opus`)), name);
});

finish();
