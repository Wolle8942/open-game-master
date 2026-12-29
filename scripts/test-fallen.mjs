// Dead, or alive and lying there: the one answer behind every row of faces
// and the health word a creature at 0 hit points is given.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/register-alias.mjs", import.meta.url);

const { fallenLookup, foeFallen, heroFallen } = await import("../src/lib/battlemap/fallen.ts");
const { healthState, healthStateLabel } = await import("../src/lib/bestiary/health.ts");
const { translate } = await import("../src/lib/i18n/translate.ts");
await import("../src/lib/i18n/de-catalog.ts");

const foe = (over = {}) => ({ id: "f", status: "alive", conditions: [], ...over });
assert.equal(foeFallen(foe()), null);
assert.equal(foeFallen(foe({ status: "dead" })), "dead");
assert.equal(foeFallen(foe({ status: "fled", conditions: ["unconscious"] })), null, "one that fled lies nowhere");
assert.equal(foeFallen(foe({ knockedOut: true, conditions: ["unconscious", "prone"] })), "unconscious");
assert.equal(foeFallen(foe({ conditions: ["Unconscious"] })), "unconscious", "a spell's sleep");

const hero = (over = {}) => ({ id: "h", conditions: [], currentHp: 9, deathSaves: null, ...over });
assert.equal(heroFallen(hero()), null);
assert.equal(heroFallen(hero({ currentHp: 0, deathSaves: { dead: false } })), "unconscious", "dying is not dead");
assert.equal(heroFallen(hero({ currentHp: 0, conditions: ["witnessed"], deathSaves: { dead: false } })), null, "on their feet at 0");
assert.equal(heroFallen(hero({ currentHp: 0, deathSaves: { dead: true } })), "dead");

const fallenOf = fallenLookup([foe({ knockedOut: true })], [hero()]);
assert.equal(fallenOf({ id: "f", kind: "enemy" }), "unconscious");
assert.equal(fallenOf({ id: "h", kind: "pc" }), null);
assert.equal(fallenOf({ id: "gone", kind: "npc" }), null);

assert.equal(healthState(0, 20), "dead");
assert.equal(healthState(0, 20, true), "unconscious", "alive at 0 is no corpse");
assert.equal(healthState(20, 20, true), "healthy");
const de = (key, vars) => translate("de", key, vars);
assert.equal(healthStateLabel(de, "unconscious"), "bewusstlos");
assert.equal(de("knocked out"), "bewusstlos", "German does not call it eliminated");

console.log("fallen: all checks passed");
