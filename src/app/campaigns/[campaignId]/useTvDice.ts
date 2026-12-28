"use client";

import { useEffect, useMemo, useState } from "react";
import type { OverlayRoll } from "@/app/campaigns/[campaignId]/DiceOverlay";
import { TV_DICE_LATE_MS, tvRollers } from "@/app/campaigns/[campaignId]/tv-rolling-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";

// The table's open rolls for the TV: what its dice stage throws
// (DiceOverlay.tsx, the one every seat has), the roll whose number it shows,
// and who is rolling.
export function useTvDice(state: Pick<CampaignState, "recentRolls" | "pendingRolls">) {
  const open = useMemo(() => state.recentRolls.filter(({ roll }) => roll.visibility === "public"), [state.recentRolls]);
  const [thrown, setThrown] = useState<readonly OverlayRoll[]>([]);
  const [staged, setStaged] = useState<OverlayRoll | null>(null);
  // Never cancelled: a roll heard meanwhile must not hold back the one before.
  useEffect(() => {
    window.setTimeout(() => setThrown(open), TV_DICE_LATE_MS);
  }, [open]);
  const rolling = useMemo(() => tvRollers(state.pendingRolls, open, staged?.seq ?? 0), [state.pendingRolls, open, staged]);
  return { thrown, staged, setStaged, rolling };
}
