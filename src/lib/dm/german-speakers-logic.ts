// Who says a line at a German table when the prose names nobody: "...", sagt
// der Priester; Die Wirtin beugt sich vor. "..."; "...", fragt sie. The
// transcript leaves such a line without a face on purpose (speech.ts), and
// the narrator read all of them, so a scene with two strangers in it was one
// voice throughout. Only the narration voices ask this (src/lib/tts.ts);
// nothing here is stored with a message or shown.
//
// It reads the passage from the top and keeps who has been mentioned. A role
// is a person when its noun is one people go by ("Priester", "Stadtwache"),
// a pronoun is whoever it can only mean. In doubt a line stays the
// narrator's. Pure.

import { germanSays } from "@/lib/dm/delivery-german-logic";
import { quotedLines, spokenKey, storedSpeaker, type Speaker, type SpokenLine } from "@/lib/dm/speech";
import { LEAD, nameAt, sentencesOf, speakerMatchers, written, type Reading } from "@/lib/dm/speech-prose";
import { genderMark, type GenderMark } from "@/lib/gender";
import { commonWords, namesPattern, textKey, words as wordsOf } from "@/lib/language/text-logic";

// Someone the table lists, with what they are ("Wirt"), so "der Wirt" is them
// once the story has named them.
export type KnownPerson = Speaker & { role?: string };

// Someone the prose tells apart: a listed person, or a stranger by role.
export type Heard = {
  // "" for a listed person, else what a stranger's voice is kept under.
  role: string;
  speaker: Speaker;
  // Which of "er", "sie" and "es" can mean them; "" when any may.
  pronoun: "er" | "sie" | "es" | "";
  gender: GenderMark;
  // The prose's words for a stranger, for casting by age and manner.
  description: string;
};

// What earlier passages leave behind: who each role is, who has been named,
// and who spoke in the last passage anybody spoke in.
export type SpeakerMemory = { roles: Map<string, Heard>; named: Set<string>; last: Heard[] };

export const newSpeakerMemory = (): SpeakerMemory => ({ roles: new Map(), named: new Set(), last: [] });

// Nouns a person goes by, a compound by its end ("Tempelpriester").
const MEN =
  "mann|kerl|bursche|knabe|herr|greis|vater|bruder|sohn|onkel|opa|großvater|könig|prinz|fürst|graf|baron|herzog|ritter|priester|kleriker|mönch|akolyth|novize|abt|bischof|paladin|druide|magier|zauberer|hexer|hexenmeister|nekromant|alchemist|gelehrte|schreiber|bibliothekar|wirt|schankwirt|kellner|koch|barde|spielmann|händler|kaufmann|krämer|schmied|bäcker|metzger|schneider|fischer|bauer|müller|kutscher|matrose|kapitän|seemann|hauptmann|offizier|leutnant|soldat|söldner|krieger|kämpfer|wächter|gardist|wachmann|torwächter|jäger|waldläufer|dieb|räuber|bandit|gauner|schläger|pirat|assassine|bettler|diener|knecht|butler|bote|lehrling|geselle|arzt|heiler|richter|magistrat|gast|spieler|gefangene|kultist|anführer|besitzer|verkäufer|zwerg|elf|halbelf|gnom|halbling|ork|halbork|tiefling|goblin|kobold|oger|troll|riese|drache|dämon|teufel|geist|vampir|zombie|golem|ghul|bürger|nachbar|meister|fremdling|betrunkene|trunkenbold|obdachlose|rekrut|knappe|herold|adept|scholar|stallbursche|junge";
const WOMEN =
  "frau|dame|greisin|mutter|schwester|tochter|tante|oma|großmutter|hexe|magd|schankmaid|maid|nonne|amme|zofe|gräfin|ärztin|bäuerin|köchin|äbtissin|fee|nymphe|dryade|medusa|harpyie|hure|dirne|lady";
// Grammar's gender, not the person's.
const EITHER_DIE = "wache|gestalt|person";
const NEUTER_GIRL = "mädchen|fräulein|weib|mütterchen";
const NEUTER = "kind|wesen|gespenst|skelett";
// Adjectives that stand for a person, by their article.
const BY_ARTICLE = "alte|fremde|unbekannte|vermummte|verhüllte|maskierte|verletzte|verwundete|jugendliche|adlige|adelige|geweihte|tote|untote|blonde|rothaarige|kleine|große|dicke|dünne|bärtige|ältere|jüngere|andere|erste|zweite|dritte";
const ends = (nouns: string) => new RegExp(`(?:${nouns})$`, "u");
const whole = (nouns: string) => new RegExp(`^(?:${nouns})$`, "u");
const MAN = ends(MEN);
const WOMAN = ends(WOMEN);
const DIE = ends(EITHER_DIE);
const GIRL = ends(NEUTER_GIRL);
const THING = ends(NEUTER);
const ADJECTIVE = whole(BY_ARTICLE);
// Words that end like a person and are none.
const NO_PERSON = /^(?:weingeist|zeitgeist|himbeergeist|kampfgeist|teamgeist)$|(?:kaffee|allee|armee)$/u;

