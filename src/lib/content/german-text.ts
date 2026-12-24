// Server-only data registration for the German readings, which
// scripts/build-reading-de.mjs writes (src/lib/content/reading-de/README.md).
import { publicationReaders, type PublicationLoaders } from "./published-text";

const loaders: PublicationLoaders = {
  classes: () => import("./reading-de/classes.json"),
  archetypes: () => import("./reading-de/archetypes.json"),
  spells: () => import("./reading-de/spells.json"),
  items: () => import("./reading-de/items.json"),
  races: () => import("./reading-de/races.json"),
  backgrounds: () => import("./reading-de/backgrounds.json"),
  feats: () => import("./reading-de/feats.json"),
  monsters: () => import("./reading-de/monsters.json"),
  hazards: () => import("./reading-de/hazards.json"),
};

export const { entries: germanEntries, entry: germanEntry, features: germanFeatures } = publicationReaders(loaders);
