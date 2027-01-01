"use client";

import { createContext, useContext, type ReactNode } from "react";

// The campaign whose NPC faces this seat may have painted again: set while
// the table's people are painted, null otherwise, so an enlarged portrait needs no prop through the whole transcript.
const RepaintContext = createContext<string | null>(null);

export function RepaintProvider({ campaignId, children }: { campaignId: string | null; children: ReactNode }) {
  return <RepaintContext.Provider value={campaignId}>{children}</RepaintContext.Provider>;
}

export function useRepaintCampaign(): string | null {
  return useContext(RepaintContext);
}