// Which of two alike is meant: these make two people of one noun.
// "Ein älterer Mann" is only old; "der ältere Mann" is one of two.
const TELLS_APART = /^(?:erst|zweit|dritt|viert|ander)/u;
const COMPARES = /^(?:älter|jünger|größer|kleiner)/u;

type Noun = Pick<Heard, "pronoun" | "gender">;

// What a noun says of the person, "die Priester" and other plurals being
// nobody in particular. `article` is lower case, "" when there is none.
function personNoun(noun: string, article: string): Noun | null {
  const word = noun.toLowerCase().split("-").at(-1) ?? "";
  if (NO_PERSON.test(word)) {
    return null;
  }
  const feminine = /^(?:die|eine|einer|zur|der)$/;
  if (word.endsWith("in") && (MAN.test(word.slice(0, -2)) || MAN.test(`${word.slice(0, -2)}e`) || WOMAN.test(word))) {
    return feminine.test(article) ? { pronoun: "sie", gender: "f" } : null;
  }
  if (GIRL.test(word)) {
    return { pronoun: "", gender: "f" };
  }
  if (WOMAN.test(word)) {
    return feminine.test(article) ? { pronoun: "sie", gender: "f" } : null;
  }
  if (DIE.test(word)) {
    return feminine.test(article) ? { pronoun: "sie", gender: "" } : null;
  }
  if (THING.test(word)) {
    return { pronoun: "", gender: "" };
  }
  if (ADJECTIVE.test(word)) {
    return article === "der" || article === "ein" ? { pronoun: "er", gender: "m" } : article === "die" || article === "eine" ? { pronoun: "sie", gender: "f" } : null;
  }
  // "den Jungen", "dem Elfen": the noun's other cases.
  const bare = MAN.test(word) ? word : word.replace(/e?n$/u, "");
  if (MAN.test(bare) || MAN.test(`${bare}e`)) {
    if (/^(?:die|eine|einer|zur|das|des)$/.test(article)) {
      return null;
    }
    return bare === word || /^(?:den|dem|einen|einem|zum|beim|vom)$/.test(article) ? { pronoun: "er", gender: "m" } : null;
  }
  return null;
}

// "älterer" and "Alte" by the same letters.
const plain = (text: string) => text.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u");

type Role = Noun & { key: string; name: string; indefinite: boolean; description: string; end: number };

const ANY_ARTICLE = "der|die|das|ein|eine|den|dem|einen|einem|einer|zum|zur|beim|vom";
// Cased, for only the capital tells a noun; an article may open a sentence.
const ROLE = (articles: string) => `(${articles.replace(/\p{L}+/gu, (word) => `[${word[0]}${word[0].toUpperCase()}]${word.slice(1)}`)})\\s+((?:(?:sehr|etwas|recht)\\s+)?(?:\\p{Ll}+e[rnsm]?\\s+){0,3})(\\p{Lu}\\p{L}+(?:-\\p{Lu}\\p{L}+)*)`;
const SUBJECT_ROLE = new RegExp(`^${ROLE("der|die|das|ein|eine")}`, "u");
const MENTIONED_ROLE = new RegExp(`(?<!\\p{L})${ROLE(ANY_ARTICLE)}`, "gu");

function roleOf(match: RegExpExecArray | RegExpMatchArray, anyNoun = false): Role | null {
  const [whole, article, adjectives, noun] = match;
  const said = article.toLowerCase();
  // Whoever speaks is somebody, whatever they are called.
  const known = personNoun(noun, said) ?? (anyNoun && !WRITING.test(`das ${noun}`) && !/^(?:Stimme|Stimmen|Echo|Chor|Menge|Antwort|Frage)$/u.test(noun) && !/^die$/i.test(said) ? { pronoun: "" as const, gender: "" as const } : null);
  if (!known) {
    return null;
  }
  const apart = adjectives.trim().split(/\s+/).find((word) => TELLS_APART.test(word) || (!said.startsWith("ein") && COMPARES.test(word)))?.replace(/e[rnsm]?$/u, "") ?? "";
  // "dem Alten" and "der Alte" are one: only the ending differs.
  const name = known.gender === "m" && /^(?:den|dem|einen|einem|zum|beim|vom)$/.test(said) && !MAN.test(noun.toLowerCase()) ? noun.replace(/n$/u, "") : noun;
  return {
    ...known,
    key: textKey(`${apart} ${name} ${known.gender === "f" && ADJECTIVE.test(noun.toLowerCase()) ? "f" : ""}`.trim()),
    name: `${apart ? `${apart[0].toUpperCase()}${apart.slice(1)}e ` : ""}${name}`,
    indefinite: said.startsWith("ein"),
    description: `${adjectives.trim()} ${noun}`.trim(),
    end: whole.length,
  };
}

