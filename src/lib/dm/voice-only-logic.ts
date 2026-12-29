// Who is only ever a voice to the party: a warlock's patron who speaks in
// their head, a god in a vision, somebody who sends word from far away. The
// record had no word for it, so a patron was "with the party" or a friend
// spoken of in the scene, and stood on the board with a turn of their own.
//
// npc_state presence says it outright. Until the GM has, it is read from
// what the table wrote: the pact that ties them to a warlock, or passages
// that keep telling them as a voice in somebody's head. The GM hears of a
// reading, and presence "body" overrules it: a patron may come in person.
//
// Pure; voice-only.ts reads the rows.
import { containsPhrase, textKey } from "@/lib/language/text-logic";

// This many of the last passages with them are looked at, and this many at
// least have to tell a voice in the head.
export const HEARD_IN = 5;
export const HEARD_LEAST = 2;

// A merchant is a patron too, and a town has its Schutzherr: the word needs the
// warlock's name or one of the pact's own beside it.
const PATRON = /(?<!\p{L})(?:patron(?:s|in)?|pact|pakt(?:s|es)?|gönner\p{L}*|schutzherr\p{L}*|schutzpatron\p{L}*|schirmherr\p{L}*|paktgeber\p{L}*|paktherr\p{L}*)(?!\p{L})/iu;
const OF_A_PACT = /(?<!\p{L})(?:otherworldly|warlock(?:'s|’s)?|hexenmeister\p{L}*|übernatürlich\p{L}*|jenseitig\p{L}*|paktgeber\p{L}*|paktherr\p{L}*)(?!\p{L})/iu;

const IN_THE_HEAD =
  /(?<!\p{L})(?:in (?:deinem|seinem|ihrem|eurem) (?:kopf|geist|schädel|verstand|inneren)|in (?:deinen|seinen|ihren|euren) gedanken|hinter (?:deiner|seiner|ihrer|eurer) stirn|(?:inside|in|into|through|across) (?:your|his|her|their) (?:mind|head|skull|thoughts)|behind (?:your|his|her|their) (?:eyes|brow)|only (?:you|he|she|they) can hear|(?:die|den) nur (?:du|er|sie|ihr) (?:hörst|hört|hören kannst|hören kann))(?!\p{L})/iu;

const sentences = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).filter((sentence) => sentence.trim());
const called = (names: readonly string[], text: string) => names.some((name) => textKey(name) !== "" && containsPhrase(text, name));

// `about`: what the record says of them (their role, their trait);
// `warlocks`: the warlocks at the table and what their players wrote.
export function pactPatron(names: readonly string[], about: string, warlocks: ReadonlyArray<{ name: string; texts: readonly string[] }>): boolean {
  if (!warlocks.length) {
    return false;
  }
  const own = sentences(about);
  return (
    own.some((sentence) => PATRON.test(sentence) && (OF_A_PACT.test(sentence) || warlocks.some((hero) => named(hero.name, sentence)))) ||
    warlocks.some((hero) => hero.texts.some((text) => sentences(text).some((sentence) => called(names, sentence) && PATRON.test(sentence))))
  );
}

// A hero by any word of their name, a German or English genitive included.
function named(hero: string, sentence: string): boolean {
  const said = textKey(sentence).split(" ");
  return textKey(hero).split(" ").some((word) => word.length >= 3 && said.some((each) => each === word || each === `${word}s`));
}

// Newest first: the passages with them, each without its quoted lines.
export function heardInTheHead(names: readonly string[], passages: ReadonlyArray<{ narrated: string; speaks: boolean }>): boolean {
  const last = passages.slice(0, HEARD_IN);
  const heard = last.filter(({ narrated, speaks }) =>
    sentences(narrated).some((sentence) => IN_THE_HEAD.test(sentence) && (speaks || called(names, sentence))),
  ).length;
  return heard >= HEARD_LEAST && heard * 2 > last.length;
}
