// How a German tag says its line is spoken, past whispering and shouting:
// the verb ("...", seufzt sie), the adverb ("...", sagt sie traurig) or the
// voice ("...", sagt sie mit zitternder Stimme). Read when the passage is
// voiced, beside the claims reader, which hears the same in every table
// language (delivery-logic.ts).
//
// In doubt a line has no manner. A word counts only as the tag's own: not as
// a noun's adjective ("sagt der müde Wirt"), not in what somebody else does
// meanwhile ("sagt sie, während er traurig nickt"), not when it is denied
// ("ohne zu lachen"), and not beside a quotation nobody speaks (a sign that
// "hängt traurig im Wind"). Pure.

import type { Delivery } from "./delivery-logic.ts";

type Manner = {
  // Stems of verbs that say the line in this manner by themselves.
  verbs?: string;
  // Adverbs, as they stand in "sagt sie ...". Each also counts, inflected,
  // before "Stimme" or "Ton".
  words?: string;
  // Words that mean this only of a voice ("mit brechender Stimme").
  voice?: string;
  // Set phrases, whole.
  phrases?: string;
};

const MANNERS: Partial<Record<Delivery, Manner>> = {
  soft: { verbs: "murmel|hauch|säusel", words: "leise|leiser|sanft|behutsam|zärtlich|gedämpft" },
  laugh: { verbs: "lach|prust", words: "lachend|prustend", phrases: "mit einem (?:\\p{L}+ )?Lachen" },
  cry: { verbs: "schluchz|wein|heul", words: "schluchzend|weinend", voice: "brechend|tränenerstickt|erstickt", phrases: "unter Tränen|den Tränen nahe" },
  angry: { verbs: "fauch|wetter|schnauz|zürn", words: "wütend|zornig|erbost|aufgebracht|empört", phrases: "voller (?:Wut|Zorn)" },
  afraid: { verbs: "wimmer", words: "ängstlich|verängstigt|furchtsam|angsterfüllt|zitternd", voice: "bebend", phrases: "voller (?:Angst|Furcht)" },
  sad: { words: "traurig|betrübt|niedergeschlagen|bedrückt|wehmütig|melancholisch|bekümmert", phrases: "voller (?:Trauer|Wehmut)" },
  tired: { verbs: "gähn", words: "müde|erschöpft|schläfrig|gähnend" },
  sigh: { verbs: "seufz", words: "seufzend", phrases: "mit einem (?:\\p{L}+ )?(?:Seufzen|Seufzer)" },
  mocking: { verbs: "spott|höhn|spöttel", words: "spöttisch|höhnisch|sarkastisch|ironisch|hämisch|süffisant", phrases: "voller (?:Spott|Hohn)" },
  excited: { words: "aufgeregt|begeistert|eifrig|euphorisch", phrases: "voller Begeisterung" },
  happy: { verbs: "lächel|strahl|freu", words: "fröhlich|glücklich|heiter|vergnügt|freudig|erfreut|munter|lächelnd|strahlend", phrases: "mit einem (?:\\p{L}+ )?Lächeln|voller Freude" },
  hesitant: { verbs: "zöger|stotter|stammel|stock|druckst", words: "zögernd|zögerlich|unsicher|stockend|stotternd|stammelnd|verlegen|nervös|schüchtern" },
  breathless: { verbs: "keuch|schnauf|japs|ächz", words: "keuchend|atemlos|schnaufend|japsend|hechelnd|ächzend", phrases: "außer Atem" },
  growl: { verbs: "knurr|brumm|grummel|groll", words: "knurrend|brummend|mürrisch|grimmig", voice: "rau|heiser" },
  threatening: { verbs: "droh|zisch", words: "drohend|bedrohlich|zischend" },
  worried: { words: "besorgt|beunruhigt|sorgenvoll", phrases: "voller Sorge" },
  surprised: { verbs: "staun", words: "überrascht|erstaunt|verblüfft|verwundert|ungläubig|verdutzt" },
  annoyed: { verbs: "mecker|nörgel|maul|stöhn", words: "genervt|gereizt|ärgerlich|verärgert|ungeduldig|ungehalten|stöhnend" },
  furious: { verbs: "tob", words: "rasend", phrases: "(?:rasend|außer sich|bebend|blind) vor (?:Wut|Zorn)" },
  terrified: { words: "panisch|entsetzt", phrases: "voller (?:Panik|Entsetzen)|in (?:Panik|Todesangst)|außer sich vor Angst|starr vor (?:Angst|Schreck)" },
  alarmed: { words: "alarmiert|erschrocken|bestürzt" },
  tense: { words: "angespannt|vorsichtig|misstrauisch|argwöhnisch", voice: "gepresst" },
  curious: { words: "neugierig|interessiert|gespannt", phrases: "voller Neugier" },
  mischievous: { words: "verschmitzt|schelmisch|verschwörerisch|listig|verspielt|augenzwinkernd|neckisch|grinsend|frech", verbs: "grins|neck", phrases: "mit einem (?:\\p{L}+ )?(?:Grinsen|Augenzwinkern|Zwinkern)" },
  giggle: { verbs: "kicher|gacker", words: "kichernd", phrases: "mit einem (?:\\p{L}+ )?Kichern" },
  chuckle: { verbs: "schmunzel|glucks", words: "schmunzelnd|glucksend|amüsiert|belustigt", phrases: "mit einem (?:\\p{L}+ )?Schmunzeln" },
  snort: { verbs: "schnaub", words: "schnaubend", phrases: "mit einem (?:\\p{L}+ )?Schnauben" },
  throat: { verbs: "räusper", words: "räuspernd", phrases: "mit einem (?:\\p{L}+ )?Räuspern|nach einem (?:\\p{L}+ )?Räuspern" },
  wheeze: { verbs: "röchel|krächz|hust", words: "röchelnd|krächzend|hustend" },
  sing: { verbs: "träller|summ", words: "singend|trällernd|summend", phrases: "im Singsang" },
  ecstatic: { verbs: "jubel|jauchz|frohlock", words: "überglücklich|jubelnd|jauchzend|triumphierend", phrases: "außer sich vor Freude" },
  dismissive: { words: "abweisend|herablassend|abschätzig|verächtlich|abfällig|geringschätzig|überheblich|hochmütig|arrogant", phrases: "voller Verachtung" },
  casual: { words: "beiläufig|lässig|achselzuckend|schulterzuckend|leichthin|gelassen|unbekümmert" },
  thoughtful: { verbs: "grübel|sinnier", words: "nachdenklich|gedankenverloren|versonnen|grübelnd|sinnierend" },
  measured: { words: "ruhig|sachlich|bedächtig|besonnen|nüchtern|gefasst" },
  dry: { words: "trocken|lakonisch" },
  cold: { words: "kalt|kühl|eisig|eiskalt|frostig|tonlos|emotionslos" },
  commanding: { verbs: "befehl|kommandier", words: "streng|bestimmt|befehlend|gebieterisch|barsch|energisch|scharf|entschlossen|nachdrücklich", voice: "fest" },
  pleading: { verbs: "fleh|bettel", words: "verzweifelt|flehend|flehentlich|inständig|bettelnd", phrases: "voller Verzweiflung" },
  proud: { verbs: "prahl", words: "stolz|prahlerisch|großspurig", phrases: "voller Stolz" },
  warm: { words: "freundlich|herzlich|warmherzig|liebevoll|gütig|tröstend|aufmunternd|beruhigend", voice: "warm" },
  bored: { words: "gelangweilt|desinteressiert|gleichgültig" },
  drunk: { verbs: "lall", words: "betrunken|angetrunken|lallend" },
  relieved: { words: "erleichtert" },
  disappointed: { words: "enttäuscht|resigniert|ernüchtert" },
  hurried: { verbs: "haspel", words: "hastig|eilig|gehetzt|hektisch|drängend" },
  solemn: { words: "feierlich|ehrfürchtig|andächtig|würdevoll|ernst", phrases: "voller Ehrfurcht" },
};

