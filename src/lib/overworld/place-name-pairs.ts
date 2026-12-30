// One place of a published world under the names its translations give it
// ("Waterdeep" is "Tiefwasser" in the German books). A story told in German
// says either, and the record held both as two cities with a road between
// them. Read only when no place on record has the name as written, and only
// for whole names, so a missing pair leaves things as they were. Pure.
import { textKey } from "../language/text-logic.ts";

const SAME_PLACE: ReadonlyArray<readonly string[]> = [
  ["Waterdeep", "Tiefwasser", "Eauprofonde", "Aguas Profundas"],
  ["Baldur's Gate", "Baldurs Tor", "Porte de Baldur", "Puerta de Baldur"],
  ["Neverwinter", "Niewinter", "Padhiver", "Nuncainvierno"],
  ["Silverymoon", "Silbrigmond", "Lunargent", "Luna Plateada"],
  ["Candlekeep", "Kerzenburg", "Candelero"],
  ["Daggerford", "Dolchfurt"],
  ["Icewind Dale", "Eiswindtal", "Valbise", "Valle del Viento Helado"],
  ["Sword Coast", "Schwertküste", "Côte des Épées", "Costa de la Espada"],
  ["North Ward", "Nordviertel"],
  ["Sea Ward", "Seeviertel"],
  ["Castle Ward", "Burgviertel"],
  ["Trades Ward", "Handelsviertel"],
  ["Southern Ward", "Südviertel"],
  ["Dock Ward", "Hafenviertel"],
  ["Field Ward", "Feldviertel"],
  ["City of the Dead", "Stadt der Toten"],
  ["Trollskull Alley", "Trollschädelgasse"],
  ["Yawning Portal", "Gähnendes Portal", "Gähnende Portal", "Zum Gähnenden Portal"],
];

// The names are looked up without an article in front: "die Schwertküste".
const ARTICLE = /^(?:the|der|die|das|la|le|el) /;
const bare = (name: string) => textKey(name).replace(ARTICLE, "");

const GROUP_OF = new Map(SAME_PLACE.flatMap((names, group) => names.map((name) => [bare(name), group] as const)));

export function translatedPlaceName(a: string, b: string): boolean {
  const group = GROUP_OF.get(bare(a));
  return group !== undefined && group === GROUP_OF.get(bare(b));
}
