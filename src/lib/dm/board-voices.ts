import type { FxEvent } from "@/lib/battlemap/fx-plan";
import { textKey } from "@/lib/language/text-logic";

// The TV that brings its own sounds. The TV view (/table) plays no sound; the
// table's audio is another screen's. When a board view on the TV has sounds
// for its spells (docs/addons/extension-points.md, "voices" and "sound"), it
// says so here and hands each one on as it draws it, and the screens that do
// play the table's audio sound that in place of the table's own cue. One TV
// at a time, and only while it keeps saying so: a TV switched off mid-fight
// must not leave the table silent.
declare global {
  var __odmBoardVoices: Map<string, { screen: string; moments: ReadonlySet<string>; until: number }> | undefined;
}

// How long one word from the TV holds. It repeats itself well within this
// (boardSounds.ts, SAY_MS).
export const VOICES_HOLD_MS = 25_000;

// A spell by its name, and what is no named spell by its kind ("kind:heal").
export function momentKey(moment: { kind: string; spell?: string }): string {
  return textKey(moment.spell || `kind:${moment.kind}`);
}

function current(campaignId: string, now: number) {
  const voices = globalThis.__odmBoardVoices?.get(campaignId);
  return voices && voices.until > now ? voices : null;
}

// An empty list takes the word back.
export function announceVoices(campaignId: string, screen: string, moments: readonly string[], now = Date.now()): void {
  const all = (globalThis.__odmBoardVoices ??= new Map());
  const holder = current(campaignId, now);
  if (holder && holder.screen !== screen) {
    return;
  }
  if (moments.length) {
    all.set(campaignId, { screen, moments: new Set(moments.map(textKey)), until: now + VOICES_HOLD_MS });
  } else {
    all.delete(campaignId);
  }
}

export function tvVoices(campaignId: string, fx: Pick<FxEvent, "kind" | "spell">, now = Date.now()): boolean {
  return current(campaignId, now)?.moments.has(momentKey(fx)) ?? false;
}

export function isVoicingScreen(campaignId: string, screen: string, now = Date.now()): boolean {
  return current(campaignId, now)?.screen === screen;
}
