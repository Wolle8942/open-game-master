// Vague enemy health states, the only HP signal clients ever receive.
// Dependency-free so client components can import it.

export type HealthState = "healthy" | "wounded" | "bloodied" | "near death" | "unconscious" | "dead";

// `alive`: the creature lives, whatever its hit points. One knocked out, or a
// troll waiting to regenerate, lies at 0 and is no corpse: read off the hit
// points alone, every screen and the narrator were told it was dead.
export function healthState(currentHp: number, maxHp: number, alive = false): HealthState {
  if (currentHp <= 0) {
    return alive ? "unconscious" : "dead";
  }
  const ratio = currentHp / Math.max(1, maxHp);
  if (ratio <= 0.25) {
    return "near death";
  }
  if (ratio <= 0.5) {
    return "bloodied";
  }
  if (ratio <= 0.75) {
    return "wounded";
  }
  return "healthy";
}

// The word a reader sees for each state, each a literal translator call so
// the catalogs carry it: t(enemy.health) was a key no catalog had, and the
// tracker said "bloodied" at a French table (issue 1494). The board's ring
// words (src/lib/battlemap/health-words.ts) follow other thresholds, so
// these are their own. One knocked out is alive at 0 and told so, not "dead".
export function healthStateLabel(
  t: (key: string, vars?: Record<string, string | number>) => string,
  state: HealthState,
  knockedOut?: boolean,
): string {
  if (knockedOut) {
    return t("knocked out", { context: "table.hand.target.knockedOut" });
  }
  switch (state) {
    case "healthy":
      return t("healthy");
    case "wounded":
      return t("wounded");
    case "bloodied":
      return t("bloodied");
    case "near death":
      return t("near death");
    case "unconscious":
      return t("unconscious");
    default:
      return t("dead");
  }
}

export const HEALTH_COLORS: Record<HealthState, string> = {
  healthy: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  wounded: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  bloodied: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  "near death": "bg-red-500/15 text-red-300 border-red-500/30",
  unconscious: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  dead: "bg-stone-500/15 text-stone-400 border-stone-500/30",
};
