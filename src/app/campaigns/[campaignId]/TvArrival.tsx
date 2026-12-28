"use client";

import { useEffect, useRef, useState } from "react";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { SceneTitle } from "@/components/SceneTitle";
import { useT } from "@/lib/locale";
import { skyAbove } from "@/lib/scene/sky-above";
import type { SceneState, TitleCard } from "@/lib/scene/state";

// The map changes with the storyteller's call; its picture first, then the
// name over it. The storyteller may also announce the place with a card of
// its own (show_title), which usually comes in the same moment.
const AFTER_MS = 900;
const SAME_MS = 60_000;

const PART: Record<SceneState["dayPart"], string> = { night: "Night", dawn: "Dawn", morning: "Morning", day: "Day", dusk: "Evening", evening: "Evening" };
const SKY: Partial<Record<string, string>> = { rain: "Rain", storm: "Thunderstorm", snow: "Snow", fog: "Fog" };

// The name of a place across the TV as the party gets there. The card was
// only ever shown when the storyteller thought of it. `busy`: the dice are out,
// and a card over them would hide the roll.
export function TvArrival({ state, busy, onTitleShown }: { state: CampaignState; busy: boolean; onTitleShown: (id: string) => void }) {
  const t = useT();
  const place = state.locations.find((location) => location.isCurrent) ?? null;
  const placeId = place?.id ?? null;
  const [card, setCard] = useState<TitleCard | null>(null);
  const before = useRef(placeId);
  const now = useRef(state);
  useEffect(() => {
    now.current = state;
  });

  useEffect(() => {
    if (before.current === placeId) {
      return;
    }
    before.current = placeId;
    const timer = window.setTimeout(() => {
      const { locations, scene, titleCard, titleCardQueue } = now.current;
      const here = locations.find((location) => location.id === placeId);
      if (!here || [titleCard, ...titleCardQueue].some((other) => other?.title === here.name)) {
        return;
      }
      const kind = here.ambience?.bed ?? null;
      const above = skyAbove(kind, here.mapImage?.scenery?.inside);
      const sky = above === "open" && scene?.weather ? SKY[scene.weather.sky] : undefined;
      const words = scene && above !== "ground" ? [PART[scene.dayPart], sky].flatMap((word) => (word ? [t(word)] : [])) : [];
      setCard({ id: `arrival-${here.id}-${Date.now()}`, title: here.name, subtitle: words.join(", ") || undefined, tone: "plain", at: Date.now() });
    }, AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [placeId, t]);

  // The storyteller's own card for the place this one has just announced.
  const said = useRef<{ title: string; at: number } | null>(null);
  const theirs = state.titleCard;
  useEffect(() => {
    if (card) said.current = { title: card.title, at: card.at };
  }, [card]);
  useEffect(() => {
    if (theirs && said.current?.title === theirs.title && Date.now() - said.current.at < SAME_MS) {
      onTitleShown(theirs.id);
    }
  }, [theirs, onTitleShown]);

  return <SceneTitle card={theirs || busy || state.curtain ? null : card} onShown={() => setCard(null)} />;
}
