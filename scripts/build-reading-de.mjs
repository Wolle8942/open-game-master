#!/usr/bin/env node
// Builds the German readings of the SRD's own entries (src/lib/content/
// reading-de/*.json) and the German names (src/lib/content/names-de-srd.json)
// from the official German SRD 5.1 the rulebook ships
// (src/lib/rulebook/srd-5.1-de.json, scripts/import-srd-rulebook-de.mjs).
// Nothing here is a new translation: the English book and the German one
// share their page ids, so each published entry takes its own page's words.
//
//   node scripts/build-reading-de.mjs           write the files
//   node scripts/build-reading-de.mjs --check   fail when they are out of date
//
// The content pack has to be installed (node scripts/fetch-content-pack.mjs):
// a reading is pinned to a print of the pack's English. A row this script
// does not derive (an entry the SRD does not print, translated for this
// repository) stays in the file as it is and is kept by a rebuild.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire, register } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abilityPrint, sourcePrint } from "../src/lib/content/source-print.ts";
import {
  ABILITY_PAIRS,
  CLASS_FEATURE_KEYS,
  HEADING_PAIRS,
  MONSTER_PAGES,
  SPECIES_TRAIT_KEYS,
} from "./lib/reading-de-pairs.mjs";
import { GEAR, KIT_NAMES } from "./lib/reading-de-gear.mjs";

