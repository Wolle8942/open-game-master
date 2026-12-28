// The sentence that carries the table from one half of a split party to the
// other (party-split-logic.ts tableLine). It stood in the transcript and was
// never read out, so the voice went from one room straight into the next.
// Pure.

import type { TranslateVars } from "@/lib/i18n/translate";
import { textKey, words } from "@/lib/language/text-logic";
import { withGermanPlace, germanWhere } from "@/lib/language/german-place";

type T = ((key: string, vars?: TranslateVars) => string) & { locale?: string };

// "Bram, Mira and Tovin" (party-split-logic.ts nameList): the last "and" is
// the language's own.
export function namesList(t: T, names: string): string {
  return names.replace(/ and (?=(?:(?! and ).)*$)/, () => t(" and "));
}

const CUT = /^Meanwhile, at (.+): (.+)\.$/;

// The line as the transcript shows it, null for any other.
export function cutWords(t: T, line: string): string | null {
  const found = CUT.exec(line);
  if (!found) {
    return null;
  }
  const said = t("Meanwhile, at {place}: {names}.", { place: found[1], names: namesList(t, found[2]) });
  return t.locale === "de" ? withGermanPlace(said, found[1]) : said;
}

// The openings by which the storyteller has already said it.
const SAID = new Set(["meanwhile", "währenddessen", "unterdessen", "derweil", "indessen", "inzwischen", "zeitgleich"]);

// The line as the narrator says it before `passage`, "" where it is not
// needed: a colon is read as a list, so German gets a sentence.
export function cutSpoken(t: T, line: string, passage: string): string {
  const found = CUT.exec(line);
  if (!found || words(passage).slice(0, 4).some((word) => SAID.has(textKey(word)))) {
    return "";
  }
  if (t.locale !== "de") {
    return cutWords(t, line) ?? "";
  }
  const where = germanWhere(found[1]);
  const who = `bei ${namesList(t, found[2])}`;
  return where ? `Währenddessen, ${where}, ${who}.` : `Währenddessen ${who}.`;
}
