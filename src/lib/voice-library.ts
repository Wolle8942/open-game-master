import type { CreatureKind } from "./creature-kind-logic.ts";
import { textKey } from "./language/text-logic.ts";
import type { TableLanguage } from "./schemas/game-settings-options.ts";
import type { VoiceGender } from "./tts-cast.ts";

// Voices of ElevenLabs' public library, for casting characters at a table
// that plays in German. A server lists only ElevenLabs' stock voices, which
// are English speakers and say nothing of who they suit, but it takes any
// library voice by its id. So the ones worth casting are named here, with
// what a character is matched against: gender, age and manner.
//
// Chosen in December 2026 by use: `rank` is the voice's place among the
// library's 1,200 German voices by characters read in the last year, as
// listed at json2video.com/ai-voices/elevenlabs/voices/<id>/. From each
// gender and age the most used were taken, one per manner before a second of
// the same, without the voices made for advertising, hold lines and lessons.
// Few stern, eerie or rough voices rank high, so those reach further down.
//
// To add one, append a line. A voice the server no longer has needs no
// change here: another stands in for it (standInVoices). Pure.

export type VoiceAge = "young" | "middle" | "old";
export type VoiceTone = "warm" | "calm" | "stern" | "noble" | "rough" | "eerie" | "lively";

export type LibraryVoice = {
  id: string;
  name: string;
  language: TableLanguage;
  // "" for a creature's that is neither.
  gender: VoiceGender;
  age: VoiceAge;
  tone: VoiceTone;
  // How it sounds, for the picker, in the voice's own language.
  note: string;
  rank: number;
  // Kept for whoever tells the story, never cast as a character.
  narrator?: true;
  // The creatures this voice was made for, or suits.
  kinds?: readonly CreatureKind[];
  // Made for them alone: no person is cast with it.
  creature?: true;
  // The speaker's own language where it is not the table's. The voice reads
  // any language, with an accent; `rank` is then its place in that language.
  accent?: "english";
};

type Row = [id: string, name: string, tone: VoiceTone, note: string, rank: number, narrator?: true];

const german = (gender: "f" | "m", age: VoiceAge, rows: Row[]): LibraryVoice[] =>
  rows.map(([id, name, tone, note, rank, narrator]) => ({ id, name, language: "german", gender, age, tone, note, rank, ...(narrator ? { narrator } : {}) }));

// Voices of creatures, found by searching the library for each kind. Few are
// German, so English ones of the same use fill in: an ogre may have an accent.
const creature = (id: string, name: string, gender: "f" | "m" | "", tone: VoiceTone, kinds: CreatureKind[], note: string, rank: number, accent?: "english"): LibraryVoice => ({
  id,
  name,
  language: "german",
  gender,
  age: "middle",
  tone,
  note,
  rank,
  kinds,
  creature: true,
  ...(accent ? { accent } : {}),
});

