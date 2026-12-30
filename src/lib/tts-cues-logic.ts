import { mp3Seconds } from "@/lib/mp3-length-logic";
import { quotedLines, type Speaker, type SpokenLine } from "@/lib/dm/speech";
import type { SpeechRequest } from "@/lib/tts-segments";

// Who is heard when in a narrated passage, so the TV can hold up the face of
// whoever is speaking (useSpeakingFace.ts). A cue is the second a voice
// begins at and the id of the person it speaks for, "" for the narrator and
// for anybody the table keeps no record of. Ids only: a name here could run
// ahead of the story. Pure.
export type SpeechCue = { at: number; id: string };

const idOf = (speaker: Speaker | undefined) => (speaker && (speaker.kind === "npc" || speaker.kind === "pc") ? speaker.id : "");

// The cues inside one clip. A person with a voice of their own has the clip
// to themselves. The narrator also reads the lines of people without one, in
// the same breath as the prose; where those fall is judged by how far into
// the words they stand.
function clipCues(request: SpeechRequest, begins: number, seconds: number, lines: readonly SpokenLine[], speaker: Speaker | null): SpeechCue[] {
  if (request.speaker) {
    const said = speaker?.name === request.speaker ? speaker : lines.find((entry) => entry.speaker.name === request.speaker)?.speaker;
    return [{ at: begins, id: idOf(said) }];
  }
  const second = (offset: number) => begins + (seconds * offset) / Math.max(1, request.text.length);
  const cues: SpeechCue[] = [{ at: begins, id: "" }];
  // One of several quotes of the same words is counted over the passage,
  // which a clip is only a part of.
  const whole = lines.filter((entry) => !entry.nth);
  for (const { start, end, spoken } of quotedLines(request.text, whole)) {
    const id = idOf(spoken?.speaker);
    if (id) {
      cues.push({ at: second(start), id }, { at: second(end), id: "" });
    }
  }
  return cues;
}

// Only the changes: two cues at one moment are the later one, and somebody
// who goes on speaking needs no second cue.
function changes(cues: readonly SpeechCue[]): SpeechCue[] {
  const out: SpeechCue[] = [];
  for (const cue of cues) {
    const at = Math.round(cue.at * 100) / 100;
    if (out.at(-1)?.at === at) {
      out.pop();
    }
    if (out.at(-1)?.id !== cue.id) {
      out.push({ at, id: cue.id });
    }
  }
  return out;
}

// Keeps the cues of a passage while its clips land part by part. `add` takes
// a part of the clip at `index` and answers the cues so far when a clip
// began, else null; `finish` closes the last one.
export function cueKeeper(requests: readonly SpeechRequest[], lines: readonly SpokenLine[], speaker: Speaker | null) {
  const cues: SpeechCue[] = [];
  let index = -1;
  let begins = 0;
  let parts: Uint8Array[] = [];
  const close = () => {
    if (index < 0) return;
    const seconds = mp3Seconds(Buffer.concat(parts));
    cues.push(...clipCues(requests[index], begins, seconds, lines, speaker));
    begins += seconds;
    parts = [];
  };
  return {
    add(part: Uint8Array, clip: number): SpeechCue[] | null {
      const began = clip !== index;
      if (began) {
        close();
        index = clip;
      }
      parts.push(part);
      // Who has the clip is known as it begins; lines inside it only once
      // its length is.
      return began ? changes([...cues, clipCues(requests[clip], begins, 0, lines, speaker)[0]]) : null;
    },
    finish(): SpeechCue[] {
      close();
      index = -1;
      return changes(cues);
    },
  };
}

// The cues of a passage whose clips are all there, as its file plays them.
export function passageCues(requests: readonly SpeechRequest[], clips: readonly Uint8Array[], lines: readonly SpokenLine[], speaker: Speaker | null): SpeechCue[] {
  const keeper = cueKeeper(requests, lines, speaker);
  clips.forEach((clip, index) => keeper.add(clip, index));
  return keeper.finish();
}

// Whose voice is heard at this second.
export function speakerAt(cues: readonly SpeechCue[], second: number): string {
  let id = "";
  for (const cue of cues) {
    if (cue.at > second) break;
    id = cue.id;
  }
  return id;
}
