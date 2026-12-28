// German for an item a storyteller named in English around a known one:
// "Silvered Dagger", "Scroll of Fireball", "Iron Key", "Torches". The name
// tables carry the items themselves; this reads the wording put around them.
// Every form keeps the base in front and its addition in brackets, as the
// German book lists them ("Seil, Hanf"), which needs no gender agreement. A
// name whose base no table carries has no form here and stays as it is.

const ADDED: Record<string, string> = {
  silvered: "versilbert", gilded: "vergoldet", masterwork: "Meisterarbeit", ornate: "verziert", engraved: "graviert",
  carved: "geschnitzt", jeweled: "juwelenbesetzt", enchanted: "verzaubert", magical: "magisch", magic: "magisch",
  cursed: "verflucht", poisoned: "vergiftet", rusty: "rostig", rusted: "rostig", broken: "zerbrochen", cracked: "rissig",
  tarnished: "angelaufen", torn: "zerrissen", tattered: "zerschlissen", worn: "abgenutzt", old: "alt", ancient: "uralt",
  bloody: "blutig", bloodstained: "blutbefleckt", burnt: "verbrannt", dirty: "schmutzig", empty: "leer", sealed: "versiegelt",
  small: "klein", tiny: "winzig", large: "groß", heavy: "schwer", simple: "einfach", plain: "schlicht", strange: "seltsam",
  mysterious: "geheimnisvoll", stolen: "gestohlen", forged: "gefälscht", fake: "gefälscht",
  iron: "Eisen", steel: "Stahl", silver: "Silber", gold: "Gold", golden: "golden", copper: "Kupfer", bronze: "Bronze",
  brass: "Messing", platinum: "Platin", wooden: "Holz", wood: "Holz", stone: "Stein", bone: "Knochen", ivory: "Elfenbein",
  glass: "Glas", crystal: "Kristall", leather: "Leder", velvet: "Samt", silk: "Seide", wool: "Wolle", woolen: "Wolle",
  mithral: "Mithral", adamantine: "Adamant", obsidian: "Obsidian", jade: "Jade",
  black: "schwarz", white: "weiß", red: "rot", blue: "blau", green: "grün", purple: "violett", grey: "grau", gray: "grau", brown: "braun",
};

const HOLDERS: Record<string, string> = {
  vial: "Phiole", flask: "Flasche", bottle: "Flasche", pouch: "Beutel", bag: "Beutel", sack: "Sack", box: "Schachtel",
  bundle: "Bündel", jar: "Glas", barrel: "Fass", keg: "Fass", pair: "Paar", set: "Satz", case: "Kasten", quiver: "Köcher",
};

const UNITS: Array<[RegExp, string]> = [
  [/\bdays?\b/gi, "Tage"], [/\b(?:feet|foot|ft\.?)(?![a-z])/gi, "Fuß"], [/\bpieces?\b/gi, "Stück"], [/\bsheets?\b/gi, "Blatt"],
  [/\bgp\b/gi, "GM"], [/\bsp\b/gi, "SM"], [/\bcp\b/gi, "KM"], [/\bdoses?\b/gi, "Dosen"], [/\bcharges?\b/gi, "Ladungen"],
  [/\bbag of\b/gi, "Beutel mit"], [/\bflask\b/gi, "Flasche"], [/\bvial\b/gi, "Phiole"],
];

export type ItemLookups = {
  // Each answers null for a name its tables do not carry.
  item: (name: string) => string | null;
  spell: (name: string) => string | null;
  // The enchantments a weapon or armor is named after ("Flame Tongue").
  magic: (name: string) => string | null;
  base: (name: string) => string | null;
};

const noted = (base: string, note: string) => `${base} (${note})`;

export function germanItemForm(name: string, find: ItemLookups): string | null {
  const text = name.trim();
  const scroll = /^(?:spell )?scroll(?: of |: | \()(.+?)\)?$/i.exec(text);
  const spell = scroll && find.spell(scroll[1]);
  if (spell) {
    return noted("Zauberschriftrolle", spell);
  }
  const bracketed = /^(.+?)\s*\(([^()]+)\)$/.exec(text);
  if (bracketed) {
    const base = part(bracketed[1], find);
    const note = UNITS.reduce((line, [unit, german]) => line.replace(unit, german), bracketed[2]);
    return base ? noted(base, find.item(bracketed[2]) ?? ADDED[bracketed[2].toLowerCase()] ?? note) : null;
  }
  return part(text, find);
}

// One name without brackets: the wording taken off a side at a time, and
// only ever around a base the tables carry.
function part(name: string, find: ItemLookups): string | null {
  const known = find.item(name) ?? singular(name).map(find.item).find(Boolean);
  if (known) {
    return known;
  }
  const armor = /^(.+) armou?r$/i.exec(name);
  const worn = armor && find.base(armor[1]);
  if (worn) {
    return worn;
  }
  const words = name.split(/\s+/);
  for (let at = words.length - 1; at > 0; at -= 1) {
    const magic = find.magic(words.slice(0, at).join(" "));
    const base = magic && find.base(words.slice(at).join(" "));
    if (magic && base) {
      return noted(base, magic);
    }
  }
  const held = /^(\w+) of (.+)$/i.exec(name);
  const holder = held && HOLDERS[held[1].toLowerCase().replace(/s$/, "")];
  if (held && holder) {
    const inside = part(held[2], find);
    return inside ? noted(inside, holder) : null;
  }
  const added = ADDED[words[0].toLowerCase()];
  if (added && words.length > 1) {
    const base = find.item(words.slice(1).join(" ")) ?? singular(words.slice(1).join(" ")).map(find.item).find(Boolean);
    return base ? noted(base, added) : null;
  }
  return null;
}

// "Torches" and "Daggers" are rows named in the singular.
function singular(name: string): string[] {
  return /s$/i.test(name) && !/ss$/i.test(name) ? [name.replace(/s$/i, ""), name.replace(/es$/i, ""), name.replace(/ies$/i, "y")] : [];
}
