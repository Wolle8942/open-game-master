// Who the TV says is rolling (table/page.tsx): the ones the table waits on
// with a roll in hand, and the ones whose dice are still in the air on this
// screen. Only what is rolled in the open: that somebody rolls in secret is a
// hint too. Pure.

import type { PendingRoll } from "@/app/campaigns/[campaignId]/useCampaignStream";
import type { StoredRoll } from "@/lib/db/rolls";

// Cards that ask their player something and wait on no dice of theirs: a
// reaction before somebody else's roll, the question before an opportunity
// attack.
const ASKS: ReadonlySet<string> = new Set(["watch", "opportunity"]);

// The TV throws a roll this much later than it hears of it, so the player who
// rolled sees it land on their own device first.
export const TV_DICE_LATE_MS = 900;

export type TvRoll = { roll: Pick<StoredRoll, "characterId" | "visibility">; seq: number };

export function tvRollers(
  pending: ReadonlyArray<Pick<PendingRoll, "characterId" | "parkedFor" | "visibility" | "watch">>,
  rolls: readonly TvRoll[],
  // The last roll this screen has shown the number of.
  shownSeq: number,
): Set<string> {
  const waiting = pending.filter((card) => card.visibility === "public" && !card.watch && !ASKS.has(card.parkedFor ?? "")).map((card) => card.characterId);
  const inTheAir = rolls.filter(({ roll, seq }) => seq > shownSeq && roll.visibility === "public").map(({ roll }) => roll.characterId);
  return new Set([...waiting, ...inTheAir].filter((id): id is string => Boolean(id)));
}