const CREATURES: readonly LibraryVoice[] = [
  creature("j9qIyycr9PcZ7d4yj21f", "Grimble", "", "eerie", ["goblin"], "zappelig und hinterhältig", 497),
  creature("Z7RrOqZFTyLpIlzCgfsp", "Toby", "m", "lively", ["goblin"], "hoher, kleiner Goblin", 1498, "english"),
  creature("kWMPlWxejKeWQl1yXPc7", "Tibble Tink", "m", "lively", ["goblin", "fey"], "schrullig und flink", 845),
  creature("Vs5CmVCVJwW4odQS2pVf", "Branok", "m", "rough", ["brute", "fiend"], "wuchtig und böse", 1655, "english"),
  creature("wXvR48IpOq9HACltTmt7", "Dante", "m", "rough", ["brute"], "knurrendes Ungeheuer", 2292, "english"),
  creature("QzD8JR9v8A4kqCDL8XD4", "Gorex", "m", "rough", ["brute"], "bösartig und hungrig", 2758, "english"),
  creature("507tTFX0IPtqFzGd1CAL", "Rusty Malone", "m", "rough", ["brute"], "tief, kratzig, brummend", 2598, "english"),
  creature("cPoqAvGWCPfCfyPMwe4z", "Victor (uralt)", "m", "eerie", ["dragon", "fiend"], "sehr tief, uralt und bösartig", 346, "english"),
  creature("HAvvFKatz0uu0Fv55Riy", "Matthew Schmitz", "m", "noble", ["dragon"], "uralter, weiser Drache", 1158, "english"),
  creature("sssn4wp3AspuK2kvy3Ym", "Vivien", "f", "eerie", ["dragon", "fey"], "geheimnisvolle Hexe oder Drachin", 2329, "english"),
  creature("xWY1l40tqoiPeKEuBpJV", "Viktor", "m", "eerie", ["fiend"], "böse und hinterlistig", 557),
  creature("VvmLPzhPQHSqLOL9D1R7", "Tyrax", "m", "eerie", ["fiend"], "spöttisch und gefährlich", 559),
  creature("Qbw4VpyUrHEG7NigKzty", "Kristen", "f", "eerie", ["fiend", "undead"], "eiskalte Königin", 1615, "english"),
  creature("AocjYzHzWRalprWmBG9m", "Greg", "m", "eerie", ["undead", "ghost"], "geisterhaft und kratzig", 2735, "english"),
  creature("xYWUvKNK6zWCgsdAK7Wi", "Matthew Schmitz (zischend)", "m", "eerie", ["serpent", "undead"], "zischend und finster", 2123, "english"),
  creature("AVYJxaX5Uon5HKPfdVo9", "Lumi", "", "lively", ["fey"], "winzig und süß", 511),
  creature("DDpANZ8PLYsm2RvgHVlV", "Dibsy", "", "lively", ["fey"], "frech und kindlich", 606),
  creature("ee2pDOfqzj2pBerZvUCH", "Rocco", "", "calm", ["construct"], "mechanisch, blechern", 555),
  creature("LAVBpjk22aEukDt0B9AD", "Dieter", "m", "stern", ["construct"], "streng und roboterhaft", 396),
];

// People's voices that suit a creature as well.
const ALSO: Record<string, readonly CreatureKind[]> = {
  Lx8FLpMdqPr5gyGNDtNf: ["ghost", "undead"],
  "18X2yBovneA0q06wd8E9": ["ghost", "undead"],
  t7VaN65ClS2VrEUwk1nR: ["fiend", "serpent"],
  cwXXmRbp4lGQdqLfbcKH: ["ghost", "undead"],
  "2HmIg4yvRgcH2ZDgiwGz": ["brute", "construct"],
  lJsTszeSyrYhIQNECkbn: ["goblin"],
};

