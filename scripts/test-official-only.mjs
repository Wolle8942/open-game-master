// "Official content only", the pickers' filter (src/components/OfficialFilter.tsx,
// src/lib/content/official-logic.ts): what a character is offered leaves out
// the content pack's other publishers, and nothing already chosen goes with
// them. The pure rules first, then the content route with and without
// `official=1`, over a small scratch pack that holds each case the real one
// does: a spell of another publisher, an official spell only another
// publisher printed (Charm Monster), and an official feat whose name another
// publisher's row takes; and one name the German list missed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { suite } from "./lib/enforce-harness.mjs";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

register("./lib/register-alias.mjs", import.meta.url);

const { test, finish } = suite("test-official-only");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-official-"));
// ODM_REAL_PACK=1 runs the same checks over the installed pack.
const real = process.env.ODM_REAL_PACK === "1";
const file = real ? path.resolve("data/content/open5e.sqlite") : path.join(dir, "open5e.sqlite");
process.env.CONTENT_DB_PATH = file;

if (!real) {
  const Database = (await import("better-sqlite3-multiple-ciphers")).default;
  const { PACK_REVISION } = await import("../src/lib/content/edition.ts");
  const db = new Database(file);
  db.exec(`
    CREATE TABLE documents (slug TEXT PRIMARY KEY, name TEXT, title TEXT, license TEXT, author TEXT, url TEXT, data_json TEXT);
    CREATE TABLE spells (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, level INTEGER, school TEXT, classes_csv TEXT, ritual INTEGER, concentration INTEGER, aliases_csv TEXT, data_json TEXT NOT NULL);
    CREATE TABLE monsters (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, cr REAL, type TEXT, data_json TEXT NOT NULL);
    CREATE TABLE feats (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, aliases_csv TEXT, data_json TEXT NOT NULL);
    CREATE TABLE races (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, is_subrace INTEGER, parent_slug TEXT, data_json TEXT NOT NULL);
    CREATE TABLE classes (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, hit_die INTEGER, data_json TEXT NOT NULL);
    CREATE TABLE backgrounds (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, skills_csv TEXT, data_json TEXT NOT NULL);
    CREATE TABLE archetypes (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, class_slug TEXT, data_json TEXT NOT NULL);
    CREATE TABLE items (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, kind TEXT, rarity TEXT, cost TEXT, category TEXT, weight REAL, data_json TEXT NOT NULL);
    CREATE TABLE conditions (slug TEXT PRIMARY KEY, name TEXT NOT NULL, document_slug TEXT NOT NULL, data_json TEXT NOT NULL);
  `);
  for (const [slug, name, document, level, classes] of [
    ["fireball", "Fireball", "wotc-srd", 3, "sorcerer,wizard"],
    ["abhorrent-apparition", "Abhorrent Apparition", "dmag", 4, "bard,sorcerer,wizard"],
    ["charm-monster-a5e", "Charm Monster", "a5e", 4, "bard,druid,sorcerer,warlock,wizard"],
  ]) {
    db.prepare("INSERT INTO spells VALUES (?, ?, ?, ?, 'evocation', ?, 0, 0, '', ?)").run(slug, name, document, level, classes, JSON.stringify({ desc: "A creature makes a Wisdom saving throw." }));
  }
  for (const [slug, name, document] of [["grappler", "Grappler", "wotc-srd"], ["lucky-toh", "Lucky", "toh"], ["part-of-the-pact", "Part of the Pact", "toh"]]) {
    db.prepare("INSERT INTO feats VALUES (?, ?, ?, '', ?)").run(slug, name, document, JSON.stringify({ desc: "You gain a benefit." }));
  }
  for (const [slug, name, document] of [["bag-of-holding", "Bag of Holding", "wotc-srd"], ["accursed-idol", "Accursed Idol", "vom"]]) {
    db.prepare("INSERT INTO items VALUES (?, ?, ?, 'magic_item', 'uncommon', '', 'wondrous item', 0, ?)").run(slug, name, document, JSON.stringify({ desc: "A wondrous item." }));
  }
  db.pragma(`user_version = ${PACK_REVISION}`);
  db.close();
}

const { isOfficialOption, isOfficialSpell, officialRows } = await import("../src/lib/content/official-logic.ts");
const { srdBackgroundOptions, srdClassOptions } = await import("../src/lib/characters/options.ts");
const { subclassNamesFor } = await import("../src/lib/srd/features.ts");
const { openWorld } = await import("./lib/enforce-world.mjs");
const spellManifest = JSON.parse(fs.readFileSync(new URL("../src/lib/srd/manifest/spells.json", import.meta.url), "utf8")).spells;
const authoredFeats = JSON.parse(fs.readFileSync(new URL("../src/lib/srd/authored-feats.json", import.meta.url), "utf8")).feats;

