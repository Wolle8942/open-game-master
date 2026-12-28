import { classFeatureName, contentName } from "@/lib/content/names";
import type { Locale } from "@/lib/i18n/translate";
import { optionFeatureName, optionPicksSpells, type OptionKind } from "@/lib/srd/options";

// A class option's own name ("Agonizing Blast", "Archery") in the reader's
// language. The name maps key it as the sheet stores it, under its prefix
// ("Invocation: Agonizing Blast"), so the prefix is put on for the lookup
// and taken off what comes back. Display only: a pick is always sent by its
// English name.
export function prefixedOptionLabel(classId: string, stored: string, name: string, locale: Locale): string {
  const shown = classFeatureName(classId, stored, locale);
  return shown === stored ? name : shown.slice(shown.indexOf(": ") + 1).trim();
}

export function optionLabel(classId: string, kind: OptionKind, name: string, locale: Locale): string {
  return optionPicksSpells(kind) ? contentName("spells", name, locale) : prefixedOptionLabel(classId, optionFeatureName(kind, name), name, locale);
}
