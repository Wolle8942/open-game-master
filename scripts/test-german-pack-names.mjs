// What a German reader meets at a level-up and in the pack: every spell and
// item the content pack offers has a German name, the forms a storyteller
// gives a known item read in German around it, and a name of the table's own
// stays as it is.
import assert from "node:assert/strict";
import fs from "node:fs";
import { suite } from "./lib/enforce-harness.mjs";
import { openWorld } from "./lib/enforce-world.mjs";

const { test, finish } = suite("test-german-pack-names");
await openWorld({});
await import("../src/lib/i18n/de-catalog.ts");
const { carriedItemLabel } = await import("../src/lib/content/item-labels.ts");
const { contentName } = await import("../src/lib/content/names.ts");
const { optionLabel } = await import("../src/lib/content/option-labels.ts");
const { DE_NAMES_BY_TABLE } = await import("../src/lib/content/names-de.ts");
const label = (name, srdName) => carriedItemLabel({ name, srdName }, "de");

await test("a spell of the pack's other books reads in German", () => {
  assert.equal(contentName("spells", "Ray of Sickness", "de"), "Strahl der Übelkeit");
  assert.equal(contentName("spells", "Power Word Pain", "de"), "Wort der Macht: Schmerz");
  assert.equal(contentName("spells", "Fireball", "de"), "Feuerball", "the book's own names stand");
  assert.equal(contentName("spells", "Ray of Sickness", "fr"), "Ray of Sickness", "other languages keep theirs");
});

await test("an item named beside its row reads in German", () => {
  assert.equal(label("Healing Potion", "Potion of Healing"), "Heiltrank");
  assert.equal(label("Healing Potion"), "Heiltrank");
  assert.equal(label("Leather Armor"), "Lederrüstung");
  assert.equal(label("Studded Leather Armor"), "Beschlagene Lederrüstung");
  assert.equal(label("Weapon +1"), "Waffe +1");
});

await test("the wording around a known item reads in German", () => {
  assert.equal(label("Scroll of Fireball"), "Zauberschriftrolle (Feuerball)");
  assert.equal(label("Spell Scroll (Ray of Sickness)"), "Zauberschriftrolle (Strahl der Übelkeit)");
  assert.equal(label("Silvered Dagger"), "Dolch (versilbert)");
  assert.equal(label("Flame Tongue Scimitar"), "Krummsäbel (Flammenzunge)");
  assert.equal(label("Iron Key"), "Schlüssel (Eisen)");
  assert.equal(label("Torches"), "Fackel");
  assert.equal(label("Rations (10 days)"), `${label("Rations")} (10 Tage)`);
});

await test("a name of the table's own stays", () => {
  for (const name of ["Brenns Glutfackel", "Xoblobs Glasauge", "Heiltrank", "Dolch (alt)", "Old Xoblob's Ledger", "Volo's Letter"]) {
    assert.equal(label(name), name);
  }
  assert.equal(label("Glutwasser", "Potion of Healing"), "Glutwasser", "a chosen name is not its row's");
  assert.equal(carriedItemLabel({ name: "Silver Ring", identified: false }, "de"), "Silver Ring");
  assert.equal(carriedItemLabel({ name: "Silver Ring" }, "en"), "Silver Ring");
});

await test("a class option reads without its stored prefix", () => {
  assert.equal(optionLabel("warlock", "invocation", "Agonizing Blast", "de"), "Qualvoller Strahl");
  assert.equal(optionLabel("warlock", "invocation", "Agonizing Blast", "en"), "Agonizing Blast");
});

await test("the pack's names only fill what the book leaves", () => {
  const pack = JSON.parse(fs.readFileSync(new URL("../src/lib/content/names-de-packs.json", import.meta.url), "utf8"));
  const srd = JSON.parse(fs.readFileSync(new URL("../src/lib/content/names-de-srd.json", import.meta.url), "utf8"));
  for (const [table, names] of Object.entries(srd)) {
    for (const key of Object.keys(names).filter((key) => pack[table]?.[key])) {
      assert.notEqual(DE_NAMES_BY_TABLE[table][key], undefined);
      if (pack[table][key] !== names[key]) assert.notEqual(DE_NAMES_BY_TABLE[table][key], pack[table][key], `${table} ${key}`);
    }
  }
});

finish();
