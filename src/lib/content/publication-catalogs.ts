import { hasPublicationCatalog, type PublicationLocale } from "./publication-locales";
import { germanEntries, germanEntry, germanFeatures } from "./german-text";
import type { publicationReaders } from "./published-text";
import { russianEntries, russianEntry, russianFeatures } from "./russian-text";

const catalogs: Record<PublicationLocale, ReturnType<typeof publicationReaders>> = {
  de: { entry: germanEntry, entries: germanEntries, features: germanFeatures },
  ru: { entry: russianEntry, entries: russianEntries, features: russianFeatures },
};

export function publicationCatalog(locale: string) {
  return hasPublicationCatalog(locale) ? catalogs[locale] : undefined;
}
