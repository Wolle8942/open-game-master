// Whether a line is only heard where the party is: a neighbour wailing across
// the street, somebody calling through a wall. A line of theirs otherwise says
// that a person is there, so a man heard out of his own house stood beside the
// TV's map and was put down as being in the party's tavern. Read for that face
// (scene-people-logic.ts) and that note (whereabouts.ts) alone: one missed is
// as it was before, and one read wrongly keeps a face away until their next
// line.

import { containsPhrase } from "@/lib/language/text-logic";

const word = (words: readonly string[]) => new RegExp(String.raw`(?<!\p{L})(?:${words.join("|")})(?!\p{L})`, "iu");

// The table languages the narration is told in here, as in scene-exit-logic.ts.
// Neither is enough alone: "drüben am Fenster" is in the same room, and
// everybody's voice is heard.
const FAR = word([
  "drüben", "nebenan", "gegenüber", "in der ferne", "(?:von|aus) (?:draußen|drinnen|nebenan|oben|unten|weitem|der ferne)", "auf der anderen seite",
  String.raw`(?:durch|hinter) (?:die|den|das|der|dem|eine|einer) (?:\p{L}+ )?(?:wand|mauer|decke|boden|dielen|\p{L}*tür)`,
  "across the (?:street|road|alley|lane|square|way)", "next door", "in the distance", "from (?:outside|inside|afar|upstairs|downstairs|above|below|next door)",
  String.raw`(?:through|behind) (?:the|a) (?:\p{L}+ )?(?:wall|door|floor|ceiling)`,
]);
const HEARD = word([String.raw`hör(?:t|st|en|te|ten|bar)`, "dringt", "drang", "klingt", "klang", "schallt", "hallt", String.raw`\p{L}*stimmen?`, "hears?", "heard", "voices?", "muffled", "carries", "drifts", "echoes"]);
// "..., hörst du Bram's Stimme": who is in the room is seen, too.
const VOICE_ALONE = word([String.raw`(?:hörst du|hört ihr|you hear)(?: [^.!?]{0,40})? (?:stimme|voice)`]);

// The narration is told around quotes; what is said in them is no cue.
const QUOTE = /„[^“”"]*[“”"]|“[^”]*”|"[^"]*"|«[^»]*»|»[^«]*«/gu;
const SAID = "\u0001";
// A quote that ends its sentence ends it here as well: the words after
// "„Gone.“" are the next one's.
const unquoted = (text: string) => text.replace(QUOTE, (quote) => (/[.!?…]["“”«»*\s]*$/u.test(quote) ? `${SAID}.` : SAID)).replaceAll(`${SAID}.,`, `${SAID},`);
// How far ahead of the line its cue may stand.
const AHEAD = 3;

const isCue = (sentence: string) => (FAR.test(sentence) && HEARD.test(sentence)) || VOICE_ALONE.test(sentence);

// `names`: what the speaker goes by.
export function onlyHeard(content: string, line: string, names: readonly string[]): boolean {
  const at = content.indexOf(line);
  if (at < 0) {
    return false;
  }
  const end = content.indexOf("\n", at + line.length);
  const before = unquoted(content.slice(content.lastIndexOf("\n", at) + 1, at)).replace(/[„“"«»*\s]+$/u, "");
  const after = content.slice(at + line.length, end < 0 ? undefined : end).replace(/^[“”"«»*\s]+/u, "");
  if (isCue(after.split(/[.!?…„“"«»]/u)[0])) {
    return true;
  }
  const sentences = before.split(/(?<=[.!?…:])\s+/u).filter((sentence) => /\p{L}/u.test(sentence)).slice(-AHEAD);
  for (const sentence of sentences.toReversed()) {
    if (isCue(sentence)) {
      return true;
    }
    // Shown since the noise was heard ("Bram comes in."); the words that
    // give somebody a line say nothing of where they are.
    if (!sentence.includes(SAID) && names.some((name) => name.trim() !== "" && containsPhrase(sentence, name))) {
      return false;
    }
  }
  return false;
}