const PEOPLE: readonly LibraryVoice[] = [
  ...german("m", "old", [
    ["5KvpaGteYkNayiswuX2h", "Helmut", "rough", "markant und tief", 37],
    ["oae6GCCzwoEbfc5FHdEu", "William", "calm", "beruhigend", 45],
    ["87AwpS6yC86wa2WglbsK", "Michael Danisch", "noble", "tief und würdevoll", 68],
    ["8TMmdpPgqHKvDOGYP2lN", "Gregory Grumble", "warm", "gemütlicher Brummbär", 104],
    ["nZpMT2RjIpaat0IaA7Sd", "Everett", "warm", "tröstend und weise", 114],
    ["R3XXDwKMU2YHwBcuYUH3", "Opa Johann", "warm", "sanfter Großvater", 154],
    ["Lx8FLpMdqPr5gyGNDtNf", "Mortimer", "eerie", "leise und geheimnisvoll", 163],
    ["2HmIg4yvRgcH2ZDgiwGz", "Elderbark", "rough", "sehr tief, knorrig", 206],
    ["VHYWoxffK1pFlM1dtRb0", "Thomas", "noble", "warmer Bariton", 212],
    ["ekJ0doQ5Wa25P7W5HCj7", "Lucius", "stern", "tief und dramatisch", 230],
    ["LRpNiUBlcqgIsKUzcrlN", "Georg", "lively", "heiser und komisch", 249],
    ["BDqe1qZiwPi7xspRxTgh", "Roderich", "rough", "grob und skrupellos", 284],
  ]),
  ...german("m", "middle", [
    ["iMHt6G42evkXunaDU065", "Stefan", "warm", "warm, für den Erzähler", 39, true],
    ["bAFkvitDGeDMmqo9gJzO", "Niander Wallace", "stern", "reif und tief", 13],
    ["kkJxCnlRCckmfFvzDW5Q", "Alexander", "noble", "tief, wie im Fernsehen", 15],
    ["re2r5d74PqDzicySNW0I", "Leon Stern", "noble", "voll und tief", 17],
    ["JiW03c2Gt43XNUQAumRP", "Helmut Stieglbauer", "calm", "tief und dynamisch", 18],
    ["Fghah4fztZORbiKfIGAs", "Thomas Schendel", "stern", "gebieterisch und ruhig", 21],
    ["Ay1WwRHxUsu3hEeAp8JZ", "Anton", "stern", "förmlich und kräftig", 26],
    ["elrPOnQZaau5IoISMrJe", "Clemens", "calm", "reif und fesselnd", 30],
    ["NBqeXKdZHweef6y0B67V", "Christian", "warm", "warm und einnehmend", 38],
    ["sx7WD8TJIOrk5RQOptDH", "Tristan Medersburg", "warm", "vertrauenswürdig", 41],
    ["ML23UVoFL5mI6APbRAeR", "Robert Ranger", "lively", "lässiger Geschichtenerzähler", 46],
    ["czb8zR3V35utWZxvKd9a", "Leo Liest", "rough", "dunkel und rauchig", 64],
    ["cCwaxHZZF7rVaQK2aOys", "Mark", "stern", "selbstbewusst und tief", 96],
    ["NV8D9kv4W21bIe2GkOiE", "Samuel", "calm", "kraftvoll und ruhig", 130],
    ["DQ4rTqXxHr077oQgsA9D", "DiMario", "lively", "energiegeladen", 150],
    ["Gng1FdSGZlhs6jKgzAxL", "Jack Marlowe", "rough", "langsam und rau", 167],
    ["CVcPLXStXPeDxhrSflDZ", "Jantosch", "lively", "charmanter Charakterkopf", 178],
    ["vflhOcwDlonnVFj3wJqz", "Sam", "eerie", "finster und gruselig", 193],
    ["18X2yBovneA0q06wd8E9", "Vincent Crowe", "eerie", "dunkel und beklemmend", 254],
    ["89gcX1AeMGgcsN8ypHLu", "Rupert", "noble", "korrekter Butler", 320],
    ["gpfkPsCDQR1A1crX3dah", "Smoky Sam", "eerie", "kaltblütiger Schurke", 358],
    ["eokb0hhuVX3JuAiUKucB", "Schorsch", "rough", "urig, leicht schwäbisch", 363],
  ]),
  ...german("m", "young", [
    ["lx8LAX2EUAKftVz0Dk5z", "Juan", "calm", "verständnisvoll und ernst", 27],
    ["J5U94vRbS9drxnawJcoc", "Gruber", "calm", "klar und bescheiden", 29],
    ["IeQubAjK1ujbppIdhJw4", "Markus", "warm", "jung und natürlich", 138],
    ["SfAtBxtKeIJ5PJmhPaty", "Chris Beck", "lively", "witzig und hell", 151],
    ["K5ZVtkkBnuPY6YqXs70E", "Simon", "warm", "bodenständig", 160],
    ["tZPwJezAhAZUGGBZDmR0", "Simon (tief)", "stern", "tief und stark", 194],
    ["iCEMyUhOwgAy0egMANye", "Torsten", "eerie", "heiser und seltsam", 205],
    ["0hXkJOH6Cggw6YuRvaXL", "Martin Jung", "lively", "amüsant und weich", 306],
    ["JSV4pJFuHRMCWZTxkpoQ", "Snorre", "lively", "nervös und verschroben", 438],
  ]),
  ...german("f", "young", [
    ["z0gdR3nhVl1Ig2kiEigL", "Luisa", "calm", "sicher und geduldig", 14],
    ["rAmra0SCIYOxYmRNDSm3", "Lana Weiss", "warm", "sanft und lieblich", 24],
    ["dCnu06FiOZma2KVNUoPZ", "Mila", "stern", "selbstbewusst, mit eigener Meinung", 28],
    ["NE7AIW5DoJ7lUosXV2KR", "Ela", "lively", "fröhlich", 36],
    ["ghgFyr7gmpr57xyTgX9q", "Emilia", "warm", "jung und charmant", 42],
    ["3BJlzlfZWFVNGCc1ha9m", "Alice", "lively", "jung und lebhaft", 61],
    ["h8PCn0HukMaFj1sJwcjY", "Elena", "calm", "junge Erzählstimme", 143],
    ["VD1if7jDVYtAKs4P0FIY", "Milly Maple", "lively", "hell und aufgeweckt", 157],
    ["xLCJR8xcZX2YjImGFyGw", "Skittle Bee", "lively", "aufgeregt und neugierig", 263],
  ]),
  ...german("f", "middle", [
    ["K75lPKuh15SyVhQC1LrE", "Carola", "stern", "scharf und klar", 2],
    ["uvysWDLbKpA4XvpD3GI6", "Leonie", "calm", "klar und fesselnd", 8],
    ["zKHQdbB8oaQ7roNTiDTK", "Laura", "stern", "bestimmt", 9],
    ["ViKqgJNeCiWZlYgHiAOO", "Annika", "calm", "ruhig und angenehm", 10],
    ["cqPdIo76zSHFDcSZpFov", "Sabrina", "warm", "echt und einnehmend", 52],
    ["FOfJ2PMgU6HOGbNYnzto", "Amira", "stern", "gefühlvoll und ernst", 98],
    ["E13qNLHLLuVPKQvesCoy", "Clara", "warm", "warm und ruhig", 124],
    ["oNs4CSS4LR7hEoEykuS5", "Rebecca Green", "noble", "ruhig und gewählt", 137],
    ["5Aahq892EEb6MdNwMM3p", "Laura (kühl)", "eerie", "einschüchternd und verträumt", 141],
    ["CoFoB7a7PXA8RBsMHbua", "Berta Berlin", "rough", "frech und geerdet", 155],
    ["NVSsZwbSE09CUqFt7WmS", "Kerstin", "lively", "nett und lebhaft", 188],
    ["2aL479c8D3QMIPExj0tw", "Selena", "noble", "tief und charismatisch", 244],
    ["28LWddKi67H2YN9L2PvK", "Lady", "noble", "vornehm und exzentrisch", 402],
    ["t7VaN65ClS2VrEUwk1nR", "Lilith Nightfall", "eerie", "tief und mysteriös", 459],
    ["cwXXmRbp4lGQdqLfbcKH", "Absintha", "eerie", "dunkel und mystisch", 465],
    ["iJoeYUpAnk7y7qkEzmNU", "Petra", "lively", "laut und komisch", 505],
  ]),
  ...german("f", "old", [
    ["p2Wol3C7j3rHbfOrbL18", "Lisa", "warm", "lieb und gefühlvoll", 149],
    ["nztoarMvjgs3c0c5DINJ", "Oma Elisabeth", "warm", "gemütliche Großmutter", 337],
    ["6BJSwM3QRbAChpMT6OLF", "Irene", "noble", "weise und sicher", 357],
    ["lJsTszeSyrYhIQNECkbn", "Noergel", "eerie", "seltsam und brummig", 360],
    ["9VojQrRhoFFUbqyNRsxF", "Kathy Calm", "rough", "rau und tief", 429],
  ]),
];

