"use client";

import { useEffect, useState } from "react";
import type { TitleCard } from "@/lib/scene/state";

// The storyteller's title card on the TV, kept while the voice is still at
// the place before (useToldPlace.ts). It counts as put up when it is let go:
// a card a minute old is otherwise history (SceneTitle.tsx).
export function useHeldTitle(card: TitleCard | null, held: boolean): TitleCard | null {
  const [kept, setKept] = useState<{ id: string; at: number | null } | null>(null);
  const id = card?.id ?? null;
  if (held && id && kept?.id !== id) {
    setKept({ id, at: null });
  }
  const letGo = !held && kept !== null && kept.id === id && kept.at === null;
  useEffect(() => {
    if (!letGo) {
      return;
    }
    const timer = window.setTimeout(() => setKept((before) => before && { ...before, at: Date.now() }), 0);
    return () => window.clearTimeout(timer);
  }, [letGo]);
  if (!card || held || letGo) {
    return null;
  }
  return kept?.id === id && kept.at !== null ? { ...card, at: kept.at } : card;
}
