// The opening of a passage that can be read aloud while the narrator is
// still writing the rest (src/lib/tts.ts speakOpening): whole sentences of
// plain narration, before anybody speaks. A quoted line waits for the
// finished passage, since only then is it known whose voice says it.

// Long enough that the voice is still reading when the rest is written and
// checked: about 14 seconds.
const OPENING_CHARS = 200;
// An opening cut short by the first quoted line. Shorter than this, the
// voice would stop almost at once and leave the table waiting mid-scene.
const OPENING_BEFORE_QUOTE = 120;
// A narrator that ends no sentence in this many characters is not writing
// plain prose.
const OPENING_MOST = 600;

const QUOTE = /["„“”«»]/;
// Marks of anything but prose: a roll marker, words in a language of the
// world, a call or an object written as text, a list or a heading.
const MARKED = /[[\]{}<>`#|]|^\s*[-*]\s/m;
// The end of a sentence, with the next one begun behind it: "3. Stock" and
// an ellipsis inside a sentence go on in lower case or with a number.
const SENTENCE_END = /(?<!\b(?:\p{L}|\d+|bzw|ca|Dr|Hr|Fr|St|usw|Mr|Mrs|Ms))[.!?…]+(?=\s+\p{Lu})/gu;

// Null while the opening is not there yet; "" once it is clear there will be
// none, so the caller stops asking.
export function settledOpening(written: string): string | null {
  const quote = written.search(QUOTE);
  const prose = quote < 0 ? written : written.slice(0, quote);
  if (MARKED.test(prose)) {
    return "";
  }
  // A quoted line begins a sentence as a capital does.
  const ends = [...`${prose}${quote < 0 ? "" : "A"}`.matchAll(SENTENCE_END)].map((match) => match.index + match[0].length);
  const enough = ends.find((end) => prose.slice(0, end).trim().length >= OPENING_CHARS);
  if (enough !== undefined && enough <= OPENING_MOST) {
    return prose.slice(0, enough).trim();
  }
  if (quote >= 0) {
    // The last sentence before the quote may be the one that names its
    // speaker; what ends before it is the narrator's whatever follows.
    const last = prose.slice(0, ends.at(-1) ?? 0).trim();
    return last.length >= OPENING_BEFORE_QUOTE ? last : "";
  }
  return prose.length > OPENING_MOST ? "" : null;
}

// Where a passage goes on after the opening the table has heard: `said` is
// what of the opening it still begins with, in whole sentences, and `rest`
// what is left to read, "" when nothing is. A passage whose opening was
// changed partway goes on from the first sentence that differs. Null when it
// begins with none of it.
export function afterOpening(speech: string, opening: string): { said: string; rest: string } | null {
  const ends = [...opening.matchAll(SENTENCE_END)].map((match) => match.index + match[0].length);
  for (const end of [opening.length, ...ends.reverse()]) {
    const said = opening.slice(0, end);
    const rest = speech.slice(said.length);
    if (said && speech.startsWith(said) && (!rest || /^\s/.test(rest))) {
      return { said, rest: rest.trim() };
    }
  }
  return null;
}