export const VOICE_LIBRARY: readonly LibraryVoice[] = [...PEOPLE.map((voice) => (ALSO[voice.id] ? { ...voice, kinds: ALSO[voice.id] } : voice)), ...CREATURES];

const BY_ID = new Map(VOICE_LIBRARY.map((voice) => [voice.id, voice]));

export function libraryVoice(id: string): LibraryVoice | undefined {
  return BY_ID.get(id);
}

const AGE_WORDS: Record<VoiceAge, string> = { young: "jung", middle: "mittleres Alter", old: "alt" };

// The picker's line for a library voice, by which a person tells it from the
// stock names: "Lucius (Mann, alt: tief und dramatisch)".
export function libraryLabel(voice: LibraryVoice): string {
  const who = voice.creature ? "Kreatur" : `${voice.gender === "f" ? "Frau" : "Mann"}, ${AGE_WORDS[voice.age]}`;
  return `${voice.name} (${who}: ${voice.note}${voice.accent ? ", englischer Akzent" : ""})`;
}

// ---- what a character's description asks of a voice ----

export type VoiceHints = { age: VoiceAge | ""; tone: VoiceTone | "" };

// German and English only: the library speaks German, and descriptions at a
// German table are in German or came with an English adventure. Whole words,
// so "rau" is not found in "Raum". A miss costs nothing but the hint.
const word = (stems: string) => new RegExp(`(?<!\\p{L})(?:${stems})(?!\\p{L})`, "iu");
const END = "(?:e[rnms]?)?";