register("./lib/register-routes.mjs", import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const lib = path.join(root, "src/lib");
const { bundledSpellRows, bundledItemRows } = await import("../src/lib/rulebook/catalog-rows.ts");
const { getEntryDetail } = await import("../src/lib/content/index.ts");
const { parseMonster } = await import("../src/lib/bestiary/statblock.ts");
const { hazardCatalog } = await import("../src/lib/workshop/hazard-catalog.ts");
const { contentPackInstalled } = await import("../src/lib/content/db.ts");
if (!contentPackInstalled()) {
  console.error("No content pack: run node scripts/fetch-content-pack.mjs first.");
  process.exit(1);
}
const check = process.argv.includes("--check");
const warnings = [];
const warn = (line) => warnings.push(line);

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const pagesOf = (file) => new Map(readJson(path.join(lib, "rulebook", file)).pages.map((page) => [page.id, page]));
const EN = pagesOf("srd-5.1.json");
const DE = pagesOf("srd-5.1-de.json");
const pages = (kind) => [...EN.values()].filter((page) => page.kind === kind);

const db = createRequire(import.meta.url)("better-sqlite3-multiple-ciphers")(
  path.join(process.env.ODM_CONTENT_DIR || path.join(root, "data", "content"), "open5e.sqlite"),
  { readonly: true },
);
const slugsOf = (table) => db.prepare(`SELECT slug FROM ${table} WHERE document_slug = 'wotc-srd' ORDER BY rowid`).all().map((row) => row.slug);

// The print's own marks, as the compact readers show them: a lead-in ends in
// a period inside plain bold, and a table's caption drops the import's word.
const tidy = (md) =>
  md
    .replace(/\*\*\*([^*\n]+?)[:.]?\*\*\*[:.]?/g, "**$1.**")
    .replace(/\*\*([^*\n]+?):\*\*/g, "**$1.**")
    .replace(/^\*\*Table-\s*/gm, "**")
    .replace(/−/g, "–")
    .replace(/(\d)- (?=\p{L})/gu, "$1-")
    .trim();
// Places where the import of the German print lost or doubled something: a
// bullet that fell out of a list, a table header repeated at a page break, a
// paragraph cut in two. [page, what the page has, what it means]
const PRINT_FIXES = [
  ["bestow-curse", " • • •", "\n- Solange das Ziel verflucht ist, ist es bei Angriffswürfen gegen dich im Nachteil."],
  ["conjure-animals", " • • •", "\n- Vier Tiere mit Herausforderungsgrad 1/2 oder niedriger"],
  ["prestidigitation", " • • •", "\n- Du kannst unmittelbar eine Kerze, eine Fackel oder ein kleines Lagerfeuer entzünden oder löschen."],
  ["prestidigitation", /Zentimetern Metern/g, "Zentimetern"],
  ["thaumaturgy", " • • •", "\n- Du erzeugst ein unmittelbares Geräusch, das von einem Punkt deiner Wahl in Reichweite ausgeht, etwa Donnergrollen, den Schrei eines Raben oder unheilvolles Flüstern."],
  ["gem-of-brightness", " • • •", "\n- Das zweite Befehlswort verbraucht eine Ladung. Daraufhin geht vom Edelstein ein gleißender Lichtstrahl aus, der auf eine Kreatur gerichtet ist, die du im Abstand von bis zu 18 Metern sehen kannst. Die Kreatur muss einen SG-15-Konstitutionsrettungswurf bestehen, oder sie ist eine Minute lang blind. Sie kann den Rettungswurf am Ende jedes ihrer Züge wiederholen und den Effekt bei einem Erfolg beenden."],
  ["shillelagh", "\n\n*N*ahkampf", " Nahkampf"],
  ["wand-of-wonder", "Vergrößern/ Verkleinern", "Vergrößern/Verkleinern"],
  ["death-dog", /\n\nverringert\./, " verringert."],
  ["bandit-captain", /\n\nEs braucht eine starke Persönlichkeit[\s\S]*$/, ""],
  // The number the pack's own row plays, where the German print has another.
  ["adult-silver-dragon-metallic", "SG-21-Geschicklichkeitsrettungswurf", "SG-22-Geschicklichkeitsrettungswurf"],
  ["behir", /(Ende der Runde einen SG-)16/, (_, words) => `${words}14`],
  ["black-bear", /\+3 auf Treffer/g, "+4 auf Treffer"],
  ["brown-bear", /\+5 auf Treffer/g, "+6 auf Treffer"],
  ["purple-worm", /\+9 auf Treffer/g, "+14 auf Treffer"],
  ["sea-hag", "SG-20-", "SG-16-"],
];
for (const [id, from, to] of PRINT_FIXES) {
  const page = DE.get(id);
  const md = page.md.replace(from, to);
  if (md === page.md) warn(`print fix ${id}: "${from}" is no longer in the print`);
  DE.set(id, { ...page, md });
}
// A table's header row again in the middle of the same table.
for (const page of DE.values()) {
  let header = null;
  const lines = page.md.split("\n");
  const kept = lines.filter((line, at) => {
    if (/^\|-/.test(lines[at + 1] ?? "") && line.startsWith("|")) header = line;
    else if (line === header) return false;
    else if (!line.startsWith("|")) header = null;
    return true;
  });
  if (kept.length < lines.length) DE.set(page.id, { ...page, md: kept.join("\n") });
}

const blocksOf = (md) => md.split(/\n\n+/).map((block) => block.trim()).filter(Boolean);

const field = (path, english, translated) => ({ path, source: sourcePrint(english), translated });

// ---- Spells ----

// A material whose closing mark the German print's component line misplaces.
const SPELL_MATERIALS = {
  "antipathy-sympathy": "entweder ein mit Essig getränkter Brocken Alaun für den Effekt *Antipathie* oder ein Tropfen Honig für den Effekt *Sympathie*",
};

function germanSpell(id) {
  const blocks = blocksOf(DE.get(id).md);
  const components = blocks.find((block) => /^\*\*Komponenten:\*\*/.test(block)) ?? "";
  const body = blocks.slice(1).filter((block) => !/^\*\*(?:Zeitaufwand|Reichweite|Komponenten|Wirkungsdauer):\*\*/.test(block));
  const at = body.findIndex((block) => /^\*\*\*Auf höheren Graden/.test(block));
  const printed = /\(([\s\S]+)\)\s*$/.exec(components)?.[1]?.replace(/\s+/g, " ") ?? "";
  return {
    desc: at < 0 ? body : body.slice(0, at),
    higher: at < 0 ? [] : [body[at].replace(/^\*\*\*[^*]+\*\*\*\s*/, ""), ...body.slice(at + 1)],
    material: SPELL_MATERIALS[id] ?? printed,
  };
}

function spellRecord(id, entry) {
  const german = germanSpell(id);
  let { desc, higher } = german;
  const english = entry.data;
  if (english.higher_level && !higher.length) {
    // The pack files a cantrip's growth apart from its text; the book prints
    // it as the last paragraph, or the last sentence.
    const last = desc.at(-1);
    const sentence = /(?:^|(?<=[.!]\s))((?:Der Schaden|Auf der 5\. Stufe|Ab der 5\. Stufe|Der Zauber erzeugt|Dieser Zauber|Wenn du die 5\. Stufe)[^.]*\d+\. (?:Stufe|und)[\s\S]*)$/.exec(last);
    if (sentence) {
      const kept = last.slice(0, last.length - sentence[1].length).trim();
      desc = kept ? [...desc.slice(0, -1), kept] : desc.slice(0, -1);
      higher = [sentence[1]];
    } else {
      warn(`spell ${id}: no German "higher level" for "${english.higher_level.slice(0, 60)}"`);
    }
  }
  if (!english.higher_level && higher.length) {
    desc = [...desc, `**Auf höheren Graden.** ${higher.join("\n\n")}`];
    higher = [];
  }
  const fields = [field(["desc"], english.desc, tidy(desc.join("\n\n")))];
  if (english.higher_level && higher.length) fields.push(field(["higher_level"], english.higher_level, tidy(higher.join("\n\n"))));
  if (english.material && german.material) fields.push(field(["material"], english.material, german.material));
  if (english.material && !german.material) warn(`spell ${id}: material "${english.material}" / "${german.material}"`);
  return { name: entry.name, fields, formFields: [] };
}

function spells() {
  const out = {};
  const byTitle = new Map(pages("spell").map((page) => [page.title, page.id]));
  for (const slug of slugsOf("spells")) {
    const entry = getEntryDetail("spells", slug);
    out[`wotc-srd:${slug}`] = spellRecord(byTitle.get(entry.name), entry);
  }
  for (const row of bundledSpellRows()) out[`wotc-srd:${row.slug}`] = spellRecord(row.rulebook, row);
  return out;
}

// ---- Magic items ----

function items() {
  const out = {};
  const byTitle = new Map(pages("item").map((page) => [page.title.toLowerCase(), page.id]));
  const put = (id, entry) => {
    const text = tidy(blocksOf(DE.get(id).md).slice(1).join("\n\n"));
    if (entry.data.desc && text) out[`wotc-srd:${entry.slug}`] = { name: entry.name, fields: [field(["desc"], entry.data.desc, text)], formFields: [] };
  };
  for (const slug of slugsOf("items")) {
    const entry = getEntryDetail("items", slug);
    const id = byTitle.get(entry.name.toLowerCase());
    if (id) put(id, entry);
    // The one artifact is printed at the end of the artifacts chapter.
    else if (slug === "orb-of-dragonkind") {
      const chapter = blocksOf(DE.get("artifacts").md);
      const at = chapter.indexOf("## Kugel der Drachen");
      const end = chapter.findIndex((block, index) => index > at && block.startsWith("## "));
      out[`wotc-srd:${slug}`] = {
        name: entry.name,
        fields: [field(["desc"], entry.data.desc, tidy(chapter.slice(at + 2, end < 0 ? undefined : end).join("\n\n")))],
        formFields: [],
      };
    } else if (entry.data.desc) warn(`item ${slug}: no page`);
  }
  for (const row of bundledItemRows()) put(row.rulebook, row);
  return out;
}

// ---- Adventuring gear ----

// Every "***Name:*** text" paragraph of the equipment pages, by its name.
function gearParagraphs() {
  const out = new Map();
  for (const id of ["adventuring-gear", "tools", "armor", "poisons"]) {
    let open = null;
    for (const block of blocksOf(DE.get(id).md.replace(/^> ?/gm, ""))) {
      const lead = /^\*\*\*([^*]+?):?\*\*\*\s*([\s\S]*)$/.exec(block);
      if (lead) {
        open = lead[1].trim();
        if (!out.has(open)) out.set(open, lead[2]);
        else open = null;
      } else if (/^#|^\||^\*\*|^\*/.test(block)) {
        open = null;
      } else if (open) {
        out.set(open, `${out.get(open)}\n\n${block}`);
      }
    }
  }
  return out;
}

function gear() {
  const out = {};
  const book = gearParagraphs();
  for (const { slug } of db.prepare("SELECT slug FROM items WHERE document_slug = 'srd-2014' ORDER BY rowid").all()) {
    const entry = getEntryDetail("items", slug);
    const row = GEAR[slug.replace(/^srd_/, "")];
    if (!row) {
      warn(`gear ${slug}: no German row`);
      continue;
    }
    const text = row.text ?? book.get(row.at);
    if (!entry.data.desc) continue;
    if (!text) warn(`gear ${slug}: no paragraph "${row.at}"`);
    else out[`srd-2014:${slug}`] = { name: entry.name, fields: [field(["desc"], entry.data.desc, tidy(text))], formFields: [] };
  }
  return out;
}

// ---- Creatures ----

const SECTIONS = { Aktionen: "actions", Reaktionen: "reactions", Reaktion: "reactions", "Legendäre Aktionen": "legendary" };
const KINDS = { traits: "special_abilities", actions: "actions", reactions: "reactions", legendary: "legendary_actions" };
const bare = (name) => name.replace(/\s*\(.*$/, "").replace(/[.:]+$/, "").trim();

function germanBlock(id) {
  const out = { traits: [], actions: [], reactions: [], legendary: [], intro: [] };
  let section = "traits";
  let open = null;
  for (const block of blocksOf(DE.get(id).md)) {
    // A sidebar ("Variante: ...") is not part of the last ability.
    if (block.startsWith(">")) {
      section = "other";
      out.other ??= [];
      open = null;
      continue;
    }
    const heading = /^#+ (.*)$/.exec(block);
    if (heading) {
      section = SECTIONS[heading[1]] ?? "other";
      out[section] ??= [];
      open = null;
      continue;
    }
    const lead = /^\*\*\*([^*]+?)[:.]?\*\*\*[:.]?\s*([\s\S]*)$/.exec(block) ?? (section === "legendary" ? /^\*\*([^*]+?)[:.]?\*\*[:.]?\s*([\s\S]*)$/.exec(block) : null);
    if (lead) {
      open = { name: lead[1].trim(), desc: lead[2] };
      out[section].push(open);
    } else if (open && /^(?:\S+ ){0,14}\*\*[^*]*[^*.:]\*\*/.test(block) && !/^\*\*\d/.test(block)) {
      // The creature's description, which the book prints after its last
      // ability with the name in bold, is not part of that ability.
      section = "other";
      out.other ??= [];
      open = null;
    } else if (open) {
      open.desc += `\n\n${block}`;
    } else if (section === "legendary") {
      out.intro.push(block);
    }
  }
  return out;
}

const pairOf = (name) => (Object.hasOwn(ABILITY_PAIRS, name) ? ABILITY_PAIRS[name] : null);


// The German book sorts a creature's abilities by their German names, so an
// ability is found by its name (ABILITY_PAIRS), never by its place.
function germanAbilities(slug, kind, english, german, extra) {
  const free = [...german];
  return english.map((ability) => {
    const own = extra?.[ability.name];
    if (own) return { name: own[0], desc: own[1], engine: ability.engine };
    const names = [pairOf(`${kind}:${bare(ability.name)}`), pairOf(bare(ability.name))].flat().filter(Boolean);
    let at = free.findIndex((row) => names.includes(bare(row.name)));
    if (at < 0 && english.length === german.length && free.length === 1) at = 0;
    if (at < 0) {
      warn(`monster ${slug}: ${kind} "${ability.name}" has no German twin among ${free.map((row) => row.name).join(", ") || "nothing"}`);
      return ability;
    }
    const [row] = free.splice(at, 1);
    return { name: row.name, desc: tidy(row.desc), engine: ability.engine };
  });
}

function monsters(extras) {
  const out = {};
  const byTitle = new Map(pages("monster").map((page) => [page.title, page.id]));
  for (const slug of slugsOf("monsters")) {
    const entry = getEntryDetail("monsters", slug);
    const id = byTitle.get(entry.name) ?? MONSTER_PAGES[entry.name];
    const block = parseMonster(entry.data, Number(entry.data.cr) || 0).printed;
    if (!block) continue;
    if (!id) {
      warn(`monster ${slug}: no page`);
      continue;
    }
    const german = germanBlock(id);
    // The print files the shrieker's one ability under its reactions, the
    // pack under its actions.
    if (slug === "shrieker") german.actions.push(...german.reactions);
    const source = { name: entry.name, document: entry.document };
    const sources = { source };
    const translated = { source };
    for (const kind of Object.keys(KINDS)) {
      sources[kind] = block[kind].map((ability) => ({ print: abilityPrint(ability), engine: ability.engine }));
      translated[kind] = germanAbilities(slug, kind, block[kind], german[kind], extras[slug]);
    }
    if (block.legendaryDesc !== undefined) {
      sources.legendaryDesc = sourcePrint(block.legendaryDesc);
      translated.legendaryDesc = german.intro.join("\n\n") || block.legendaryDesc;
    }
    out[`wotc-srd:${slug}`] = { name: entry.name, fields: [], printed: { sources, translated } };
  }
  return out;
}

// ---- Classes and subclasses ----

const headings = (md) => blocksOf(md).flatMap((block, index) => {
  const found = /^(#+) (.*)$/.exec(block);
  return found ? [{ index, depth: found[1].length, title: found[2].trim() }] : [];
});
const sectionText = (md, from, to) => tidy(blocksOf(md).slice(from, to).join("\n\n"));

function classes() {
  const out = { classes: {}, archetypes: {} };
  for (const page of pages("class")) {
    const german = DE.get(page.id).md;
    const heads = headings(german);
    const { subclass, list } = HEADING_PAIRS[page.id];
    const gear = heads.findIndex((head) => head.title === "Ausrüstung");
    const own = heads.findLastIndex((head) => head.title === subclass[1]);
    const cut = heads.findLastIndex((head, index) => index > gear && index < own && head.title === list);
    if (gear < 0 || own < 0) {
      warn(`class ${page.id}: headings not found`);
      continue;
    }
    const entry = getEntryDetail("classes", page.id);
    // The warlock's invocations are printed after its features, under a
    // heading of their own, and belong to the class.
    out.classes[`wotc-srd:${page.id}`] = {
      name: entry.name,
      fields: [field(["desc"], entry.data.desc, sectionText(german, heads[gear + 1].index, heads[cut < 0 ? own : cut].index))],
      formFields: [],
    };
    const archetype = getEntryDetail("archetypes", subclass[0]);
    out.archetypes[`wotc-srd:${subclass[0]}`] = {
      name: archetype.name,
      fields: [field(["desc"], archetype.data.desc, sectionText(german, heads[own].index + 1))],
      formFields: [],
    };
  }
  return out;
}

// ---- Species ----

const SUBRACE_HEADS = { "hill-dwarf": ["dwarf", "Hügelzwerg"], "high-elf": ["elf", "Hochelf"], "rock-gnome": ["gnome", "Felsengnom"], lightfoot: ["halfling", "Leichtfuß"] };
const COMMON_TRAITS = /^(?:Attributswerterhöhung|Alter|Gesinnung|Größe|Bewegungsrate|Sprachen)$/;

function races() {
  const out = {};
  for (const slug of slugsOf("races")) {
    const entry = getEntryDetail("races", slug);
    const [pageId, title] = SUBRACE_HEADS[slug] ?? [slug, null];
    const german = DE.get(pageId).md;
    const heads = headings(german);
    const from = title ? heads.findIndex((head) => head.title.startsWith(title)) : 0;
    if (from < 0) {
      warn(`race ${slug}: no section among ${heads.map((head) => head.title).join(", ")}`);
      continue;
    }
    const blocks = blocksOf(german).slice(heads[from].index + 1, heads[from + 1]?.index);
    const intro = [];
    const traits = [];
    for (const block of blocks) {
      const lead = /^\*\*\*([^*]+?)[:.]?\*\*\*/.exec(block)?.[1];
      if (lead) traits.push({ name: lead, blocks: [block] });
      else if (traits.length) traits.at(-1).blocks.push(block);
      else intro.push(block);
    }
    const text = (rows) => tidy(rows.flatMap((row) => row.blocks).join("\n\n"));
    const fields = [];
    const named = (name) => text(traits.filter((row) => row.name === name));
    const pairs = { asi_desc: "Attributswerterhöhung", age: "Alter", alignment: "Gesinnung", size: "Größe", speed_desc: "Bewegungsrate", languages: "Sprachen", vision: "Dunkelsicht" };
    if (entry.data.desc && intro.length) fields.push(field(["desc"], entry.data.desc, `## ${heads[from].title}\n\n${tidy(intro.join("\n\n"))}`));
    for (const [key, name] of Object.entries(pairs)) {
      if (typeof entry.data[key] === "string" && entry.data[key] && named(name)) fields.push(field([key], entry.data[key], named(name)));
    }
    const special = traits.filter((row) => !COMMON_TRAITS.test(row.name) && !(row.name === "Dunkelsicht" && entry.data.vision));
    if (entry.data.traits && special.length) fields.push(field(["traits"], entry.data.traits, text(special)));
    out[`wotc-srd:${slug}`] = { name: entry.name, fields, formFields: [] };
  }
  return out;
}

// ---- The rows the book does not print ----

// Open Game Master's own spells, feats, lineages and subclasses, and the
// hazards and backgrounds the app words itself: translated by hand into
// scripts/lib/reading-de-own.json. A subclass and a lineage are put together
// from lines de.json already carries, so a line is translated once.
const OWN = readJson(path.join(root, "scripts/lib/reading-de-own.json"));
const deCatalog = readJson(path.join(lib, "i18n/de.json"));

function ownRows(table, kind, texts, paths) {
  const out = {};
  const rows = db.prepare(`SELECT slug, document_slug AS document FROM ${table} WHERE document_slug IN ('odm-expanded', 'wotc-srd') ORDER BY rowid`).all();
  for (const { slug } of rows.filter((row) => Object.hasOwn(texts, row.slug))) {
    const entry = getEntryDetail(kind, slug);
    const fields = paths
      .filter((key) => texts[slug][key] && entry.data[key])
      .map((key) => field([key], entry.data[key], texts[slug][key]));
    out[`${entry.documentSlug ?? rows.find((row) => row.slug === slug).document}:${slug}`] = { name: entry.name, fields, formFields: [] };
  }
  for (const slug of Object.keys(texts)) {
    if (!Object.keys(out).some((key) => key.endsWith(`:${slug}`))) warn(`${kind} ${slug}: not in the pack`);
  }
  return out;
}

const ALWAYS_PREPARED = "**Always-prepared spells.** ";
// Spells the lists name otherwise than the tables here key them.
const SPELL_ALIASES = { "Ray of Sickness": "Strahl der Übelkeit", "Evard's Black Tentacles": "Schwarze Tentakel", "Crusader's Mantle": OWN.spells["crusader-s-mantle"].name };
// The wizards the SRD leaves out of its spell names.
const SPELL_OWNERS = /^(?:Evard|Leomund|Nystul|Otiluke|Rary)'s /;

// "Level 1: Command, Identify. Level 3: ...", each spell by its German name.
function preparedLine(slug, text) {
  const german = (name) => {
    const key = canonical(name.replace(SPELL_OWNERS, "").replace(/^(?:Arcanist's )?Magic Aura/, "Arcanist's Magic Aura").replaceAll("/", "-"));
    const label = SPELL_ALIASES[name] ?? OWN.spells[key]?.name ?? (EN.get(key)?.kind === "spell" ? DE.get(key).title : undefined);
    if (!label) warn(`archetype ${slug}: no German spell for "${name}"`);
    return label ?? name;
  };
  const levels = [...text.slice(ALWAYS_PREPARED.length).matchAll(/Level (\d+): (.*?)\.(?= Level \d|$)/g)];
  return `**Immer vorbereitete Zauber.** ${levels.map(([, level, list]) => `Stufe ${level}: ${list.split(", ").map(german).join(", ")}.`).join(" ")}`;
}

function ownArchetypes() {
  const out = {};
  for (const { slug } of db.prepare("SELECT slug FROM archetypes WHERE document_slug = 'odm-expanded' ORDER BY rowid").all()) {
    const entry = getEntryDetail("archetypes", slug);
    const klass = slug.split("-")[0];
    const say = (text) => {
      if (text.startsWith(ALWAYS_PREPARED)) return preparedLine(slug, text);
      const german = deCatalog.messages[text];
      if (!german) warn(`archetype ${slug}: no German for "${text.slice(0, 60)}"`);
      return german || text;
    };
    const blocks = String(entry.data.desc).split("\n\n").map((block) => {
      const level = /^\*\*Level (\d+)\.\*\* /.exec(block);
      if (!level) return say(block);
      // "*Feature.* text *Feature.* text": a spell in italics has no full
      // stop inside its asterisks.
      const parts = block.slice(level[0].length).split(/(?:^| )\*([^*]+)\.\* /).slice(1);
      const features = [];
      for (let i = 0; i < parts.length; i += 2) {
        const name = OWN.classFeatures[`${klass}:${canonical(parts[i])}`];
        if (!name) warn(`archetype ${slug}: no German name for ${parts[i]}`);
        features.push(`*${name ?? parts[i]}.* ${say(parts[i + 1].trim())}`);
      }
      return `**Stufe ${level[1]}.** ${features.join(" ")}`;
    });
    out[`odm-expanded:${slug}`] = { name: entry.name, fields: [field(["desc"], entry.data.desc, blocks.join("\n\n"))], formFields: [] };
  }
  return out;
}

function ownRaces() {
  const out = {};
  for (const { slug } of db.prepare("SELECT slug FROM races WHERE document_slug = 'odm-expanded' ORDER BY rowid").all()) {
    const entry = getEntryDetail("races", slug);
    const lines = String(entry.data.traits).split("\n");
    const german = lines.map((line) => {
      const text = deCatalog.contexts[line]?.["builder.lineage.trait"];
      if (!text) warn(`race ${slug}: no German for "${line}"`);
      return text || line;
    });
    const fields = [field(["traits"], entry.data.traits, german.join("\n"))];
    if (entry.data.desc === `${lines.join(". ")}.`) fields.unshift(field(["desc"], entry.data.desc, `${german.join(". ")}.`));
    else warn(`race ${slug}: its description is not its traits`);
    out[`odm-expanded:${slug}`] = {
      name: entry.name,
      fields,
      traits: lines.map((line, index) => ({ name: line, text: "", translatedName: german[index], translatedText: "" })),
      formFields: [],
    };
  }
  return out;
}

// The one background the book prints, and the app's own eighteen.
function backgrounds() {
  const out = {};
  for (const option of readJson(path.join(lib, "srd/backgrounds.json")).backgrounds) {
    const own = OWN.backgrounds[option.id];
    if (!own) {
      warn(`background ${option.id}: no German`);
      continue;
    }
    out[`odm:${option.id}`] = {
      name: option.name,
      fields: [
        field(["desc"], option.blurb, own.blurb),
        field(["feature"], option.feature, own.feature),
        field(["feature_desc"], option.featureDesc, own.featureDesc),
      ],
      formFields: [],
    };
  }
  const entry = getEntryDetail("backgrounds", "acolyte");
  const german = DE.get("backgrounds").md;
  const heads = headings(german);
  const at = heads.findIndex((head) => head.title === "Tempeldiener");
  const part = (index) => blocksOf(german).slice(heads[index].index + 1, heads[index + 1]?.index);
  const text = (blocks) => tidy(blocks.join("\n\n"));
  out["wotc-srd:acolyte"] = {
    name: entry.name,
    fields: [
      field(["desc"], entry.data.desc, text(part(at).filter((block) => !block.startsWith("**")))),
      field(["feature"], entry.data.feature, heads[at + 1].title.replace(/^Merkmal: /, "")),
      field(["feature_desc"], entry.data.feature_desc, text(part(at + 1))),
      field(["suggested_characteristics"], entry.data.suggested_characteristics, text(part(at + 2))),
      field(["skill_proficiencies"], entry.data.skill_proficiencies, "Motiv erkennen, Religion"),
      field(["languages"], entry.data.languages, "Zwei deiner Wahl"),
      field(["equipment"], entry.data.equipment, /\*\*Ausrüstung:\*\* (.*)/.exec(part(at).join("\n"))[1]),
    ],
    formFields: [],
  };
  return out;
}

function hazards() {
  const out = {};
  for (const row of hazardCatalog()) {
    const own = OWN.hazards[row.slug];
    if (!own) {
      warn(`hazard ${row.slug}: no German`);
      continue;
    }
    const kind = row.slug.split("-")[0];
    const summary = row.table[kind].summary;
    out[`wotc-srd:${row.slug}`] = {
      name: row.name,
      fields: [field(["desc"], row.data.desc, own.summary)],
      formFields: [{ path: [kind, "summary"], english: summary, translated: own.summary }],
    };
  }
  return out;
}

// ---- Names ----

const canonical = (name) => name.toLowerCase().replace(/['’,.;:!?()[\]"]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function names() {
  const table = (kind) => Object.fromEntries(pages(kind).map((page) => [page.id, DE.get(page.id).title]));
  const bestiary = {};
  for (const page of pages("monster")) {
    if (["half-dragon-template", "customizing-npcs"].includes(page.id)) continue;
    const label = DE.get(page.id).title;
    // The creature by its own name; the drow and the deep gnome read their
    // page titles the wrong way round for a card.
    const catalog = Object.entries(MONSTER_PAGES).find(([, id]) => id === page.id)?.[0] ?? page.title;
    bestiary[canonical(catalog)] = { "elf-drow": "Drow", "gnome-deep-svirfneblin": "Tiefengnom (Svirfneblin)" }[page.id] ?? label;
  }
  const attacks = {};
  for (const [english, german] of Object.entries(ABILITY_PAIRS)) {
    if (!english.startsWith("actions:")) continue;
    attacks[canonical(english.slice("actions:".length))] = [german].flat()[0];
  }
  const gearKey = (name) => name.toLowerCase().replace(/['‘’ʼ´]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const gearNames = { ...KIT_NAMES };
  for (const { slug, name } of db.prepare("SELECT slug, name FROM items WHERE document_slug = 'srd-2014' ORDER BY rowid").all()) {
    const row = GEAR[slug.replace(/^srd_/, "")];
    if (row && slug !== "srd_shield") gearNames[gearKey(name)] = row.name;
  }
  const named = (texts) => Object.fromEntries(Object.entries(texts).map(([slug, row]) => [slug, row.name]));
  // A subclass is stored whole ("Path of the Berserker") or bare
  // ("berserker"), and is keyed both ways.
  const subclasses = {};
  for (const [key, name] of Object.entries(OWN.subclasses)) {
    const [klass, subclass] = key.split(":");
    const bare = subclass
      .replace(/^(?:Path of(?: the)?|College of|Circle of(?: the)?|Way of(?: the)?|Oath of(?: the)?|School of|The) /, "")
      .replace(/ (?:Domain|Patron)$/, "");
    for (const spelling of [subclass, bare]) subclasses[`${klass}:${canonical(spelling)}`] ??= name;
  }
  const species = {};
  for (const [english, name] of Object.entries(OWN.species)) {
    const words = canonical(english).split("-");
    for (const key of [words.join("-"), [...words.slice(1), words[0]].join("-")]) species[key] = name;
  }
  const backgroundFeatures = {};
  for (const option of readJson(path.join(lib, "srd/backgrounds.json")).backgrounds) {
    backgroundFeatures[`${canonical(option.name)}:${canonical(option.feature)}`] = OWN.backgrounds[option.id].feature;
  }
  return {
    spells: { ...named(OWN.spells), ...table("spell") },
    monsters: bestiary,
    // The book calls two different items "Anhänger der Gesundheit".
    magicitems: { ...table("item"), "amulet-of-health": "Amulett der Gesundheit", "orb-of-dragonkind": "Kugel der Drachen" },
    actions: attacks,
    gear: { ...OWN.gear_other, ...gearNames },
    classFeatures: { ...OWN.classFeatures, ...CLASS_FEATURE_KEYS },
    speciesTraits: SPECIES_TRAIT_KEYS,
    subclasses: { ...OWN.subclasses_other, ...subclasses },
    species,
    conditions: OWN.conditions,
    feats: named(OWN.feats),
    backgrounds: Object.fromEntries(Object.entries(OWN.backgrounds).map(([id, row]) => [id.replaceAll("_", "-"), row.name])),
    backgroundFeatures,
    classResourceNames: OWN.resources,
    hazards: Object.fromEntries(Object.entries(OWN.hazards).map(([slug, row]) => [slug, row.name])),
  };
}

// ---- Writing ----

const extras = readJson(path.join(root, "scripts/lib/reading-de-extras.json"));
const fromClasses = classes();
const built = {
  spells: { ...spells(), ...ownRows("spells", "spells", OWN.spells, ["desc", "higher_level"]) },
  items: { ...items(), ...gear() },
  monsters: monsters(extras),
  classes: fromClasses.classes,
  archetypes: { ...fromClasses.archetypes, ...ownArchetypes() },
  races: { ...races(), ...ownRaces() },
  backgrounds: backgrounds(),
  feats: ownRows("feats", "feats", OWN.feats, ["desc", "prerequisite", "effects_desc"]),
  hazards: hazards(),
};
const folder = path.join(lib, "content/reading-de");
let stale = 0;
const save = (file, text) => {
  if (check) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
      console.error(`${path.relative(root, file)} is out of date: run node scripts/build-reading-de.mjs`);
      stale += 1;
    }
    return;
  }
  writeFileSync(file, text);
};
if (!check) mkdirSync(folder, { recursive: true });
for (const [kind, table] of Object.entries(built)) {
  const file = path.join(folder, `${kind}.json`);
  const kept = existsSync(file) ? readJson(file) : {};
  const merged = { ...table, ...Object.fromEntries(Object.entries(kept).filter(([key]) => !Object.hasOwn(table, key))) };
  save(file, `{\n${Object.entries(merged).map(([key, record]) => `${JSON.stringify(key)}:${JSON.stringify(record)}`).join(",\n")}\n}\n`);
  console.log(`${kind}: ${Object.keys(table).length} built, ${Object.keys(merged).length} in all`);
}
save(path.join(lib, "content/names-de-srd.json"), `${JSON.stringify(names(), null, 2)}\n`);
for (const line of warnings) console.warn(line);
process.exit(stale ? 1 : 0);
