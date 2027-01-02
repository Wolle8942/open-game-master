"use client";

import { useEffect, useMemo, useState } from "react";
import { tvScene } from "@/app/campaigns/[campaignId]/tv-scene-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import type { ToldPlace } from "@/app/campaigns/[campaignId]/useToldPlace";
import { isNarration } from "@/lib/dm/ooc-question";

// The story's picture on the TV and the one it takes over from, newest last:
// none while the map has the screen. A picture comes on only once it can be
// drawn whole, and the one before stays until then.
export function useTvScene(state: CampaignState, { placeId, untold }: ToldPlace): readonly string[] {
  const { messages, campaign } = state;
  const split = Boolean(campaign?.party?.away?.length);
  const staged = Boolean(campaign?.settings.imageGenerationEnabled && campaign.settings.autoImages);
  const wanted = useMemo(
    () =>
      tvScene({
        told: messages
          .filter((message) => isNarration(message) && !untold.has(message.id))
          .map((message) => ({
            place: message.toldAtId ?? "",
            // A pop scare's picture had its moment, full screen.
            url: message.imageRequest?.scare ? null : (message.generatedImage?.url ?? null),
            coming: Boolean(message.imageRequest?.needed && !message.imageRequest.scare && !message.generatedImage),
          })),
        place: placeId ?? "",
        split,
        staged,
      }),
    [messages, untold, placeId, split, staged],
  );
  const [shown, setShown] = useState<readonly string[]>([]);
  if (wanted === null && shown.length) {
    setShown([]);
  }
  useEffect(() => {
    if (wanted === null) {
      return;
    }
    let gone = false;
    const picture = new Image();
    picture.src = wanted;
    picture.decode().then(
      () => {
        if (!gone) {
          setShown((before) => (before.at(-1) === wanted ? before : [...before.filter((url) => url !== wanted).slice(-1), wanted]));
        }
      },
      // A file that will not load leaves what is there.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [wanted]);
  return shown;
}