const YEARS = /(?<!\d)(\d{1,3})[\s-]*(?:jahre|jährig|years?)/iu;
// An old scar or an old friend is not an old person.
const NOT_A_PERSON = "(?!\\s+(?:narbe|wunde|freund|bekannt|schuld|rechnung|geschicht|lied|friend|scar|wound|grudge|debt|song|stor))";
const OLD = word(`(?:alt${END}|old)${NOT_A_PERSON}|älter${END}|uralt${END}|betagt${END}|ergraut${END}|(?:grau|weiß)haarig${END}|runzlig${END}|greis\\p{L}*|großmutter|großvater|oma|opa|elderly|aged|ancient|wizened|grizzled|gr[ae]y-haired|grandmother|grandfather`);
const YOUNG = word(`jung${END}|jünger${END}|jugendlich${END}|halbwüchsig${END}|mädchen|bursche|lehrling|teenager|young|youthful|teenaged?|boy|girl|lad|apprentice`);

const TONES: Array<[VoiceTone, RegExp]> = [
  ["eerie", word(`unheimlich${END}|gruselig${END}|schaurig${END}|finster${END}|finstre[rnms]?|düster${END}|düstre[rnms]?|geheimnisvoll${END}|mysteriös${END}|bleich${END}|hexe|nekromant(?:in)?|kultist(?:in)?|eerie|creepy|sinister|mysterious|haunting|pale|witch|necromancer|cultist`)],
  ["rough", word(`rau${END}|rauh${END}|grob${END}|mürrisch${END}|grimmig${END}|ruppig${END}|brutal${END}|vernarbt${END}|söldner(?:in)?|bandit(?:in)?|räuber(?:in)?|schläger|schmied(?:in)?|gruff|rough|grim|surly|brutish|scarred|mercenary|thug|blacksmith`)],
  ["noble", word(`adlig${END}|adelig${END}|vornehm${END}|elegant${END}|höflich${END}|arrogant${END}|hochnäsig${END}|graf|gräfin|baron(?:in)?|herzog(?:in)?|lord|lady|butler|noble(?:man|woman)?|aristocrat(?:ic)?|haughty|polite`)],
  ["stern", word(`streng${END}|ernst${END}|kühl${END}|kalt${END}|unnachgiebig${END}|hauptmann|hauptfrau|offizier(?:in)?|stern|strict|cold|captain|commander|officer`)],
  ["lively", word(`fröhlich${END}|lustig${END}|frech${END}|quirlig${END}|nervös${END}|aufgeregt${END}|geschwätzig${END}|gesprächig${END}|bard(?:e|in)|cheerful|funny|cheeky|nervous|talkative|jolly|energetic|bard`)],
  ["warm", word(`freundlich${END}|herzlich${END}|gütig${END}|liebevoll${END}|sanft${END}|warmherzig${END}|friendly|kind|kindly|gentle|warm|motherly`)],
  ["calm", word(`ruhig${END}|gelassen${END}|weise[rnms]?|gelehrt${END}|calm|quiet|soft-spoken|wise|scholar(?:ly)?`)],
];

// How old someone is and how they come across, by their description's own
// words: the first of each it uses. "" where it says nothing.
export function voiceHints(description: string): VoiceHints {
  const years = Number(YEARS.exec(description)?.[1] ?? NaN);
  const age = years >= 60 ? "old" : years <= 25 ? "young" : years > 25 ? "middle" : OLD.test(description) ? "old" : YOUNG.test(description) ? "young" : "";
  let tone: VoiceTone | "" = "";
  let first = Infinity;
  for (const [candidate, pattern] of TONES) {
    const at = description.search(pattern);
    if (at !== -1 && at < first) {
      tone = candidate;
      first = at;
    }
  }
  return { age, tone };
}

