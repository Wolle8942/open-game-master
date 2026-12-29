// Who lies in a fight, and how: dead, or alive and senseless. One answer for
// every row of faces (the initiative rail, the ribbon, the order lists, the
// TV), so a foe knocked out is never read as a corpse on one of them.
//
// Unconscious is the condition, whatever laid it: a blow meant to knock out,
// a spell's sleep, a hero dying at 0 hit points. Pure.
import { isConditionNamed } from "@/lib/srd/feature-names";
import { conditionsOf } from "@/lib/dm/vitals-logic";

export type Fallen = "dead" | "unconscious";

type FoeRow = { id: string; status: "alive" | "dead" | "fled"; conditions: string[]; knockedOut?: boolean };
type SheetRow = { id: string; conditions: string[]; currentHp: number; deathSaves?: { dead: boolean } | null };

export const senseless = (conditions: readonly string[]) => conditions.some((entry) => isConditionNamed(entry, "unconscious"));

export function foeFallen(foe: Omit<FoeRow, "id">): Fallen | null {
  if (foe.status === "dead") return "dead";
  return foe.status === "alive" && (foe.knockedOut || senseless(foe.conditions)) ? "unconscious" : null;
}

export function heroFallen(sheet: Omit<SheetRow, "id">): Fallen | null {
  if (sheet.deathSaves?.dead) return "dead";
  return senseless(conditionsOf(sheet)) ? "unconscious" : null;
}

export type FallenLookup = (entry: { id: string; kind: string }) => Fallen | null;

export function fallenLookup(foes: readonly FoeRow[], sheets: readonly SheetRow[]): FallenLookup {
  const lying = new Map<string, Fallen | null>([
    ...foes.map((foe) => [foe.id, foeFallen(foe)] as const),
    ...sheets.map((sheet) => [sheet.id, heroFallen(sheet)] as const),
  ]);
  return (entry) => lying.get(entry.id) ?? null;
}