await test("an option is official by its book; a setting's own class is not", () => {
  for (const documentSlug of [undefined, "wotc-srd", "srd-2014", "odm-expanded", "homebrew"]) {
    assert.equal(isOfficialOption({ documentSlug }), true, String(documentSlug));
  }
  for (const documentSlug of ["toh", "a5e", "a5e-ag", "dmag", "taldorei", "o5e", "bfrd"]) {
    assert.equal(isOfficialOption({ documentSlug }), false, documentSlug);
  }
  assert.equal(isOfficialSpell({ name: "Charm Monster", documentSlug: "a5e" }), true);
  assert.equal(isOfficialSpell({ name: "Abhorrent Apparition", documentSlug: "dmag" }), false);
  const classes = officialRows(srdClassOptions(), true).map((entry) => entry.id);
  assert.equal(classes.length, 13, classes.join(", "));
  assert.ok(classes.includes("artificer") && classes.includes("ranger"));
  assert.ok(officialRows(srdBackgroundOptions(), true).some((entry) => entry.name === "Urchin"));
});

await test("what a character holds stays listed, by id or by name", () => {
  const rows = [{ id: "toh-drow", name: "Drow", documentSlug: "toh" }, { id: "minotaur", name: "Minotaur", documentSlug: "toh" }, { id: "elf", name: "Elf", documentSlug: "wotc-srd" }];
  assert.deepEqual(officialRows(rows, true, ["toh-drow"]).map((row) => row.id), ["toh-drow", "elf"]);
  assert.deepEqual(officialRows(rows, true, ["Minotaur"]).map((row) => row.id), ["minotaur", "elf"]);
  assert.equal(officialRows(rows, false), rows);
});

await test("the Drakewarden is one of the ranger's own subclasses, pack or none", () => {
  assert.ok(subclassNamesFor("ranger").includes("Drakewarden"));
});

const world = await openWorld();
const ask = async (kind, query = "") => {
  world.signIn(world.owner);
  const route = await world.route("content/[kind]");
  const answer = await route.GET(new Request(`http://localhost/api/content/${kind}?campaign=${world.campaignId}&limit=200${query}`), { params: Promise.resolve({ kind }) });
  assert.equal(answer.status, 200);
  return (await answer.json()).results;
};
const all = async (kind, query = "") => {
  const rows = [];
  for (let offset = 0; ; offset += 200) {
    const page = await ask(kind, `${query}&offset=${offset}`);
    rows.push(...page);
    if (page.length < 200) return rows;
  }
};
const namesOf = (rows) => new Set(rows.flatMap((row) => [row.name, ...(row.aliases ?? [])]).map((name) => name.toLowerCase()));

await test("filtered spells leave out the other publishers and lose no official one", async () => {
  const offered = await all("spells", "&official=1");
  const every = await all("spells");
  const names = namesOf(offered);
  const had = namesOf(every);
  assert.ok(offered.every((row) => isOfficialSpell(row)));
  assert.ok(had.has("abhorrent apparition") && !names.has("abhorrent apparition"));
  assert.ok(names.has("charm monster"));
  const lost = spellManifest.filter((spell) => had.has(spell.n.toLowerCase()) && !names.has(spell.n.toLowerCase())).map((spell) => spell.n);
  assert.deepEqual(lost, []);
  // The spell books hold the whole list and filter it in the browser: both
  // ways round give the same spells.
  assert.deepEqual(new Set(every.filter((row) => isOfficialSpell(row)).map((row) => row.name)), new Set(offered.map((row) => row.name)));
  if (real) console.log(`  spells offered: ${every.length} before, ${offered.length} official`);
});

await test("feats: every official one, also where another book's row took its name", async () => {
  const rows = await all("feats", "&official=1");
  assert.ok(rows.every((row) => isOfficialOption(row)));
  const names = rows.map((row) => row.name);
  for (const feat of authoredFeats) assert.equal(names.filter((name) => name === feat.name).length, 1, feat.name);
  assert.ok((await all("feats")).some((row) => row.documentSlug === "toh"));
});

await test("items: the core rules' stay, another publisher's go", async () => {
  const rows = await all("items", "&official=1");
  assert.ok(rows.some((row) => row.name === "Bag of Holding"));
  assert.ok(rows.every((row) => isOfficialOption(row)));
  assert.ok((await all("items")).some((row) => row.documentSlug === "vom"));
});

await test("Hunter's Mark reads in German from its name alone, as a tile holds it", async () => {
  const { installNameTables } = await import("../src/lib/i18n/fr-tables.ts");
  installNameTables("de", (await import("../src/lib/content/names-de.ts")).DE_NAMES_BY_TABLE);
  const { contentName } = await import("../src/lib/content/names.ts");
  assert.equal(contentName("spells", "Hunter's Mark", "de"), "Zeichen des Jägers");
});

removeTempDir(dir);
finish();