// ---- casting ----

// A name as a number, the same every time.
export function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  }
  return value >>> 0;
}

// The library's voices for a table's characters: its language's, without the
// one that narrates or is kept for narrating. Empty for a language the
// library has none for.
export function libraryPool(language: TableLanguage | undefined, narratorVoice: string): LibraryVoice[] {
  return VOICE_LIBRARY.filter((voice) => voice.language === language && !voice.narrator && voice.id !== narratorVoice);
}

export type LibrarySpeaker = { name: string; gender: VoiceGender; monster?: boolean; kind?: CreatureKind | "" } & VoiceHints;

// One library voice for one speaker, narrowed step by step and never to
// nothing: their gender, then the voices fewest at the table have, then their
// age, then their manner. A person of no stated age is no child and no
// grandparent; a monster of no stated manner growls. Their name decides among
// equals, so the same speaker is always cast the same way. "" from no pool.
export function pickLibraryVoice(speaker: LibrarySpeaker, pool: readonly LibraryVoice[], taken: readonly string[]): string {
  const narrowed = (from: readonly LibraryVoice[], keep: (voice: LibraryVoice) => boolean) => {
    const kept = from.filter(keep);
    return kept.length ? kept : from;
  };
  const uses = (voice: LibraryVoice) => taken.filter((id) => id === voice.id).length;
  const kind = speaker.kind;
  const made = kind ? pool.filter((voice) => voice.kinds?.includes(kind)) : [];
  if (made.length) {
    // A creature sounds like its kind before anything else, and a second
    // goblin may well sound like the first.
    const suited = narrowed(made, (voice) => !speaker.gender || !voice.gender || voice.gender === speaker.gender);
    const least = Math.min(...suited.map(uses));
    const free = suited.filter((voice) => uses(voice) === least);
    return free[hash(textKey(speaker.name)) % free.length].id;
  }
  const people = pool.filter((voice) => !voice.creature);
  let from = narrowed(people, (voice) => !speaker.gender || voice.gender === speaker.gender);
  const fewest = Math.min(...from.map(uses));
  from = narrowed(from, (voice) => uses(voice) === fewest);
  const age = speaker.age || (speaker.monster ? "" : "middle");
  from = narrowed(from, (voice) => !age || voice.age === age);
  from = narrowed(from, (voice) => (speaker.tone ? voice.tone === speaker.tone : !speaker.monster || voice.tone === "rough" || voice.tone === "eerie"));
  return from.length ? from[hash(textKey(speaker.name)) % from.length].id : "";
}

// Who reads for a voice the server will not use (one its owner took out of
// the library, or a stock voice past its end), best first: two library voices
// like it, with the server's default between them. A voice nothing is known
// about goes to the default first. Never a voice in `refused`.
export function standInVoices(voice: string, gender: VoiceGender, defaultVoice: string, refused: (id: string) => boolean): string[] {
  const lost = libraryVoice(voice);
  const wanted = lost?.gender ?? gender;
  const alike = VOICE_LIBRARY.filter((entry) => !entry.narrator && Boolean(entry.creature) === Boolean(lost?.creature) && entry.id !== voice && !refused(entry.id) && (!wanted || entry.gender === wanted))
    .map((entry) => ({ id: entry.id, rank: entry.rank, off: lost ? (entry.age === lost.age ? 0 : 2) + (entry.tone === lost.tone ? 0 : 1) + (lost.creature && !entry.kinds?.some((kind) => lost.kinds?.includes(kind)) ? 4 : 0) : 0 }))
    .sort((a, b) => a.off - b.off || a.rank - b.rank)
    .map((entry) => entry.id);
  const usual = defaultVoice && defaultVoice !== voice && !refused(defaultVoice) ? [defaultVoice] : [];
  const order = lost ? [...alike.slice(0, 1), ...usual, ...alike.slice(1, 2)] : [...usual, ...alike.slice(0, 2)];
  return [...new Set(order)];
}
