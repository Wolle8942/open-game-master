"use client";

import { useEffect } from "react";
import { momentKey } from "@/lib/dm/board-voices";
import { textKey } from "@/lib/language/text-logic";

// The sounds an addon's board view brings with its pictures
// (docs/addons/extension-points.md, "Messages"). The view says which moments
// it has a sound for, and when each one plays; this page plays it, through
// the same player, volume and mute as the table's own cues, so a view never
// sounds where the table is silent. The table's cue for such a moment stays
// quiet on this screen, or the two would sound together.
//
// The TV view has no player. It hands both on to the screens that have one
// (src/lib/dm/board-voices.ts), and they leave their own cue and their own
// board's sound out for what the TV sounds.
//
// At module level, as outcomeHold.ts is: the board's frame speaks and the
// table's audio listens, and neither knows the other.

type Moment = { kind: string; spell?: string };
type BoardSound = { addonId: string; file: string; url: string; of?: string };

const voiced = new Map<symbol, ReadonlySet<string>>();
const listeners = new Set<(url: string) => void>();

// How often the TV repeats its word, well within VOICES_HOLD_MS.
const SAY_MS = 10_000;

let relay: { campaignId: string; screen: string } | null = null;

// A window nobody sees draws nothing, so its view has no sound to give.
const unseen = () => typeof document !== "undefined" && document.hidden;

function send(body: Record<string, unknown>, keepalive = false) {
  if (!relay) return;
  // A sound that is lost costs the table one sound, nothing else.
  void fetch(`/api/campaigns/${relay.campaignId}/board-sound`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ screen: relay.screen, ...body }),
    keepalive,
  }).catch(() => undefined);
}

let said = false;

function sayVoices(leaving = false) {
  const moments = leaving || unseen() ? [] : [...new Set([...voiced.values()].flatMap((set) => [...set]))];
  if (!moments.length && !said) return;
  said = moments.length > 0;
  send({ moments }, leaving);
}

// On the TV view: its board's sounds go to the screens that play the table's.
export function useBoardSoundRelay(campaignId: string) {
  useEffect(() => {
    relay = { campaignId, screen: Math.random().toString(36).slice(2) || "tv" };
    const say = () => sayVoices();
    const leave = () => sayVoices(true);
    const timer = window.setInterval(say, SAY_MS);
    document.addEventListener("visibilitychange", say);
    window.addEventListener("pagehide", leave);
    say();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", say);
      window.removeEventListener("pagehide", leave);
      leave();
      relay = null;
    };
  }, [campaignId]);
}

// A view on this screen has its own sound for these moments. Returns what to
// call as the view leaves or says something else.
export function boardVoices(moments: readonly string[]): () => void {
  const view = Symbol("board view");
  voiced.set(view, new Set(moments.map(textKey)));
  sayVoices();
  return () => {
    voiced.delete(view);
    sayVoices();
  };
}

export function boardHasSoundFor(moment: Moment): boolean {
  const key = momentKey(moment);
  return !unseen() && [...voiced.values()].some((moments) => moments.has(key));
}

// `voicedByTv`: the effect the sound belongs to already sounds from the TV.
export function playBoardSound({ addonId, file, url, of }: BoardSound, voicedByTv: boolean): void {
  if (relay) {
    send({ addonId, file });
  } else if (!of || !voicedByTv) {
    for (const listener of listeners) listener(url);
  }
}

export function onBoardSound(listener: (url: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
