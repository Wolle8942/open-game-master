"use client";

import { useMemo } from "react";
import { TvArrival } from "@/app/campaigns/[campaignId]/TvArrival";
import { TvFound } from "@/app/campaigns/[campaignId]/TvFound";
import { TvPlace } from "@/app/campaigns/[campaignId]/TvPlace";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { useScenePeople } from "@/app/campaigns/[campaignId]/useScenePeople";
import { conditionWord } from "@/lib/battlemap/hand-display";
import { useLocale, useT } from "@/lib/locale";
import { speakerFaces } from "@/lib/speaker-faces";

// The TV's place view with whoever is there beside it. Its own component so
// that nothing is asked for while a fight has the screen.
export function TvPlaceWithPeople({ campaignId, state, onTitleShown }: { campaignId: string; state: CampaignState; onTitleShown: (id: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const { party, people } = useScenePeople(campaignId, state);
  const heroes = useMemo(() => {
    const sheets = new Map(state.sheets.map((sheet) => [sheet.id, sheet]));
    return party.flatMap((id) => {
      const sheet = sheets.get(id);
      if (!sheet) {
        return [];
      }
      const conditions = [
        ...(sheet.exhaustion > 0 ? [t("Exhaustion {level}", { level: sheet.exhaustion })] : []),
        ...sheet.conditions.map((condition) => conditionWord(condition, t, locale)),
      ];
      return [{ id, name: sheet.name, faces: speakerFaces({ kind: "pc", id, name: sheet.name }, sheets) ?? [], health: { current: sheet.currentHp, max: sheet.maxHp, conditions } }];
    });
  }, [party, state.sheets, t, locale]);
  const others = useMemo(() => people.map(({ id, name, portraitUrl }) => ({ id, name, faces: [portraitUrl] })), [people]);
  return (
    <>
      <TvPlace
        locations={state.locations}
        mediaStatus={state.mediaStatus}
        genre={state.campaign?.gameSettings?.genre}
        scene={state.scene ?? null}
        party={heroes}
        people={others}
      />
      <TvFound state={state} />
      <TvArrival state={state} onTitleShown={onTitleShown} />
    </>
  );
}
