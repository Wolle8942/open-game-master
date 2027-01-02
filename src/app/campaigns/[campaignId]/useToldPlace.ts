"use client";

import { useEffect, useMemo, useState } from "react";
import { tellingStep } from "@/app/campaigns/[campaignId]/told-aloud-logic";
import { placeStep, READER_LOST_MS } from "@/app/campaigns/[campaignId]/tv-place-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";

export type ToldPlace = {
  // The place the voice is at, by id.
  placeId: string | null;
  // The passage last told there while the scene is already elsewhere, else
  // null: whose faces stand beside the map is asked as of it.
  asOf: string | null;
  // See PlaceStep.
  held: boolean;
  // The passages not yet read out to their end, by id.
  untold: ReadonlySet<string>;
};

const WRITING: ReadonlySet<CampaignState["dmStatus"]> = new Set(["thinking", "rolling", "narrating"]);

// The TV's place, following the voice (tv-place-logic.ts).
export function useToldPlace(state: CampaignState): ToldPlace {
  const { loading, messages, narrationHeard, narrationStatus, narrationAudio, narrationSpeaker, latestTts, locations } = state;
  const voiced = Boolean(state.campaign?.gameSettings?.ttsEnabled);
  // What was on the table as this screen came up was told before it, but for
  // a passage still being read. Null until the table is there.
  const [told, setTold] = useState<ReadonlySet<string> | null>(null);
  const [shown, setShown] = useState("");
  const current = locations.find((location) => location.isCurrent)?.id ?? "";
  if (told === null && !loading) {
    setTold(new Set(messages.filter((message) => narrationHeard[message.id] !== "playing").map((message) => message.id)));
  }

  const untold = useMemo(
    () =>
      messages.flatMap((message) => {
        if (message.authorType !== "dm" || !told || told.has(message.id)) {
          return [];
        }
        const { id } = message;
        const audible = Boolean(narrationAudio[id]) || latestTts?.messageId === id;
        const step = tellingStep({ voiced, heard: narrationHeard[id], making: narrationStatus[id]?.state, audible });
        return step === "told" ? [] : [{ id, place: message.toldAtId ?? "", length: message.content.length, step }];
      }),
    [messages, told, voiced, narrationHeard, narrationStatus, narrationAudio, latestTts],
  );
  const step = placeStep({
    shown,
    current,
    known: locations.some((location) => location.id === shown),
    untold,
    reading: narrationSpeaker?.messageId ?? "",
    writing: voiced && WRITING.has(state.dmStatus),
  });
  if (step.place !== shown) {
    setShown(step.place);
  }

  // A passage that is over stays over, whoever plays it again.
  const over = told ? messages.filter(({ id, authorType }) => authorType === "dm" && !told.has(id) && (step.passed.includes(id) || !untold.some((each) => each.id === id))) : [];
  if (told && over.length) {
    setTold(new Set([...told, ...over.map((message) => message.id)]));
  }

  const waits = step.wait !== null;
  const waitsOn = step.wait?.id ?? null;
  const waitsAt = step.wait?.step ?? null;
  const limit = step.wait?.ms ?? 0;
  useEffect(() => {
    if (!waits) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (waitsOn === null) {
        setShown(current);
      } else {
        setTold((before) => new Set([...(before ?? []), waitsOn]));
      }
    }, limit);
    return () => window.clearTimeout(timer);
  }, [waits, waitsOn, waitsAt, limit, current]);

  // Every report of the reader's starts this anew.
  useEffect(() => {
    if (!narrationSpeaker?.messageId) {
      return;
    }
    const { messageId } = narrationSpeaker;
    const timer = window.setTimeout(() => setTold((before) => new Set([...(before ?? []), messageId])), READER_LOST_MS);
    return () => window.clearTimeout(timer);
  }, [narrationSpeaker]);

  const placeId = step.place || null;
  const asOf = useMemo(() => {
    if (!placeId || placeId === current) {
      return null;
    }
    const ahead = new Set(untold.filter((passage) => passage.id !== narrationSpeaker?.messageId).map((passage) => passage.id));
    return messages.findLast((message) => message.authorType === "dm" && message.toldAtId === placeId && !ahead.has(message.id))?.id ?? null;
  }, [placeId, current, messages, untold, narrationSpeaker?.messageId]);
  const ahead = useMemo(() => new Set(untold.map((passage) => passage.id)), [untold]);
  return { placeId, asOf, held: step.held, untold: ahead };
}
