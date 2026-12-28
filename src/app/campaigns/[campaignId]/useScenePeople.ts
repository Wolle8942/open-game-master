"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { coalesceRefresh } from "@/app/campaigns/[campaignId]/coalesce";
import { stepLimitMs, tellingStep, type TellingStep } from "@/app/campaigns/[campaignId]/told-aloud-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import type { ToldPlace } from "@/app/campaigns/[campaignId]/useToldPlace";
import type { ScenePeopleView } from "@/lib/dm/scene-people";

const NOBODY: ScenePeopleView = { party: [], people: [] };

// Whose faces stand beside the map on the TV. The server says who is there
// (src/lib/dm/scene-people.ts); this asks again whenever the story may have
// changed it, and keeps someone new back until the passage that shows them
// has been read out, so the screen never runs ahead of the narrator. One who
// speaks up in it is there from their first word, their name still to come.
// While the scene is ahead of the voice, it is the voice's place they stand
// at (useToldPlace.ts).
export function useScenePeople(campaignId: string, state: CampaignState, { placeId, asOf }: ToldPlace): ScenePeopleView {
  // By the passage asked about: an answer for the place before, coming late,
  // is not taken for this one's.
  const [answers, setAnswers] = useState<Readonly<Record<string, ScenePeopleView>>>({});
  const [view, setView] = useState(NOBODY);
  const about = asOf ?? "";
  const answer = answers[about];
  if (answer && answer !== view) {
    setView(answer);
  }
  const refresh = useMemo(
    () =>
      coalesceRefresh(
        async () => {
          const response = await fetch(`/api/campaigns/${campaignId}/scene-people${about ? `?asOf=${encodeURIComponent(about)}` : ""}`);
          // An older host has no such list, and its TV keeps the map alone.
          return response.ok ? response.text() : null;
        },
        (body) => setAnswers((before) => ({ ...before, [about]: JSON.parse(body) as ScenePeopleView })),
      ),
    [campaignId, about],
  );
  const newest = state.messages.at(-1);
  const place = state.locations.find((location) => location.isCurrent)?.id;
  const party = state.campaign?.party;
  // The GM's status too: a turn's last tools can move somebody after its
  // passage has landed, and nothing else tells a player's screen of that.
  // Nothing was told at the place shown since this screen came up: who stood
  // there stays, rather than the people of the place to come.
  const between = placeId !== null && placeId !== place && asOf === null;
  useEffect(() => {
    if (!between) {
      void refresh();
    }
  }, [refresh, between, newest, place, party, state.cast, state.sheets.length, state.dmStatus]);

  // The passages this screen found on the table as it loaded were told
  // before it came, but for one still being read.
  const [old] = useState(() => new Set(state.messages.filter((message) => state.narrationHeard[message.id] !== "playing").map((message) => message.id)));
  const [told, setTold] = useState<ReadonlySet<string>>(new Set());
  const steps = useRef(new Map<string, { step: TellingStep; since: number }>());
  const { messages, narrationHeard, narrationStatus, narrationAudio, latestTts } = state;
  const voiced = Boolean(state.campaign?.gameSettings?.ttsEnabled);
  const waiting = useMemo(
    () =>
      [...new Set(view.people.flatMap((person) => person.shownIn ?? []))].flatMap((id) => {
        const message = old.has(id) || told.has(id) ? undefined : messages.find((each) => each.id === id);
        if (!message) {
          return [];
        }
        const audible = Boolean(narrationAudio[id]) || latestTts?.messageId === id;
        const step = tellingStep({ voiced, heard: narrationHeard[id], making: narrationStatus[id]?.state, audible });
        return step === "told" ? [] : [{ id, step, limit: stepLimitMs(step, message.content.length) }];
      }),
    [view, old, told, messages, voiced, narrationHeard, narrationStatus, narrationAudio, latestTts],
  );
  useEffect(() => {
    const timers = waiting.map(({ id, step, limit }) => {
      const at = steps.current.get(id);
      const since = at?.step === step ? at.since : Date.now();
      steps.current.set(id, { step, since });
      return window.setTimeout(() => setTold((current) => new Set(current).add(id)), Math.max(0, since + limit - Date.now()));
    });
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [waiting]);

  // Everyone the narration has spoken for on this screen.
  const [voices, setVoices] = useState<ReadonlySet<string>>(new Set());
  const voice = state.narrationSpeaker?.id;
  if (voice && !voices.has(voice)) {
    setVoices(new Set([...voices, voice]));
  }

  return useMemo(() => {
    const untold = new Set(waiting.map(({ id }) => id));
    return {
      party: view.party,
      people: view.people.flatMap((person) => {
        if (!person.shownIn || !untold.has(person.shownIn)) {
          return [person];
        }
        return voices.has(person.id) ? [{ ...person, name: "" }] : [];
      }),
    };
  }, [view, waiting, voices]);
}
