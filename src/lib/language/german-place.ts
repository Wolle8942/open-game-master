// Where somebody is, in German: "im Keller des Eulen-Anwesens". A
// place is on record by its bare name, and a German sentence needs the
// gender of its noun, so "in {place}" read "in Keller des ..." on the screen
// and would be read aloud that way (scene-bridge-logic.ts). The gender comes
// from the nouns places are made of; a name with none of them says so by
// null, and the sentence is built without it. Pure.

import { textKey, words } from "@/lib/language/text-logic";

// The place's own words, by how one is there. A compound goes by its last
// part, so "Weinkeller" is a Keller.
const NOUNS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["im", [
    "keller", "saal", "raum", "turm", "wald", "hain", "hof", "garten", "park", "tempel", "schrein", "stall", "laden", "palast", "hafen", "tunnel", "gang", "flur", "schacht", "sumpf", "speicher", "kerker", "thronsaal", "salon", "korridor", "innenhof", "steinbruch", "untergrund", "wagen", "friedhof", "dschungel", "bau",
    "haus", "anwesen", "gewölbe", "zimmer", "lager", "dorf", "schloss", "kloster", "gasthaus", "wirtshaus", "labor", "versteck", "gebäude", "gemach", "archiv", "büro", "kontor", "badehaus", "viertel", "tal", "gebirge", "grab", "grabmal", "theater", "geschäft", "foyer", "atelier", "treppenhaus", "erdgeschoss", "obergeschoss", "untergeschoss", "dachgeschoss", "hinterzimmer", "nebenzimmer", "heiligtum", "gefängnis", "verlies", "portal", "gehöft", "moor", "zelt", "boot", "museum",
  ]],
  ["in der", [
    "taverne", "schenke", "schankstube", "stube", "küche", "kammer", "halle", "höhle", "gasse", "straße", "allee", "stadt", "burg", "festung", "ruine", "krypta", "gruft", "kanalisation", "kapelle", "kirche", "kathedrale", "bibliothek", "werkstatt", "schmiede", "mühle", "scheune", "hütte", "villa", "akademie", "zelle", "grotte", "mine", "schlucht", "wüste", "oase", "herberge", "kaserne", "wache", "arena", "bäckerei", "brauerei", "gilde", "apotheke", "unterstadt", "oberstadt", "altstadt", "zitadelle", "katakombe", "passage", "eingangshalle", "zuflucht",
  ]],
  ["auf dem", ["platz", "markt", "dach", "dachboden", "balkon", "schiff", "feld", "hügel", "deck", "turmdach", "gelände", "berg", "pass", "pfad", "weg"]],
  ["auf der", ["brücke", "insel", "lichtung", "wiese", "mauer", "terrasse", "galerie", "treppe", "ebene"]],
  ["am", ["tor", "ufer", "strand", "kai", "fluss", "see", "brunnen", "eingang", "pier", "stadttor"]],
  ["an der", ["küste", "kreuzung", "anlegestelle", "quelle", "klippe"]],
  ["in den", ["katakomben", "ruinen", "gassen", "höhlen", "gewölben", "minen", "bergen", "stollen", "gärten", "tunneln", "kellern"]],
  ["an den", ["docks", "klippen", "kais"]],
];

// The longest noun wins: a "Marktplatz" is a Platz, a "Dachboden" no Boden.
const BY_LENGTH = NOUNS.flatMap(([how, nouns]) => nouns.map((noun) => ({ how, noun: textKey(noun) }))).sort((a, b) => b.noun.length - a.noun.length);

// Towns are named with these ("Amburg", "Neustadt"), so a word that only ends
// on one says nothing.
const ALONE: ReadonlySet<string> = new Set(["burg", "berg", "dorf", "feld", "stadt", "see", "tal", "bau", "hain", "pass", "mine", "kai", "weg"]);

// What stands behind the noun is untouched only where it says whose or which.
const FOLLOWS = /^(?:de[rs]|von|vom|zu[rm]?|am|an|auf|im|in|bei[m]?|unter|hinter|über|mit|ohne)$/i;
const ARTICLE = /^(?:der|die|das)$/i;

// A word before the noun is let through as one that bends with it ("Der Alte
// Keller", "Alter Keller"), and is told by its ending. In the dative it ends
// on -en, whatever it was. An English "The" only looks like one.
const BENDS = /^(?!The$)\p{L}{2,}(?:e|er|es)$/u;

// Null where the name does not say its gender: a proper name, a tavern's
// sign, a place named in another language.
export function germanWhere(place: string): string | null {
  const parts = place.trim().split(/\s+/);
  const named = ARTICLE.test(parts[0]) ? parts.slice(1) : parts;
  for (const [at, part] of named.entries()) {
    const last = textKey(words(part).at(-1)?.split("-").at(-1) ?? "");
    const found = BY_LENGTH.find(({ noun }) => (ALONE.has(noun) ? last === noun : last.endsWith(noun)));
    const next = named[at + 1];
    // Two nouns in a row are a name of their own ("Keller Drei" stays one;
    // "Haus Morgenrot" is no "im Haus").
    if (found && (next === undefined || FOLLOWS.test(next) || /^[(„"»]/.test(next) || /[,:]$/.test(part))) {
      const before = named.slice(0, at);
      return before.every((word) => BENDS.test(word))
        ? [found.how, ...before.map((word) => word.replace(/(?:e|er|es)$/, "en")), ...named.slice(at)].join(" ")
        : null;
    }
    if (!BENDS.test(part)) {
      return null;
    }
  }
  return null;
}

// A German sentence with "in <place>" in it, said as a German would.
export function withGermanPlace(sentence: string, place: string): string {
  const where = germanWhere(place);
  if (!where) {
    return sentence;
  }
  return sentence.replace(`in ${place}`, () => where).replace(`In ${place}`, () => where.charAt(0).toUpperCase() + where.slice(1));
}
