"use client";

import { heroFallen, senseless } from "@/lib/battlemap/fallen";
import { useMemo } from "react";
import { TvArrival } from "@/app/campaigns/[campaignId]/TvArrival";
import { TvFound } from "@/app/campaigns/[campaignId]/TvFound";
import { TvPlace } from "@/app/campaigns/[campaignId]/TvPlace";
import { owedLevel } from "@/app/campaigns/[campaignId]/tv-level-up-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { useScenePeople } from "@/app/campaigns/[campaignId]/useScenePeople";
import { useSpeakingFace } from "@/app/campaigns/[campaignId]/useSpeakingFace";
import { useTvScene } from "@/app/campaigns/[campaignId]/useTvScene";
import type { ToldPlace } from "@/app/campaigns/[campaignId]/useToldPlace";
import { conditionWord } from "@/lib/battlemap/hand-display";
import { useLocale, useT } from "@/lib/locale";
import { speakerFaces } from "@/lib/speaker-faces";

// The TV's place view with whoever is there beside it. Its own component so
// that nothing is asked for while a fight has the screen.
export function TvPlaceWithPeople({ campaignId, state, told, rolling, onTitleShown }: { campaignId: string; state: CampaignState; told: ToldPlace; rolling: ReadonlySet<string>; onTitleShown: (id: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const speaking = useSpeakingFace(state.narrationSpeaker);
  const { party, people } = useScenePeople(campaignId, state, told);
  const pictures = useTvScene(state, told);
  const heroes = useMemo(() => {
    const sheets = new Map(state.sheets.map((sheet) => [sheet.id, sheet]));
    return party.flatMap((id) => {
      const sheet = sheets.get(id);
      if (!sheet) {
        return [];
      }
      const fallen = heroFallen(sheet);
      const conditions = [
        ...(fallen === "dead" ? [t("Dead")] : fallen && !senseless(sheet.conditions) ? [t("Unconscious")] : []),
        ...(sheet.exhaustion > 0 ? [t("Exhaustion {level}", { level: sheet.exhaustion })] : []),
        ...sheet.conditions.map((condition) => conditionWord(condition, t, locale)),
      ];
      return [{ id, name: sheet.name, faces: speakerFaces({ kind: "pc", id, name: sheet.name }, sheets) ?? [], health: { current: sheet.currentHp, max: sheet.maxHp, temp: sheet.tempHp ?? 0, conditions }, rolling: rolling.has(id), fallen, level: sheet.level, levelUp: owedLevel(sheet) !== null }];
    });
  }, [party, state.sheets, rolling, t, locale]);
  const others = useMemo(() => people.map(({ id, name, portraitUrl }) => ({ id, name, faces: [portraitUrl] })), [people]);
  return (
    <>
      <TvPlace
        locations={state.locations}
        placeId={told.placeId}
        mediaStatus={state.mediaStatus}
        genre={state.campaign?.gameSettings?.genre}
        scene={state.scene ?? null}
        party={heroes}
        people={others}
        speaking={speaking}
        pictures={pictures}
      />
      <TvFound state={state} busy={rolling.size > 0} />
      <TvArrival state={state} placeId={told.placeId} busy={rolling.size > 0} onTitleShown={onTitleShown} />
    </>
  );
}
