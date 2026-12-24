// The German readings (src/lib/content/reading-de) reach a German reader and
// leave the engine's English alone. Needs no content pack: it reads the files
// and the bundled rows. Run: npx vitest run scripts/test-german-readings.mjs
import assert from "node:assert/strict";
import { test } from "vitest";
import { publicationCatalog } from "../src/lib/content/publication-catalogs.ts";
import { contentReadingData } from "../src/lib/content/published-reading-logic.ts";
import { DE_NAMES_BY_TABLE } from "../src/lib/content/names-de.ts";
import { hazardCatalog } from "../src/lib/workshop/hazard-catalog.ts";
import "../src/lib/i18n/de-catalog.ts";
import { classFeatureName, contentName, speciesTraitName, subclassName } from "../src/lib/content/names.ts";

const KINDS = ["spells", "items", "monsters", "classes", "archetypes", "races", "backgrounds", "feats", "hazards"];
const tables = Object.fromEntries(await Promise.all(KINDS.map(async (kind) => [kind, (await import(`../src/lib/content/reading-de/${kind}.json`)).default])));

test("every German field has words, and no English distance or die is left in them", () => {
  for (const [kind, table] of Object.entries(tables)) {
    for (const [key, record] of Object.entries(table)) {
      for (const field of record.fields) {
        const text = [field.translated].flat().join("\n");
        assert.ok(text.trim(), `${kind} ${key} ${field.path.join(".")}`);
        assert.doesNotMatch(text, /\b\d+ (?:feet|foot|ft)\b|\b\d+d\d+\b/, `${kind} ${key} ${field.path.join(".")}`);
      }
    }
  }
});

test("a hazard reads German and keeps its English data", async () => {
  const [trap] = hazardCatalog();
  const read = await publicationCatalog("de").entry("hazards", trap);
  assert.equal(contentReadingData(read).desc, tables.hazards[`wotc-srd:${trap.slug}`].fields[0].translated);
  assert.equal(read.data.desc, trap.data.desc);
});

test("names read German, and one German spell name means one spell", () => {
  assert.equal(contentName("spells", "Fireball", "de"), "Feuerball");
  assert.equal(contentName("feats", "Lucky", "de"), "Glückspilz");
  assert.equal(subclassName("barbarian", "berserker", "de"), "Pfad des Berserkers");
  assert.equal(classFeatureName("fighter", "Second Wind", "de"), "Durchschnaufen");
  assert.equal(speciesTraitName("dwarf", "Stonecunning", "de"), "Steingespür");
  assert.equal(contentName("spells", "Fireball", "en"), "Fireball");
  const names = Object.values(DE_NAMES_BY_TABLE.spells);
  assert.equal(new Set(names).size, names.length);
});