const PRONOUN = /^(er|sie|es)(?!\p{L})/iu;
// Its verb ends a plural "sie", and the polite "Sie".
const PLURAL_AFTER = /^\s+\p{Ll}+en(?!\p{L})/u;
// "seine Stimme", "ihre Augen": what a sentence says of someone's own.
// Cased, and its adjectives by their ending: "Ihr folgt Mara" is the table.
const POSSESSIVE = /^([Ss]ein|[Ii]hr)(?:e[rnsm]?)?\s+((?:\p{Ll}+e[rnsm]?\s+){0,2})(\p{Lu}\p{L}+)/u;
// What stands after "Maras": her hand, her brother, her knife.
const OWNED = /^\s+((?:\p{Ll}+e[rnsm]?\s+){0,2})(\p{Lu}\p{L}+)/u;
// Somebody's own body or bearing: a sentence about it is about them. One
// about their knife or their tavern need not be.
const BEARING =
  /(?:hand|hände|finger|faust|fäuste|griff|arme?|schultern?|kopf|haupt|gesicht|züge|miene|stirn|brauen?|augen?|blicke?|lider|lippen?|mund|mundwinkel|kiefer|kinn|zähne|zunge|nase|wangen?|ohren|haare?|körper|haltung|rücken|knie|herz|atem|stimme|ton|tonfall|worte?|antwort|lachen|lächeln|grinsen|flüstern|seufzen|nicken|zorn|wut|angst)$/u;
const PEOPLE = /(?:leute|gefolge|bande|truppe|mannschaft|familie|eltern|geschwister)$/u;

// "Männer", "Brüder", "Wachen": several people, who are nobody in particular.
function several(noun: string): boolean {
  const word = noun.toLowerCase();
  if (PEOPLE.test(word)) {
    return true;
  }
  const isPerson = (form: string) => [MAN, WOMAN, DIE, THING].some((nouns) => nouns.test(form));
  // The plural's ending off, and its umlaut: "männer", "mann".
  return ["", "e", "er", "n", "en", "nen"].some((ending) => word.endsWith(ending) && [word, plain(word)].some((form) => {
    const one = form.slice(0, form.length - ending.length);
    return one !== word && isPerson(one);
  }));
}

// What carries writing. "Den Schild" is a shield, "das Schild" a sign.
const WRITING =
  /(?<!\p{L})(?:(?:\p{Lu}\p{Ll}*)?(?:[Zz]ettel|[Bb]rief(?:e[ns]?|s|chen)?|[Ss]chrift(?:en|zug|züge|rolle|rollen)?|[Nn]otiz(?:en)?|[Tt]afel|[Pp]lakat(?:e[ns]?|s)?|[Aa]ushang|[Pp]ergament(?:s|e[ns]?)?|[Pp]apier(?:s|e[ns]?)?|[Ee]tikett|[Bb]anner|[Gg]ravur|[Rr]unen|[Bb]uchstaben|[Gg]ekritzel|[Gg]rabstein|[Pp]lakette|[Uu]rkunde|[Tt]agebuch|[Dd]epesche|[Bb]latt|\p{Ll}schild(?:er|ern)?)|(?:[Dd]as|[Dd]em|[Ee]in|[Ee]inem|[Aa]m|[Ii]m|[Vv]om|[Kk]ein)\s+(?:\p{Ll}+\s+){0,2}Schild|Schildern?)(?!\p{L})/u;
const WRITES =
  /(?<!\p{L})(?:(?:darauf|darin|darunter|darüber|daneben|dort|da)\s+(?:steht|stand)|(?:steht|stand)\s+(?:darauf|darin|darunter|darüber|daneben|dort|da)|(?:steht|stand)(?=\s*:?\s*$)|zu lesen|geschrieben|gekritzelt|(?:ein)?geritzt|(?:ein)?graviert|gepinselt|gemeißelt|lautete?|prangte?)(?!\p{L})/iu;
const WRITTEN_AFTER = /^\s*[,–—-]?\s*(?:(?:steht|stand|lautete?|prangte?|heißt es|hieß es)(?!\p{L})|(?:ist|war)\s[^.!?]*zu lesen)/u;
const isWriting = (sentence: string) => WRITING.test(sentence) || WRITES.test(sentence);
// "Mara hebt den Zettel und sagt:", "Pike liest den Brief vor:".
const isSaid = (sentence: string) => /(?<!\p{L})vor\s*:?\s*$/u.test(sentence) || wordsOf(sentence).some((word) => germanSays(word));

// Whether the words that lead into a quote hand over to something written:
// "ein Zettel, auf dem steht:", "das Schild „Zum Krug“". `who` is the person
// they are about, who may be saying it instead.
const leadsToWriting = (sentence: string, who: unknown) => /[:\p{L}\d]\s*$/u.test(sentence) && isWriting(sentence) && !(who && isSaid(sentence));

// "Dann nickt sie", "Mit dem Daumen prüft sie die Klinge": the person of
// a main clause that opens on something else, straight after its verb. Not
// after a preposition or in a side clause ("als warte sie", "für sie").
const AFTER_VERB = /(?<!\p{L})(\p{Ll}+)\s+(er|sie)(?!\p{L})/gu;
const NO_VERB =
  /^(?:als|wie|dass|ob|wenn|weil|während|bis|bevor|ehe|nachdem|seit|da|damit|obwohl|indem|sobald|solange|falls|und|oder|aber|denn|sondern|doch|der|die|das|den|dem|was|wo|wer|wohin|woher|warum|für|an|auf|über|durch|gegen|ohne|um|hinter|neben|vor|unter|zwischen|in|nur|auch|nicht|dich|dir|euch|mich|mir|uns|sich|ihn|ihm|ihr|du|ich|wir|man|noch|schon|dann|so|selbst|sogar)$/u;
