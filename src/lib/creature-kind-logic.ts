// What sort of creature a name says someone is, for casting a voice that
// growls for an ogre and hisses for a snake (src/lib/voice-library.ts). Read
// from a monster's name or an NPC's race and role, in German and English, the
// way voiceHints reads a description: whole words, a German compound by the
// noun it ends on ("Feuerriese"). "" for people and for anything not here,
// who are cast by age and manner. Pure.

export const CREATURE_KINDS = ["goblin", "brute", "dragon", "fiend", "undead", "ghost", "fey", "serpent", "construct"] as const;
export type CreatureKind = (typeof CREATURE_KINDS)[number];

const ending = (nouns: string) => `(?<!\\p{L})\\p{L}*(?:${nouns})`;
const whole = (nouns: string) => `(?<!\\p{L})(?:${nouns})`;
const pattern = (...parts: string[]) => new RegExp(`(?:${parts.join("|")})(?!\\p{L})`, "iu");

// In the order they are asked: a hobgoblin is no goblin, a banshee ("Todesfee")
// no fairy, and a bone golem no skeleton.
const KINDS: Array<[CreatureKind, RegExp]> = [
  ["construct", pattern(ending("golems?|konstrukte?|homunkulus"), whole("constructs?|animated|automaton|belebte[rsn]?"))],
  ["ghost", pattern(ending("geist(?:er)?|gespenst(?:er)?|todesfee|phantome?"), whole("ghosts?|spectres?|specters?|banshees?|wraiths?|poltergeist|shadow|schatten"))],
  // "Giant" alone or last is a giant; a giant rat is a rat.
  ["brute", pattern(ending("hobgoblins?|oger|ogre|trolle?|riesen?|minotaur(?:us|en|s)?|grottenschrate?|zyklop(?:en)?"), whole("(?:halb)?orks?|(?:half-)?orcs?|bugbears?|ettins?|cyclops|gnolls?|giant(?!\\s+\\p{L})"))],
  ["goblin", pattern(ending("goblins?|kobolde?"), whole("imps?|quasits?|mephits?|boggles?|gremlins?"))],
  ["dragon", pattern(ending("drachen?|dragons?"), whole("wyrms?|wyrmling"))],
  ["fiend", pattern(ending("dämon(?:en|in)?|teufel|unhold"), whole("demons?|devils?|fiends?|balors?|succubus|sukkubus|incubus"))],
  ["undead", pattern(ending("skelette?|zombies?|vampire?s?|ghule?|leichnam|mumien?"), whole("skeletons?|ghouls?|lich(?:es)?|mummy|wights?|revenants?|undead|untote[rn]?"))],
  ["fey", pattern(whole("feen?|pixies?|sprites?|fairy|fairies|irrlicht(?:er)?|will-o'-wisp|dryaden?|dryads?"))],
  ["serpent", pattern(ending("schlangen?"), whole("nagas?|yuan-ti|echsenmensch(?:en)?|lizardfolk|medusas?|snakes?|serpents?"))],
];

export function creatureKind(text: string): CreatureKind | "" {
  return KINDS.find(([, named]) => named.test(text))?.[0] ?? "";
}
