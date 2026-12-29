// Whether the narrator's own words show somebody going: "Bram nods and leaves
// the tavern", or that with the going a sentence later under a pronoun. Read
// for the faces beside the TV's map alone (scene-people-logic.ts), where a
// going missed leaves a face standing a little longer and one read wrongly
// takes a face down until its owner next speaks. No rule of play asks it.

import { containsPhrase } from "@/lib/language/text-logic";

// The table languages the narration is told in here. Whole forms, so the
// party's own going ("ihr verlasst", "you leave") is not one, and German
// "fährt fort" (goes on speaking) is not either.
const GOING = new RegExp(
  String.raw`(?<!\p{L})(?:` +
    [
      "verlässt", "verließ", "verabschiedet sich", "verabschiedete sich", "verschwindet", "verschwand", "entfernt sich", "entfernte sich",
      "macht sich auf den (?:heim|rück)?weg", "machte sich auf den (?:heim|rück)?weg", "bricht auf", "brach auf",
      "(?:geht|ging|läuft|lief|eilt|eilte|zieht|zog|stapft|stapfte|schleicht|schlich|tritt|trat|huscht|huschte|schlendert|schlenderte|reitet|ritt)(?: [^.!?]{0,60})? (?:davon|hinaus|fort|weg|von dannen|seiner wege|ihrer wege|nach hause)",
      "ist (?:fort|gegangen|verschwunden|längst weg)", "(?:schließt|zieht) die tür hinter sich",
      "leaves", "left the", "walks (?:away|off|out)", "walked (?:away|off|out)", "heads (?:off|out|home)", "headed (?:off|out|home)", "slips (?:away|out)", "slipped (?:away|out)",
      "takes (?:his|her|their) leave", "took (?:his|her|their) leave", "disappears", "disappeared", "vanishes", "vanished", "departs", "departed", "is gone",
    ].join("|") +
    String.raw`)(?!\p{L})`,
  "giu",
);
const NOT = /(?<!\p{L})(?:nicht|nie|niemals|not|never|doesn't|won't)(?!\p{L})/iu;
const PRONOUN = /(?<!\p{L})(?:er|sie|he|she|they)(?!\p{L})/iu;

const sentences = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).filter((sentence) => sentence.trim());
const names = (known: readonly string[], text: string) => known.some((name) => name.trim() !== "" && containsPhrase(text, name));

// `them`: every name this person goes by; `others`: those of everyone else
// who may be the one going. `text` is narration without its quoted lines.
export function showsExit(text: string, them: readonly string[], others: readonly string[]): boolean {
  let since = Infinity;
  for (const sentence of sentences(text)) {
    const named = names(them, sentence);
    since = named ? 0 : names(others, sentence) ? Infinity : since + 1;
    if (since > 2 || (!named && !PRONOUN.test(sentence))) {
      continue;
    }
    for (const going of sentence.matchAll(GOING)) {
      const ahead = sentence.slice(0, going.index);
      const behind = sentence.slice(going.index + going[0].length);
      if (NOT.test(going[0]) || NOT.test(behind.split(/[,;]/)[0]) || NOT.test(ahead.split(/[,;]/).at(-1) ?? "")) {
        continue;
      }
      if (!named) {
        return true;
      }
      // Who goes stands before the going with nobody else between, or right
      // after it, as German turns a sentence ("Dann verlässt Bram ...").
      const next = behind.trim().split(/\s+/).slice(0, 3).join(" ");
      if (names(them, ahead) ? !names(others, afterLast(ahead, them)) : names(them, next) && !names(others, ahead)) {
        return true;
      }
    }
  }
  return false;
}

// What stands after the last of these names in the text.
function afterLast(text: string, them: readonly string[]): string {
  const words = text.split(/(?<=\s)/);
  let from = 0;
  for (let index = words.length - 1; index > 0; index -= 1) {
    if (names(them, words.slice(index).join(""))) {
      from = index;
      break;
    }
  }
  return words.slice(from).join("");
}