// "seufzt", "seufzte", "murmelt", "murmelte": the endings a tag's verb takes.
const FINITE = "(?:e?t|e?te|en|e?ten)";
const START = "(?<!\\p{L})";
const STOP = "(?!\\p{L})";
const NOUN_VOICE = "(?:Stimme|Ton(?:fall)?)";
// Before the word: it belongs to a noun ("der müde Wirt", "zum traurigen").
const OF_A_NOUN = "(?<!(?<!\\p{L})(?:de[rmns]|die|das|eine?[rmns]?|zu[mr]?|[msd]?ein(?:e[rmns]?)?|ihre?[rmns]?|unse?re?[rmns]?) )";

const READ = Object.entries(MANNERS).map(([how, { verbs, words, voice, phrases }]) => {
  const inflected = [words, voice].filter(Boolean).join("|").replace(/e(?=\||$)/g, "");
  const said = [
    // An "e" before a noun is an ending, not an adverb: "müde Augen".
    words ? `${OF_A_NOUN}${START}(?:${words})${STOP}(?!(?<=e) \\p{Lu})` : "",
    inflected ? `${START}(?:${inflected})e[rmn] ${NOUN_VOICE}${STOP}` : "",
    phrases ? `${START}(?:${phrases})${STOP}` : "",
  ].filter(Boolean);
  // Cased, so an adjective is told from the name or noun after it; a
  // sentence may still open on any of them ("Traurig sagt sie: ...").
  return { how: how as Delivery, verb: verbs ? new RegExp(`^(?:${verbs})${FINITE}$`, "u") : null, said: said.length ? new RegExp(said.join("|"), "u") : null };
});

