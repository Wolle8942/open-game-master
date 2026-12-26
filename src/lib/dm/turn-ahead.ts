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
import { voiceOpeningAhead } from "@/lib/tts";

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