const SIDE_CLAUSE =
  /^[\s–—-]*(?:und\s+|oder\s+)?(?:als|wie|dass|ob|wenn|weil|während|bis|bevor|ehe|nachdem|seit|da|damit|obwohl|indem|sobald|solange|falls|(?:\p{Ll}+\s+)?(?:der|die|das|den|dem|deren|dessen))(?!\p{L})/iu;

function pronounInside(sentence: string): "er" | "sie" | null {
  const found = new Set<string>();
  sentence.split(/[,;:–—]/u).forEach((clause, index) => {
    // "Dem Wirt nickt er zu." opens on an article; a side clause comes after
    // its comma, or opens on its conjunction.
    if (index ? SIDE_CLAUSE.test(clause) : /^\s*(?:als|wenn|weil|während|bis|bevor|ehe|nachdem|obwohl|indem|sobald|solange|falls|damit)(?!\p{L})/iu.test(clause)) {
      return;
    }
    for (const [, verb, pronoun] of clause.matchAll(AFTER_VERB)) {
      if (!NO_VERB.test(verb)) {
        // "Dann gehen sie": several.
        found.add(pronoun === "sie" && /(?:en|ern|eln|sind|tun)$/u.test(verb) ? "" : pronoun);
      }
    }
  });
  const [only] = found;
  return found.size === 1 && (only === "er" || only === "sie") ? only : null;
}

const INTRODUCED = /(?:\b[Ii]ch bin|\b[Ii]ch heiße|[Mm]ein Name ist|[Nn]ennt mich|[Mm]an nennt mich)\s+((?:\p{Lu}[\p{L}’'-]+)(?:\s+\p{Lu}[\p{L}’'-]+){0,2})/u;

// The pronoun of a line's own tag: "sagt auch er", "fragt sie leise". Null
// for "rufen sie", who are several.
function pronounOfTag(after: string): "er" | "sie" | null {
  const tag = /^\s*[,–—-]?\s*(\p{Ll}+)\s+(?:(?!(?:der|die|das|ein|eine)\s)\p{Ll}+\s+){0,3}?(er|sie)(?!\p{L})/u.exec(after);
  // Whatever word follows a line and stands before "er" is its verb, known or
  // not, unless it opens a clause of its own.
  return tag && !NO_VERB.test(tag[1]) && !/^wo/u.test(tag[1]) && !(tag[2] === "sie" && /en$/u.test(tag[1])) ? (tag[2] as "er" | "sie") : null;
}

// A word quoted inside a sentence that says nothing aloud: "Pike hat bei
// „Fass“ gelacht."
const quotesAWord = (lead: string) => /[\p{L}\d]\s*$/u.test(lead) && !wordsOf(lead).some((word) => germanSays(word));

// The name somebody gives as their own, without the title before it.
function introducedName(line: string): string {
  const parts = (INTRODUCED.exec(line)?.[1] ?? "").split(/\s+/).filter(Boolean);
  while (parts.length && (personNoun(parts[0], "der") || personNoun(parts[0], "die"))) {
    parts.shift();
  }
  return parts.join(" ");
}

type Said = { line: string; nth: number; times: number; spoken: SpokenLine | undefined; heard: Heard | null };

// The lines nobody is on record for, with who says them.
export function germanSpeakers(
  text: string,
  lines: readonly SpokenLine[],
  people: readonly KnownPerson[],
  memory: SpeakerMemory,
): Array<{ line: string; nth?: number; heard: Heard }> {
  return readPassage(text, lines, people, memory, false).flatMap(({ line, nth, times, spoken, heard }) =>
    spoken || !heard || heard.speaker.kind === "pc" ? [] : [{ line, ...(times > 1 ? { nth } : {}), heard }],
  );
}