// What a person does to say a line in no manner of its own: beside these, and
// the verbs above, an adverb is about the voice.
const SPEAKS =
  /^(?:sag(?:t|te|en|ten)|frag(?:t|te|en|ten)|mein(?:t|te|en|ten)|antworte(?:t|te|n|ten)|erwider(?:t|te|n|ten)|entgegne(?:t|te|n|ten)|ruf(?:t|en)|rief(?:en)?|spricht|sprechen|sprach(?:en)?|erklär(?:t|te|en|ten)|bemerk(?:t|te|en|ten)|bitte(?:t|n)|bat(?:en)?|warn(?:t|te|en|ten)|gesteht|gestand|gibt|gab|füg(?:t|te|en|ten)|fähr(?:t|st)|fuhr|beginnt|begann|erzähl(?:t|te|en|ten)|bericht(?:et|ete)|verkünde(?:t|te)|wiederhol(?:t|te|en|ten)|widerspricht|widersprach|stell(?:t|te)|hak(?:t|te)|will|wollte|wisper(?:t|te|n|ten)|sing(?:t|en)|sang(?:en)?|befiehlt|befahl|grüß(?:t|te)|begrüß(?:t|te)|versprich(?:t)|versprach|flüster(?:t|te|n|ten)|raun(?:t|te|en|ten))$/u;

const wordsOf = (text: string): string[] => text.match(/\p{L}+/gu) ?? [];
const lowerFirst = (text: string) => text.replace(/^\p{Lu}/u, (letter) => letter.toLowerCase());

// Verbs that change their stem.
const STRONG: Record<string, Delivery> = { befiehlt: "commanding", befahl: "commanding", singt: "sing", sang: "sing", schnob: "snort" };
const mannerVerb = (word?: string) => (word ? (STRONG[word] ?? READ.find(({ verb }) => verb?.test(word))?.how) : undefined);

// The manner whose words come first in a stretch of a tag.
function mannerWord(part: string): Delivery | undefined {
  let found: Delivery | undefined;
  let first = Infinity;
  for (const { how, said } of READ) {
    const at = said ? part.search(said) : -1;
    if (at !== -1 && at < first) {
      found = how;
      first = at;
    }
  }
  return found;
}

// A tag without what it denies: nothing from "ohne" on, and none of a clause
// that says "nicht". Shared with the whispers and shouts of a German table.
export function germanAffirmed(tag: string): string {
  return tag
    .split(/(?<!\p{L})(?:ohne|statt|anstatt|weder|kein(?:e[rmns]?)?)(?!\p{L})/iu)[0]
    .split(",")
    .filter((part) => !/(?<!\p{L})(?:nicht|nie|niemals|kaum)(?!\p{L})/iu.test(part))
    .join(",");
}

// The manner in the words after a line, up to the sentence's end.
export function germanMannerAfter(after: string): Delivery | undefined {
  const [own = "", next = ""] = germanAffirmed(after).split(",");
  const words = wordsOf(own);
  if (/^\p{Lu}/u.test(own)) {
    // A sentence of its own: only "Marla seufzt." and "Er lacht."
    return mannerVerb(words[1]);
  }
  if (!words.length || !(SPEAKS.test(words[0]) || mannerVerb(words[0]))) {
    return undefined;
  }
  // "sagt sie und sieht ihn traurig an": what follows is another deed. After
  // a comma only a manner that opens the clause is still the tag's.
  const told = mannerWord(own.split(/ und /)[0]);
  const trailing = next.trim();
  const opens = trailing ? READ.find(({ said }) => said && trailing.search(said) === 0)?.how : undefined;
  return told ?? mannerVerb(words[0]) ?? opens;
}

// The manner in the words that lead into a line, ending on its colon or comma.
export function germanMannerBefore(before: string): Delivery | undefined {
  const clause = germanAffirmed(before.replace(/^[\s,–—-]+|[\s,:]+$/g, "")).split(",").at(-1)?.split(/ und /).at(-1)?.trim() ?? "";
  const words = wordsOf(clause);
  const verb = words.map((word) => mannerVerb(word)).find(Boolean);
  if (!verb && !words.some((word) => SPEAKS.test(word))) {
    return undefined;
  }
  return mannerWord(lowerFirst(clause)) ?? verb;
}

// More of them, for who speaks alone: no adverb beside these is read as a
// voice.
const SAYS_TOO =
  /^(?:(?:grunz|nuschel|schrei|brüll|bell|donner|polter|blaff|schimpf|fluch|jammer|klag|mahn|ergänz|versetz|bestätig|versicher|behaupt|scherz|witzel|lob|dank|tröst|beruhig|dräng|quiek|quäk|pieps|näsel|lispel|plapper|tön|dröhn|kommentier|übersetz)(?:e?t|e?te|e?n|e?ten)|schrie(?:en)?|schwör(?:t|en)|schwor(?:en)?)$/u;

// Whether a word is a verb that says a line ("sagt", "murmelte", "knurrt").
export function germanSays(word: string): boolean {
  return SPEAKS.test(word) || SAYS_TOO.test(word) || mannerVerb(word) !== undefined;
}
