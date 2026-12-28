// "Official content only" (src/components/OfficialFilter.tsx): a filter in the
// pickers that make and level a character. It leaves the core rules, the
// official sourcebooks and the table's own homebrew, and hides the other
// publishers in the content pack (Tome of Heroes, Level Up, Deep Magic).
// Asked for by a table that met fifteen hundred spells where the rules they
// own print five hundred, many of them one spell rewritten under a new name.
//
// Only what is OFFERED narrows. What a character already holds keeps its row
// (`keep`) and is looked up as before.
//
// Pure: the content route and the pickers both read it.

import { checklistSpell } from "@/lib/srd/spell-lists";
import { textKey } from "@/lib/language/text-logic";

// The SRD in Open5e's two spellings, and ODM's own restatement of what the
// other Wizards books print (docs/content.md, "The authored layer"): its
// subclasses, spells, feats and lineages are all from those books.
const OFFICIAL_DOCUMENTS: ReadonlySet<string> = new Set(["wotc-srd", "srd-2014", "odm-expanded"]);

// For a reader that writes its own SQL. Built from the constant set above.
export const OFFICIAL_DOCUMENTS_SQL = `document_slug IN (${[...OFFICIAL_DOCUMENTS].map((slug) => `'${slug}'`).join(", ")})`;

type Row = { name: string; documentSlug?: string; genres?: readonly string[] };

// Whether a race, class, background, subclass or feat may be offered. A
// bundled row carries no document; a setting's own class or background (the
// Netrunner) carries its genres and is no D&D book's.
export function isOfficialOption(row: Omit<Row, "name">): boolean {
  if (row.genres?.length) {
    return false;
  }
  return !row.documentSlug || row.documentSlug === "homebrew" || OFFICIAL_DOCUMENTS.has(row.documentSlug);
}

// A spell is official by its book, or by its name: the pack holds two spells
// of the Wizards books (Charm Monster, Ray of Sickness) only in another
// publisher's printing, and going by the book alone lost them.
export function isOfficialSpell(row: { name: string; documentSlug?: string }): boolean {
  return isOfficialOption({ documentSlug: row.documentSlug }) || checklistSpell(row.name) !== null;
}

// The rows a picker offers: the official ones, and whatever the character
// already holds, by id or by name.
export function officialRows<T extends Row & { id?: string }>(
  rows: T[],
  officialOnly: boolean,
  keep: readonly string[] = [],
  official: (row: T) => boolean = isOfficialOption,
): T[] {
  if (!officialOnly) {
    return rows;
  }
  const held = new Set(keep.map(textKey));
  return rows.filter((row) => official(row) || held.has(textKey(row.name)) || (row.id !== undefined && held.has(textKey(row.id))));
}
