// What the TV's level-up shows and when (TvLevelUp.tsx). Pure, so
// scripts/test-tv-level-up.mjs loads it directly.
import type { CharacterSheet, SheetFeature } from "@/lib/schemas/sheet";
import { levelForXp } from "@/lib/srd";
import { textKey } from "@/lib/language/text-logic";

type Leveler = Pick<CharacterSheet, "id" | "level" | "xp" | "isCompanion">;

const earned = (sheet: Pick<Leveler, "xp">) => Math.min(20, levelForXp(sheet.xp));

// A level earned and not taken yet: its player still has the choices to make.
// A companion's level is the server's to take, and nobody waits on it.
export function owedLevel(sheet: Leveler): number | null {
  return !sheet.isCompanion && earned(sheet) > sheet.level ? sheet.level + 1 : null;
}

export type Climb<T> = { id: string; before: T };

// What a new read of the sheets brought: the heroes whose experience has just
// earned a level, and those who have just taken one, each with the sheet as
// it stood before. A hero seen for the first time brings neither.
export function climbs<T extends Leveler>(before: readonly T[], now: readonly T[]): { earned: string[]; taken: Climb<T>[] } {
  const found: { earned: string[]; taken: Climb<T>[] } = { earned: [], taken: [] };
  for (const sheet of now) {
    const old = before.find((each) => each.id === sheet.id);
    if (!old || sheet.isCompanion) continue;
    if (earned(sheet) > earned(old) && owedLevel(sheet) !== null) found.earned.push(sheet.id);
    if (sheet.level > old.level) found.taken.push({ id: sheet.id, before: old });
  }
  return found;
}

export type Gain =
  | { kind: "feature"; name: string; classId: string }
  | { kind: "subclass" | "feat" | "spell"; name: string; classId: string }
  | { kind: "slots"; from: number; to: number };

type Grown = Pick<CharacterSheet, "class" | "subclass" | "classes" | "features" | "feats" | "spellcasting">;

function spellsOf({ spellcasting }: Grown): string[] {
  // A prepared list is chosen anew every day, so it is no news; the spells a
  // caster keeps are.
  return spellcasting ? [...spellcasting.cantrips, ...spellcasting.known, ...(spellcasting.spellbook ?? [])] : [];
}

function slotsOf({ spellcasting }: Grown): number {
  return spellcasting ? Object.values(spellcasting.slots).reduce((sum, slot) => sum + slot.max, spellcasting.pact?.max ?? 0) : 0;
}

function subclassesOf(sheet: Grown): { classId: string; name: string }[] {
  const split = sheet.classes?.length ? sheet.classes.map((entry) => ({ classId: entry.id, name: entry.subclass })) : [{ classId: sheet.class, name: sheet.subclass }];
  return split.filter((entry) => entry.name);
}

function fresh<T>(before: readonly T[], now: readonly T[], key: (each: T) => string): T[] {
  const held = new Set(before.map(key));
  return now.filter((each) => !held.has(key(each)) && held.add(key(each)));
}

// "Fighting Style" beside the "Fighting Style: Archery" just picked for it,
// or "Eldritch Invocations" beside an "Invocation: Devil's Sight", says less
// than the pick does.
function saidByPick(feature: SheetFeature, picks: readonly SheetFeature[]): boolean {
  return picks.some((pick) => pick.name.includes(":") && textKey(feature.name).includes(textKey(pick.name.split(":")[0])));
}

// What a level brought, what the player chose for it first.
export function gainsOf(before: Grown, now: Grown): Gain[] {
  const features = fresh(before.features, now.features, (feature) => textKey(feature.name)).filter((feature) => feature.source === "class" || feature.source === "choice");
  const picks = features.filter((feature) => feature.source === "choice");
  const given = features.filter((feature) => feature.source === "class" && !saidByPick(feature, picks));
  const named = (kind: "subclass" | "feat" | "spell", name: string, classId = now.class): Gain => ({ kind, name, classId });
  const feature = ({ name, classId }: SheetFeature): Gain => ({ kind: "feature", name, classId: classId ?? now.class });
  const [from, to] = [slotsOf(before), slotsOf(now)];
  return [
    ...fresh(subclassesOf(before), subclassesOf(now), (entry) => `${entry.classId} ${textKey(entry.name)}`).map((entry) => named("subclass", entry.name, entry.classId)),
    ...picks.map(feature),
    ...fresh(before.feats, now.feats, textKey).map((name) => named("feat", name)),
    ...fresh(spellsOf(before), spellsOf(now), textKey).map((name) => named("spell", name)),
    ...given.map(feature),
    ...(to > from ? [{ kind: "slots" as const, from, to }] : []),
  ];
}

// How a class's magic looks. Every class has one of three pictures in a
// colour of its own.
export type Look = { magic: "blades" | "vines" | "stars"; colour: string };

const LOOKS: Record<string, Look> = {
  warlock: { magic: "blades", colour: "165,90,255" },
  fighter: { magic: "blades", colour: "120,170,255" },
  paladin: { magic: "blades", colour: "255,205,110" },
  barbarian: { magic: "blades", colour: "255,96,64" },
  rogue: { magic: "blades", colour: "120,225,190" },
  ranger: { magic: "vines", colour: "110,215,240" },
  druid: { magic: "vines", colour: "130,225,120" },
  bard: { magic: "stars", colour: "255,130,205" },
  cleric: { magic: "stars", colour: "255,225,150" },
  monk: { magic: "stars", colour: "120,235,215" },
  sorcerer: { magic: "stars", colour: "255,120,90" },
  wizard: { magic: "stars", colour: "110,160,255" },
};

export function lookOf(classId: string): Look {
  return LOOKS[classId] ?? { magic: "stars", colour: "150,190,255" };
}

// A rule's first sentence, for a card read across a room.
export function firstSentence(text: string): string {
  const plain = text.replace(/[*_#`]+/g, "").replace(/\s+/g, " ").trim();
  return /^.{12,}?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
}
