import { hash, libraryPool, libraryVoice, VOICE_LIBRARY } from "./voice-library.ts";
import { textKey } from "./language/text-logic.ts";
import type { VoiceGender } from "./tts-cast.ts";

// ElevenLabs' stock voices, which every server lists by first name, stop
// working on 31 December 2026. Tables have them saved for narrators and
// characters, and an admin as the server's default. Nothing saved is
// rewritten: whoever has one is read in a lasting voice, always the same one,
// already before that day, so nobody changes voice on it.
//
// A German table hears a German voice of the library. Any other hears the
// replacement ElevenLabs names itself (its help page on default voices), one
// it says stays for good; Adam and Bella have none there and share another's.
// Pure.

type StockVoice = { name: string; id: string; gender: VoiceGender; replacement: string; german: string };

const stock = (name: string, id: string, gender: VoiceGender, replacement: string, german: string): StockVoice => ({ name, id, gender, replacement, german });

export const STOCK_VOICES: readonly StockVoice[] = [
  stock("adam", "pNInz6obpgDQGcFmaJgB", "m", "8dEUmyPMdDdK91vboYih", "bAFkvitDGeDMmqo9gJzO"),
  stock("alice", "Xb7hH8MSUJpSbSDYk0k2", "f", "BFd5oBc2DDna33pSi4Gf", "K75lPKuh15SyVhQC1LrE"),
  stock("bella", "hpp4J3VqNfWAUOO0d1Us", "f", "WQP7cQUF5aAS6Axh5yaa", "ghgFyr7gmpr57xyTgX9q"),
  stock("bill", "pqHfZKP75CvOlQylNhV4", "m", "FrS6cKLB1wg4WYgPa9GW", "oae6GCCzwoEbfc5FHdEu"),
  stock("brian", "nPczCjzI2devNBz1zQrb", "m", "8dEUmyPMdDdK91vboYih", "re2r5d74PqDzicySNW0I"),
  stock("callum", "N2lVS1w4EtoT3dr4eOWO", "m", "fs2OqxduwXgp9foh2xjK", "czb8zR3V35utWZxvKd9a"),
  stock("charlie", "IKne3meq5aSn9XLyUdCD", "m", "jSuBIjxMKhqIfb0wCK1F", "sx7WD8TJIOrk5RQOptDH"),
  stock("chris", "iP95p4xoKVk53GoZ742B", "m", "AaOhDHYJ1XLZk74lXhdE", "CVcPLXStXPeDxhrSflDZ"),
  stock("daniel", "onwK4e9ZLuTAKqWW03F9", "m", "fnYMz3F5gMEDGMWcH1ex", "Fghah4fztZORbiKfIGAs"),
  stock("eric", "cjVigY5qzO86Huf0OWal", "m", "l7kNoIfnJKPg7779LI2t", "ML23UVoFL5mI6APbRAeR"),
  stock("george", "JBFqnCBsd6RMkjVDRZzb", "m", "6WwXjDDEMyNmFG95zycZ", "elrPOnQZaau5IoISMrJe"),
  stock("harry", "SOYHLrjzK2X1ezoPC6cr", "m", "10NkTYmU7tSz3Kkl3Lex", "tZPwJezAhAZUGGBZDmR0"),
  stock("jessica", "cgSgspJ2msm6clMCkdW9", "f", "g7LVvkPWALzPxOQbF6OE", "NE7AIW5DoJ7lUosXV2KR"),
  stock("laura", "FGY2WhTYpPnrIDTdsKH5", "f", "WQP7cQUF5aAS6Axh5yaa", "NVSsZwbSE09CUqFt7WmS"),
  stock("liam", "TX3LPaxmHKxFdv7VOQHJ", "m", "ktkP7Nsj67dw2zcplQYt", "IeQubAjK1ujbppIdhJw4"),
  stock("lily", "pFZP5JQG7iQjIQuC4Bku", "f", "22N9cF8z0o7y23njdyaY", "uvysWDLbKpA4XvpD3GI6"),
  stock("matilda", "XrExE9yKIg1WjnnlVkGX", "f", "QtY3JBOUKEB5xzrRfOKc", "E13qNLHLLuVPKQvesCoy"),
  stock("river", "SAz9YHcvj6GT2YYXdXww", "", "dvbL7qkNGZY1IqPGZAjM", "h8PCn0HukMaFj1sJwcjY"),
  stock("roger", "CwhRBWXzGAHq8TQ4Fs17", "m", "gOupLcAkjEnguROwi4oS", "NBqeXKdZHweef6y0B67V"),
  stock("sarah", "EXAVITQu4vr4xnSDxMaL", "f", "OZ0L6eISlOejga3XjDFt", "cqPdIo76zSHFDcSZpFov"),
  stock("will", "bIHbv24MWmeRgasZH58o", "m", "7QN34D2r3hCNwbOYIeK0", "K5ZVtkkBnuPY6YqXs70E"),
];

const KNOWN = new Map(STOCK_VOICES.flatMap((voice) => [[voice.name, voice], [voice.id.toLowerCase(), voice]]));

// A bridge between a table and ElevenLabs may have listed them under Kokoro's
// kind of name ("am_brian"), and a table saved them so.
export function stockVoice(voice: string): StockVoice | undefined {
  return KNOWN.get(voice.trim().toLowerCase().replace(/^[a-z][fm]_(?=[a-z]+$)/, ""));
}

// A stock voice as ElevenLabs replaces it; any other as it is.
export function replacedVoice(voice: string): string {
  return stockVoice(voice)?.replacement ?? voice;
}

// A voice of another maker, left from a server the table had before: a Kokoro
// voice or a blend of them.
const KOKORO = /^[a-z][fm]_[a-z0-9]+/;

// The narrator of a German table on an ElevenLabs model. A stock voice and
// one of another maker become the library's narrator, but a woman's stock
// voice stays a woman's.
export function germanNarrator(voice: string): string {
  const old = stockVoice(voice);
  if (!old && voice.trim() && !KOKORO.test(voice)) {
    return voice;
  }
  return old?.gender === "f" ? old.german : VOICE_LIBRARY.find((entry) => entry.narrator && entry.language === "german")!.id;
}

// A character's voice at such a table. One saved without regard to who they
// are (the stock voices were cast so) gives way to one that fits them, by
// their name alone, which does not change when their description does. Never
// the narrator's.
export function germanCharacterVoice(voice: string, speaker: { name: string; gender: VoiceGender }, narrator: string): string {
  const old = stockVoice(voice);
  if (!old && !KOKORO.test(voice)) {
    return voice;
  }
  const gender = speaker.gender || (old ? old.gender : (voice[1] as VoiceGender));
  const own = old && libraryVoice(old.german);
  if (own && own.id !== narrator && (!gender || own.gender === gender)) {
    return own.id;
  }
  const pool = libraryPool("german", narrator).filter((entry) => !entry.creature && entry.age === "middle" && (!gender || entry.gender === gender));
  return pool[hash(textKey(speaker.name)) % pool.length].id;
}