// The lines a model's reading found, held to the prose where that is plainer:
// a tag that says "er" means somebody just mentioned, so a line given to a
// person the paragraph never brings up is the one it can mean, or nobody's
// when it may be several. And the same words said by two people are each
// one's own, which a line kept by its words alone could not tell.
export function germanLines(text: string, lines: readonly SpokenLine[], people: readonly KnownPerson[]): SpokenLine[] {
  const said = readPassage(text, lines, people, newSpeakerMemory(), true);
  const same = (one: Speaker | undefined, other: Speaker | undefined) => (one && other ? (one.id || textKey(one.name)) === (other.id || textKey(other.name)) : one === other);
  const byWords = new Map<string, Array<{ quote: Said; speaker: Speaker | undefined }>>();
  for (const quote of said) {
    const { spoken, heard } = quote;
    // A stranger by role has no face to keep: the voices find them again.
    const kept = heard && !heard.role && heard.speaker.kind !== "pc" ? heard.speaker : undefined;
    const speaker = spoken && (!heard || !same(spoken.speaker, heard.speaker)) ? kept : spoken?.speaker;
    const key = spokenKey(quote.line);
    byWords.set(key, [...(byWords.get(key) ?? []), { quote, speaker }]);
  }
  const done = new Set<string>();
  return lines.flatMap((entry) => {
    const quotes = byWords.get(spokenKey(entry.line));
    // Words two people of one reading were given are settled once.
    if (!quotes || quotes.every(({ quote, speaker }) => quote.spoken === entry && speaker === entry.speaker)) {
      return [entry];
    }
    const key = spokenKey(entry.line);
    if (done.has(key)) {
      return [];
    }
    done.add(key);
    const [first] = quotes;
    const once = (speaker: Speaker | undefined, nth?: number): SpokenLine[] => (speaker ? [{ ...entry, speaker, ...(nth ? { nth } : {}) }] : []);
    return quotes.every(({ speaker }) => same(speaker, first.speaker)) ? once(first.speaker) : quotes.flatMap(({ quote, speaker }) => once(speaker, quote.nth));
  });
}

