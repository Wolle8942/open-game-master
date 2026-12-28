// Work the end of a turn would wait for one step after the other, started
// together the moment the narrator's reply is written. With an agent program
// as the reader each check is a program run of its own, and the table heard
// nothing until the last of them was back: the claims read, then the state
// guard, then the item read, then the first sound of the voice.
//
// Nothing here decides anything. Each check is still asked, in its place and
// in its own words, by the turn itself; it finds the answer already on its
// way when the passage it asks about is the one read ahead, and asks anew
// when an earlier check changed it.

import type { Campaign } from "@/lib/db/campaigns";
import type { DmTurn } from "@/lib/db/dm-turns";
import { utilityOnAgentProgram } from "@/lib/dm/model";
import { utilityReader, type StateReader } from "@/lib/dm/npc-state-guard";
import { modelTextLines } from "@/lib/dm/speech-lines";
import { getActiveEncounter } from "@/lib/db/encounters";
import { repeatsEarlierNarration } from "@/lib/dm/narration-tidy-logic";
import { mostlyEnglishNarration } from "@/lib/language/text-logic";
import { lineViolations } from "@/lib/dm/safety-lines-logic";
import { recentGmNarrations } from "@/lib/dm/turn-context";
import { forgetOpening, speakOpening, voiceOpeningAhead } from "@/lib/tts";
import { settledOpening } from "@/lib/tts-opening-logic";

// Only where the readers run beside each other: a local model server reads
// one prompt at a time, and a second question would only push the first's
// prompt out of its cache.
export function readsAhead(campaign: Campaign): boolean {
  return utilityOnAgentProgram(campaign.settings);
}

// The state guard's reader for one turn, asking each question once: the same
// question while its answer is on the way, or after it came, is that answer.
// A read that failed is not kept.
export function stateReaderOnce(campaign: Campaign, turn: DmTurn, read: StateReader = utilityReader(campaign, turn)): StateReader {
  const asked = new Map<string, Promise<string | null>>();
  return (messages) => {
    const key = JSON.stringify(messages);
    const known = asked.get(key);
    if (known) {
      return known;
    }
    const answer = read(messages).then((reply) => {
      if (reply === null) {
        asked.delete(key);
      }
      return reply;
    });
    asked.set(key, answer);
    return answer;
  };
}

// The voice's opening clip for the narration as it stands.
export function openingAhead(campaign: Campaign, narration: string): void {
  if (campaign.gameSettings.ttsEnabled) {
    void voiceOpeningAhead(campaign.id, narration, modelTextLines(campaign, narration, []), campaign.gameSettings);
  }
}

export type OpeningReader = {
  // The next words one model call shows the table.
  push: (text: string) => void;
  // A new call begins.
  begin: () => void;
  // Whether the table was given an opening this run.
  spoke: () => boolean;
};

// Off unless the host asks for it. What is read aloud before the turn's
// checks cannot be taken back, and a narrator sent back to the dice or to a
// tool tells its story anew, mostly in the same first sentences: the table
// heard them twice (reported from play on 2026-12-26). Without it the
// opening is still voiced during the checks (openingAhead), only not heard
// before they are done.
function readsWhileWriting(): boolean {
  return process.env.ODM_VOICE_WHILE_WRITING === "1";
}

// Reads the opening of the turn's story aloud while the rest is written, at
// most once a run and only where it will most likely stand: the first
// narration of the turn, not in a fight before anything was rolled (such a
// telling is often sent back to the dice), nothing beside a private answer,
// and none of what the checks at the end always take out (a line the table
// drew, a passage told before, the wrong language).
export function openingReader(campaign: Campaign, turn: DmTurn): OpeningReader {
  let written = "";
  let spoke = false;
  const never = !readsWhileWriting() || !campaign.gameSettings.ttsEnabled || !readsAhead(campaign) || turn.playerWhisperIds.length > 0;
  // This call's words hold no opening to read; the next call's may.
  let closed = false;
  // A turn that goes on after its dice may still begin with what was read.
  if (!turn.narrationParts.length) {
    forgetOpening(campaign.id);
  }
  const settings = campaign.gameSettings;
  return {
    begin() {
      written = "";
      closed = false;
    },
    push(text) {
      if (never || spoke || closed || turn.narrationParts.length) {
        return;
      }
      written += text;
      const opening = settledOpening(written);
      if (opening === null || (opening && getActiveEncounter(campaign.id) && !turn.rollIds.length)) {
        return;
      }
      if (
        !opening ||
        lineViolations(opening, settings.safety?.lines ?? [], settings.tableLanguage).length ||
        mostlyEnglishNarration(opening, settings.tableLanguage) ||
        repeatsEarlierNarration(opening, recentGmNarrations(campaign.id))
      ) {
        closed = true;
        return;
      }
      spoke = true;
      void speakOpening(campaign.id, opening, settings);
    },
    spoke: () => spoke,
  };
}