// Every quote of a passage in order, with who says it. `check` holds the
// lines' own speakers to the prose (germanLines); without it they stand.
function readPassage(text: string, lines: readonly SpokenLine[], people: readonly KnownPerson[], memory: SpeakerMemory, check: boolean): Said[] {
  const reading: Reading = { matchers: speakerMatchers([...people]), common: commonWords([text]), englishPronouns: false };
  // "Maras Hand", "Silas’ Blick": each listed name as somebody's own.
  const owners = reading.matchers.map(({ speaker, short }) => {
    const names = [speaker.name, ...(speaker.aliases ?? []), ...wordsOf(speaker.name).filter((word) => short.has(textKey(word)))].map((name) => name.trim()).filter(Boolean);
    const taken = (name: string) => people.some((person) => [person.name, ...(person.aliases ?? []), ...wordsOf(person.name)].some((known) => textKey(known) === textKey(name)));
    const forms = names.flatMap((name) => [...(/[sßxz]$/iu.test(name) || taken(`${name}s`) ? [] : [`${name}s`]), `${name}'s`, `${name}'`]);
    return { speaker, short, pattern: forms.length ? namesPattern(forms, "gu") : null };
  });
  // Every one of them in a stretch, with the noun that is theirs.
  const ownings = (part: string) =>
    owners.flatMap(({ speaker, short, pattern }) =>
      [...(pattern ? part.matchAll(pattern) : [])].flatMap((match) => {
        const said = match[0].replace(/['’‘ʼ´]?s?$/u, "");
        const owned = OWNED.exec(part.slice(match.index + match[0].length));
        // "Altes Holz knarrt" is not somebody called Alte.
        const common = short.has(textKey(said)) && !part.slice(0, match.index).trim() && [said, match[0]].some((word) => reading.common.has(textKey(word)));
        // An apostrophe with nothing after it only closes a quote.
        return common || (!owned && !/s$/u.test(match[0])) ? [] : [{ speaker, at: match.index, end: match.index + match[0].length, noun: owned?.[2] ?? "", adjectives: owned?.[1] ?? "", past: match.index + match[0].length + (owned?.[0].length ?? 0) }];
      }),
    );
  const listed = new Map<string, Heard>();
  const heardAs = (speaker: Speaker): Heard => {
    const key = speaker.id || textKey(speaker.name);
    const known = listed.get(key);
    if (known) {
      return known;
    }
    const person = people.find((entry) => (entry.id || textKey(entry.name)) === key) ?? speaker;
    const gender = genderMark(person.gender);
    const heard: Heard = { role: "", speaker: storedSpeaker(person), gender, pronoun: gender === "m" ? "er" : gender === "f" ? "sie" : "", description: "" };
    listed.set(key, heard);
    return heard;
  };
  const roles = memory.roles;
  // Everybody this passage has mentioned so far.
  const present = new Set<Heard>();
  // And the paragraph at hand, and the one before it.
  let here = { at: 0, met: new Set<Heard>() };
  let justBefore = new Set<Heard>();
  const enter = (at: number) => {
    if (at !== here.at) {
      justBefore = here.met;
      here = { at, met: new Set() };
    }
  };
  const meet = (heard: Heard): Heard => {
    present.add(heard);
    here.met.add(heard);
    return heard;
  };
  const meetNamed = (speaker: Speaker): Heard => {
    memory.named.add(speaker.id || textKey(speaker.name));
    return meet(heardAs(speaker));
  };
  const meetRole = (role: Role): Heard => {
    // "der Alte" after "ein älterer Mann": what he was called by already.
    if (!role.indefinite && ADJECTIVE.test(role.name.toLowerCase())) {
      const trait = plain(role.name).replace(/e$/u, "");
      const same = [...present].filter((heard) => heard.pronoun === role.pronoun && plain(heard.description).split(/[^\p{L}]+/u).some((word) => word.startsWith(trait)));
      if (same.length === 1) {
        return same[0];
      }
    }
    const known = roles.get(role.key);
    // "Ein Wirt" in a later scene is not the innkeeper who had a name.
    if (known && !(role.indefinite && !present.has(known) && known.speaker.name !== role.name)) {
      if (known.role && !known.description.includes(role.description)) {
        known.description = `${known.description}, ${role.description}`;
      }
      return meet(known);
    }
    const holders = role.indefinite
      ? []
      : people.filter((person) => person.kind === "npc" && memory.named.has(person.id || textKey(person.name)) && textKey(person.role ?? "").split(/[^\p{L}]+/u).includes(role.key));
    const heard: Heard =
      holders.length === 1
        ? heardAs(holders[0])
        : { role: role.key, speaker: { kind: "npc", id: "", name: role.name }, pronoun: role.pronoun, gender: role.gender, description: role.description };
    roles.set(role.key, heard);
    return meet(heard);
  };

  // Who the prose was last about, and who spoke the line before.
  let subject: Heard | null = null;
  let previous: Heard | null = null;
  const meantBy = (word: string, sameParagraph: boolean): Heard | null => {
    const pronoun = word.toLowerCase();
    const fits = (heard: Heard | null): heard is Heard => heard !== null && (!heard.pronoun || heard.pronoun === pronoun || (pronoun === "sie" && heard.gender === "f"));
    const may = [...present].filter(fits);
    if (may.length === 1) {
      return meet(may[0]);
    }
    if (!may.length) {
      const earlier = present.size ? [] : memory.last.filter(fits);
      return earlier.length === 1 ? meet(earlier[0]) : null;
    }
    // Several could be meant: the one the paragraph has been about.
    if (sameParagraph && fits(subject)) {
      return meet(subject);
    }
    // Else the only one the paragraph before had, while this one has none.
    const near = [...here.met].some(fits) ? [] : [...justBefore].filter(fits);
    return near.length === 1 ? meet(near[0]) : null;
  };
  // "Maras Bruder", "ihr Bruder": the person who is somebody's, "nobody"
  // for several of them, null for a thing.
  const relative = (noun: string, adjectives: string, after: string): Heard | "nobody" | null => {
    const one = personNoun(noun, "der") ?? personNoun(noun, "die") ?? personNoun(noun, "das");
    if (!one) {
      return several(noun) ? "nobody" : null;
    }
    // "Ihre Krieger stürmen vor."
    if (PLURAL_AFTER.test(after)) {
      return "nobody";
    }
    const named = nameAt(after.trimStart(), reading, false);
    return named
      ? meetNamed(named.speaker)
      : meetRole({ ...one, key: textKey(noun), name: noun, indefinite: false, description: `${adjectives.trim()} ${noun}`.trim(), end: 0 });
  };

  // Everybody a stretch of prose mentions, in order. `aside` is somebody
  // only a thing of theirs brings up: around, but not whom it is about.
  const mentioned = (part: string): Array<{ heard: Heard; aside: boolean }> => {
    const found: Array<{ at: number; end: number; aside?: boolean; heard: () => Heard }> = [];
    const owned = ownings(part);
    for (const { speaker, pattern, short } of reading.matchers) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(part))) {
        const at = match.index;
        if (!owned.some((own) => own.at <= at && own.end > at) && written(match, short, reading, !part.slice(0, at).trim())) {
          found.push({ at: match.index, end: match.index + match[0].length, heard: () => meetNamed(speaker) });
        }
      }
    }
    for (const own of owned) {
      found.push({ at: own.at, end: own.end, aside: !BEARING.test(own.noun.toLowerCase()), heard: () => meetNamed(own.speaker) });
      const kin = own.noun ? relative(own.noun, own.adjectives, part.slice(own.past)) : null;
      if (kin && kin !== "nobody") {
        found.push({ at: own.end, end: own.past, heard: () => kin });
      }
    }
    const names = [...found];
    for (const match of part.matchAll(MENTIONED_ROLE)) {
      const role = roleOf(match);
      if (!role || names.some((name) => name.at < match.index + role.end && name.end > match.index)) {
        continue;
      }
      // "Pike, der Wirt," and "der Wirt Pike": one person, both ways.
      const beside = names.find((name) => /^\s*,\s*$/u.test(part.slice(name.end, match.index)) || /^,?\s+$/u.test(part.slice(match.index + role.end, name.at)));
      if (beside) {
        found.push({ at: match.index, end: match.index, heard: () => { const person = beside.heard(); roles.set(role.key, person); return person; } });
      } else {
        found.push({ at: match.index, end: match.index + role.end, heard: () => meetRole(role) });
      }
    }
    const out: Array<{ heard: Heard; aside: boolean }> = [];
    for (const entry of found.sort((a, b) => a.at - b.at)) {
      const heard = entry.heard();
      const known = out.find((other) => other.heard === heard);
      if (known) {
        known.aside &&= entry.aside === true;
      } else {
        out.push({ heard, aside: entry.aside === true });
      }
    }
    return out;
  };
  const mentions = (part: string): Heard[] => mentioned(part).map((entry) => entry.heard);

  // Who stands at the start of a stretch: a name, a role or a pronoun.
  const personAt = (part: string, sameParagraph: boolean, anyNoun = false): Heard | "nobody" | null => {
    const body = part.replace(LEAD, "");
    const pronoun = PRONOUN.exec(body);
    if (pronoun) {
      return PLURAL_AFTER.test(body.slice(pronoun[0].length)) ? "nobody" : (meantBy(pronoun[1], sameParagraph) ?? "nobody");
    }
    const owning = ownings(body).find((own) => own.at === 0);
    if (owning) {
      const owner = meetNamed(owning.speaker);
      return (owning.noun ? relative(owning.noun, owning.adjectives, body.slice(owning.past)) : null) ?? (BEARING.test(owning.noun.toLowerCase()) ? owner : "nobody");
    }
    // A role before a name, which reads past "der": "Der Wirt Pike".
    const match = SUBJECT_ROLE.exec(body);
    const role = match ? roleOf(match, anyNoun) : null;
    if (role) {
      return mentions(body.slice(0, role.end + 40))[0] ?? meetRole(role);
    }
    const named = nameAt(body, reading, !anyNoun);
    if (named) {
      return meetNamed(named.speaker);
    }
    const own = POSSESSIVE.exec(body);
    return own ? (relative(own[3], own[2], body.slice(own[0].length)) ?? meantBy(own[1].toLowerCase() === "sein" ? "er" : "sie", sameParagraph)) : null;
  };

  // Who a sentence of the narration is about: whoever it opens with, else the
  // only one it mentions ("Hinter dem Tresen richtet sich die Wirtin auf.").
  const about = (sentence: string, sameParagraph: boolean): Heard | null => {
    // "Dann sagt der Priester:" says it outright.
    const lead = /[:,]\s*$/u.test(sentence) ? saidBy(sentence.replace(/^.*?(?=(?<!\p{L})\p{Ll}+\s+(?:der|die|das|ein|eine|er|sie|es|\p{Lu}\p{L}+)(?!\p{L}))/u, ""), sameParagraph) : null;
    if (lead && lead !== "nobody") {
      return lead;
    }
    const opens = personAt(sentence, sameParagraph);
    const all = mentioned(sentence).filter((entry) => !entry.aside).map((entry) => entry.heard);
    if (opens) {
      // "Pike und Venn sehen sich an." is about neither alone.
      return opens === "nobody" || (all.length > 1 && /^[^.]{0,40}?\p{Lu}\p{L}+ und /u.test(sentence)) ? null : opens;
    }
    const inside = pronounInside(sentence);
    if (inside) {
      // "Dann packt sie Pike" may be either's doing; "er" is always the doer.
      return inside === "er" || !all.length ? meantBy(inside, sameParagraph) : null;
    }
    return all.length === 1 ? all[0] : null;
  };

  // The person of a tag: "sagt der Priester", "fragt euch die Wache leise".
  // Null when the words are no tag.
  function saidBy(after: string, sameParagraph: boolean): Heard | "nobody" | null {
    const body = after.replace(LEAD, "");
    const verb = /^(\p{Ll}+)\s+/u.exec(body);
    if (!verb) {
      return null;
    }
    let rest = body.slice(verb[0].length);
    for (let skipped = 0; skipped < 3; skipped += 1) {
      const next = /^(\p{Ll}+)\s+/u.exec(rest);
      if (!next || /^(?:der|die|das|ein|eine|er|sie|es)$/u.test(next[1])) {
        break;
      }
      if (/^(?:ihr|du|ich|wir|den|dem|des)$/u.test(next[1])) {
        return "nobody";
      }
      rest = rest.slice(next[0].length);
    }
    return personAt(rest, sameParagraph, germanSays(verb[1])) ?? "nobody";
  }

  const out: Said[] = [];
  const voices = new Set<Heard>();
  const quotes = quotedLines(text, lines);
  const counted = new Map<string, number>();
  const timesOf = (words: string) => quotes.filter((quote) => spokenKey(quote.words) === spokenKey(words)).length;
  let cursor = 0;
  let quotedParagraph = -1;
  // Whose line the prose took back last, in which paragraph.
  let taken: { from: Heard; at: number } | null = null;
  quotes.forEach(({ start, end, words, spoken }, index) => {
    const paragraph = text.lastIndexOf("\n", start - 1) + 1;
    // The paragraphs before this one, for who is around and who was last met.
    let told: Heard | null = null;
    let toldAt = -1;
    if (cursor < paragraph) {
      for (const sentence of sentencesOf(text.slice(cursor, paragraph))) {
        const at = text.lastIndexOf("\n", cursor + sentence.start - 1) + 1;
        enter(at);
        const who = about(sentence.text, at === toldAt);
        told = who ?? told;
        subject = who ?? subject;
        toldAt = at;
      }
      cursor = paragraph;
      previous = null;
      // A new paragraph may be about somebody else.
      subject = null;
    }
    enter(paragraph);
    const nth = (counted.get(spokenKey(words)) ?? 0) + 1;
    counted.set(spokenKey(words), nth);
    const times = timesOf(words);
    // Read past, as part of the sentence it stands in.
    if (!spoken && quotesAWord(text.slice(cursor, start))) {
      out.push({ line: words, nth, times, spoken, heard: null });
      return;
    }
    const before = text.slice(cursor, start);
    const lineEnd = text.indexOf("\n", end);
    const next = quotes[index + 1]?.start ?? text.length;
    const after = text.slice(end, Math.min(lineEnd === -1 ? text.length : lineEnd, next));
    const second = quotedParagraph === paragraph;
    // The words straight after the line before are its tag, read with it.
    const sentences = sentencesOf(before).slice(second && previous && /^[\s,–—-]*\p{Ll}/u.test(before) ? 1 : 0);
    let who: Heard | null = null;
    for (const sentence of sentences) {
      who = about(sentence.text, true);
      subject = who ?? subject;
    }
    // Whoever the line's own words could point back to.
    const near = new Set([...here.met, ...(text.slice(paragraph, start).trim() ? [] : justBefore)]);
    // A note, a sign, a letter: nobody says it, whoever spoke last.
    const leadIn = sentences.at(-1)?.text ?? (second ? "" : (sentencesOf(text.slice(0, paragraph)).at(-1)?.text.trimEnd() ?? ""));
    const isWritten = WRITTEN_AFTER.test(after) || (sentences.length ? leadsToWriting(leadIn, who) : leadIn.endsWith(":") && leadsToWriting(leadIn, told));
    // "...!" Schweiß steht ihm auf der Stirn. "...": nobody came between.
    if (!who && second && previous && sentences.every((sentence) => !isWriting(sentence.text) && !mentions(sentence.text).length && !/^\s*(?:er|sie|es|ihr|du|ich|wir)(?!\p{L})/iu.test(sentence.text))) {
      who = previous;
    }
    const tag = /^\s*[,–—-]|^\s*\p{Ll}/u.test(after) ? saidBy(sentencesOf(after)[0]?.text ?? "", true) : null;
    if (isWritten) {
      who = null;
    } else if (tag) {
      who = tag === "nobody" ? null : tag;
    } else if (!sentences.length) {
      const beat = second ? null : about(sentencesOf(after)[0]?.text ?? "", false);
      // A paragraph that is only the line: whoever the one before was about.
      who = second ? previous : (beat ?? (after.trim() ? null : told));
    }
    if (spoken) {
      const pointed = who;
      const given = heardAs(spoken.speaker);
      const others = [...near].filter((heard) => heard.speaker.kind !== "pc");
      const pronoun = pronounOfTag(after);
      const may = others.filter((heard) => !heard.pronoun || heard.pronoun === pronoun || (pronoun === "sie" && heard.gender === "f"));
      const inTag = check && tag ? mentions(sentencesOf(after)[0]?.text ?? "") : [];
      const someone = pointed && pointed.speaker.kind !== "pc" ? pointed : null;
      // "krächzt er zu Pike", "sagst du zu Pike": the one spoken to.
      const spokenTo = pointed !== given && inTag.includes(given) && (pronoun !== null || pointed !== null || /^\s*[,–—-]?\s*\p{Ll}+\s+(?:du|ihr|ich|wir)(?!\p{L})/u.test(after));
      // The words since the last line, without its own tag.
      const since = second && /^[\s,–—-]*\p{Ll}/u.test(before) ? before.slice(sentencesOf(before)[0]?.text.length ?? 0) : before;
      // Read as one voice with a line that was not theirs, and not brought up
      // since.
      const carried = taken?.from === given && taken.at === paragraph && pointed !== given && !inTag.includes(given) && !mentions(since).includes(given);
      if (!check) {
        who = meet(given);
      } else if (spokenTo || carried) {
        const left = may.filter((heard) => heard !== given);
        who = someone ?? (pronoun && !pointed && left.length === 1 ? left[0] : null);
      } else if (spoken.speaker.kind === "pc") {
        who = meet(given);
      } else if (times > 1 && someone) {
        who = someone;
      } else if (!pronoun || near.has(given) || !may.length) {
        who = meet(given);
      } else {
        // The storyteller speaks for no player, so "er" is somebody else.
        who = someone ?? (may.length === 1 ? may[0] : null);
      }
      if (check && who !== given) {
        taken = { from: given, at: paragraph };
      }
    }
    if (who?.role) {
      const name = introducedName(words);
      if (name) {
        const person = people.find((entry) => entry.kind === "npc" && [entry.name, ...(entry.aliases ?? [])].some((known) => textKey(known) === textKey(name)));
        const role: string = who.role;
        if (person) {
          // The lines before the name are theirs too.
          Object.assign(who, meetNamed(person));
        } else {
          Object.assign(who, { role: textKey(name), speaker: { kind: "npc", id: "", name } });
        }
        roles.set(role, who);
        roles.set(textKey(name), who);
      }
    }
    if (who) {
      voices.add(meet(who));
      subject = who;
    }
    out.push({ line: words, nth, times, spoken, heard: who });
    previous = who;
    quotedParagraph = paragraph;
    cursor = end;
  });
  for (const sentence of sentencesOf(text.slice(cursor))) {
    about(sentence.text, false);
  }
  memory.last = voices.size ? [...voices] : memory.last;
  return out;
}
