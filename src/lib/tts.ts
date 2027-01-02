import { createHash } from "node:crypto";
import { isPrivateBackendHost } from "@/lib/backend-host";
import { PaidAiRefusedError, paidAiAllowedNow } from "@/lib/shared-host";
import { recordUsage } from "@/lib/usage/ledger";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { publishEphemeral, publishPersisted } from "@/lib/events";
import { publishMediaStatus } from "@/lib/dm/images";
import { enqueueMediaJob } from "@/lib/media-queue";
import { describeSpeechFailure, speechVoice, synthesizeSpeech, ttsBackend, withNarrationModel, type TtsBackend } from "@/lib/tts-backend";
import { getCampaignMessage, listMessagesInSeqRange, listRecentMessages } from "@/lib/db/messages";
import type { Speaker, SpokenLine } from "@/lib/dm/speech";
import { localeOfTableLanguage } from "@/lib/i18n/locale";
import { companionSpeechWords } from "@/lib/i18n/line-readers";
import { translate, type TranslateVars } from "@/lib/i18n/translate";
import { cutSpoken, cutWords } from "@/lib/scene-bridge-logic";
import { closeLiveNarration, keepLiveNarration, openLiveNarration, pushLiveNarration, renderSpeech } from "@/lib/tts-render";
import { withStrangers } from "@/lib/tts-strangers";
import { isElevenModelId, performsAudioTags } from "@/lib/model-registry/catalog-logic";
import { replacedVoice } from "@/lib/stock-voices";
import { castUnvoiced, lastingVoices, voiceRoster, type RosterEntry } from "@/lib/tts-roster";
import { cueKeeper, passageCues } from "@/lib/tts-cues-logic";
import { baseCreatureName, planSpeech, speechRequests, speechText, type CastVoice } from "@/lib/tts-segments";
import { textKey } from "@/lib/language/text-logic";
import { logTiming } from "@/lib/timing-log";
import { afterOpening } from "@/lib/tts-opening-logic";
import type { TableLanguage } from "@/lib/schemas/game-settings-options";

// Narration TTS on the server's speech backend (src/lib/tts-backend.ts: the
// local Kokoro-FastAPI service on :8880 unless the admin chose another).
// Audio is rendered on the media queue's narration lanes after a DM message
// persists, so narration never waits behind a ComfyUI render: prose in the
// narrator's voice, each speaker's lines in their own (issue 97). The
// passage is offered to the table as a stream the moment its first words
// exist (tts_stream), saved under public/generated-audio when the last one
// does, and announced with a tts_ready event; clients autoplay it
// (latest-only) with per-user mute. A render that fails says so to the
// table, with the reason (issue 88).

export function narrationAudioPath(campaignId: string, messageId: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "generated-audio", campaignId, `${messageId}.mp3`);
}

// Where a take is listened to. The files are served to be kept for a year,
// so each take of a passage needs an address of its own: without the
// version, a passage that was narrated again (new prose, a new voice) kept
// playing its first take out of the browser's cache.
export function narrationAudioUrl(campaignId: string, messageId: string, version: number): string {
  return `/generated-audio/${campaignId}/${messageId}.mp3?v=${Math.floor(version)}`;
}

// What a passage is read with: the campaign's narration settings.
export type NarrationSettings = { ttsVoice: string; ttsSpeed?: number; ttsAutoCast?: boolean; tableLanguage?: TableLanguage };

function castOf(roster: RosterEntry[]): CastVoice[] {
  return roster.map((entry) => ({
    name: entry.name,
    aliases: entry.aliases,
    voiceId: entry.voice?.voiceId ?? "",
    speed: entry.voice?.speed ?? 1,
  }));
}

// Who speaks in this passage without a voice yet: the person it is spoken
// as, else the speakers stored with its lines.
export function unvoicedSpeakers(
  lines: readonly SpokenLine[],
  roster: RosterEntry[],
  speaker: Speaker | null,
): Set<string> {
  const keys = new Set<string>();
  const who = speaker && speaker.kind !== "narrator" ? [speaker] : lines.map((entry) => entry.speaker);
  for (const person of who) {
    const wanted = [textKey(person.name), textKey(baseCreatureName(person.name))];
    const entry = roster.find((candidate) => wanted.includes(textKey(candidate.name)));
    if (entry && !entry.voice) {
      keys.add(entry.key);
    }
  }
  return keys;
}

// Who reads which part of a passage, and in which voice.
function passagePlan(
  speech: string,
  settings: NarrationSettings,
  backend: TtsBackend,
  roster: RosterEntry[],
  lines: readonly SpokenLine[],
  speaker: Speaker | null = null,
  bridge = "",
) {
  const lasting = lastingVoices(backend, settings.tableLanguage, settings.ttsVoice);
  return planSpeech(speech, {
    narratorVoice: lasting?.narrator ?? settings.ttsVoice,
    narratorSpeed: settings.ttsSpeed,
    cast: castOf(lasting ? roster.map((entry) => ({ ...entry, voice: lasting.of(entry) })) : roster),
    speaker,
    lines,
    language: settings.tableLanguage,
    manners: performsAudioTags(backend.model),
    bridge,
  });
}

// What the narrator says before this passage when the scene has just cut to
// the other half of a split party: the table's line about it, which stands
// between the GM's last passage and this one. `messageId` null for the
// passage about to land. Never throws.
function sceneBridge(campaignId: string, messageId: string | null, speech: string, language?: TableLanguage): string {
  try {
    const locale = localeOfTableLanguage(language);
    const t = Object.assign((key: string, vars?: TranslateVars) => translate(locale, key, vars), { locale });
    const seq = messageId === null ? Infinity : (getCampaignMessage(messageId)?.seq ?? 0);
    const before = (messageId === null ? listRecentMessages(campaignId, 60) : listMessagesInSeqRange(campaignId, seq - 60, seq - 1)).reverse();
    const line = before.find((message) => message.authorType === "dm" || (message.glyph === "system-party" && cutWords(t, message.content) !== null));
    return line?.authorType === "system" ? cutSpoken(t, line.content, speech) : "";
  } catch (error) {
    console.warn(`[tts] the cut to the others goes unsaid: ${error instanceof Error ? error.message : String(error)}`);
    return "";
  }
}

// The narrator's opening words of a passage the turn is still checking,
// rendered while it does (src/lib/dm/turn-end-ahead.ts). Nothing is announced or
// played: the clip only waits in the renderer's store (tts-render.ts), where
// the finished passage finds it and is heard at once. A passage the checks
// change, or one that opens in somebody else's voice, is rendered as before,
// at the cost of one short request. Never throws.
export async function voiceOpeningAhead(campaignId: string, text: string, lines: readonly SpokenLine[], settings: NarrationSettings): Promise<void> {
  try {
    const speech = speechText(text);
    if (!speech || ttsBackend().provider === "off") {
      return;
    }
    const backend = await withNarrationModel(ttsBackend());
    if (backend.provider === "openai" && backend.apiKey !== "" && !isPrivateBackendHost(backend.v1) && !paidAiAllowedNow()) {
      return;
    }
    let roster = voiceRoster(campaignId);
    let said = lines;
    if (lastingVoices(backend, settings.tableLanguage, settings.ttsVoice)) {
      ({ lines: said, roster } = withStrangers(campaignId, null, speech, lines, roster));
    }
    const plan = passagePlan(speech, settings, backend, roster, said, null, sceneBridge(campaignId, null, speech, settings.tableLanguage));
    if (plan[0]?.speaker !== null) {
      return;
    }
    const started = Date.now();
    await renderSpeech(speechRequests(plan).slice(0, 1), backend);
    logTiming("voice_ahead", { ms: Date.now() - started });
  } catch (error) {
    console.warn(`[tts] an opening was not voiced ahead: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// A passage's opening read to the table while the narrator still writes the
// rest (tts-opening-logic.ts says which words). It is a listening item of
// its own, under an id no message has: a client plays it and then, in line
// behind it, what the finished passage has left to say. The passage's file
// is saved whole. A passage that no longer begins with these words is read
// from its start, as if nothing had been said.
//
// Known from the moment it is asked for, so the passage takes it as it is
// queued, whatever the next turn does while it waits its place; the audio is
// there by the time the passage's turn on the lane comes, or never.
type HeardOpening = { text: string; audio: Buffer | null };

declare global {
  var __odmHeardOpenings: Map<string, HeardOpening> | undefined;
}

function heardOpenings(): Map<string, HeardOpening> {
  return (globalThis.__odmHeardOpenings ??= new Map());
}

export function forgetOpening(campaignId: string): void {
  heardOpenings().delete(campaignId);
}

// On the table's own narration lane, so it is heard after the passage before
// it and ahead of the one it opens. Never announced as failed: the finished
// passage is then simply read whole.
export function speakOpening(campaignId: string, text: string, settings: NarrationSettings): Promise<void> {
  const opening = speechText(text).replace(/\s+/g, " ");
  if (!opening || ttsBackend().provider === "off") {
    return Promise.resolve();
  }
  const spoken: HeardOpening = { text: opening, audio: null };
  heardOpenings().set(campaignId, spoken);
  const queuedAt = Date.now();
  const id = `opening-${crypto.randomUUID()}`;
  return enqueueMediaJob(
    `tts ${id}`,
    async () => {
      const live = openLiveNarration(campaignId, id);
      try {
        const backend = await withNarrationModel(ttsBackend());
        if (backend.provider === "openai" && backend.apiKey !== "" && !isPrivateBackendHost(backend.v1) && !paidAiAllowedNow()) {
          closeLiveNarration(id, live, "failed");
          return;
        }
        const clips = await renderSpeech(speechRequests(passagePlan(opening, settings, backend, [], [])), backend, (audio) => {
          const first = !live.chunks.length;
          pushLiveNarration(live, audio);
          if (first) {
            logTiming("voice_opening", { ms: Date.now() - queuedAt });
            publishEphemeral(campaignId, "tts_stream", { messageId: id, url: `${narrationAudioUrl(campaignId, id, queuedAt)}&live=1` });
          }
        });
        keepLiveNarration(id, live);
        spoken.audio = Buffer.concat(clips);
      } catch (error) {
        closeLiveNarration(id, live, "failed");
        console.warn(`[tts] an opening was not read ahead: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    `tts:${campaignId}`,
  );
}

// Narration that has fallen behind. A table's passages are read in the
// order they were written, so one stalled speech request used to hold every
// later passage behind it, and the voice drifted further from the text with
// each turn. A passage that has waited longer than this on its lane, with a
// newer passage for the same table queued behind it, is skipped instead:
// the table hears the current scene, not a backlog. In ordinary play a
// passage waits a few seconds at most, so nothing is skipped. A passage a
// player asked for by name (the replay button) is always read.
const STALE_NARRATION_MS = 20_000;

declare global {
  var __odmNarrationLatest: Map<string, number> | undefined;
  var __odmNarrationStaleMs: number | undefined;
}

let narrationSeq = 0;

export function setNarrationStaleMsForTests(ms: number | undefined) {
  globalThis.__odmNarrationStaleMs = ms;
}

// Pure, for the tests: whether a passage about to start should be skipped.
export function narrationOvertaken(waitedMs: number, newerQueued: boolean, onDemand: boolean, staleMs = STALE_NARRATION_MS): boolean {
  return !onDemand && newerQueued && waitedMs > staleMs;
}

export function enqueueNarrationAudio(
  campaignId: string,
  messageId: string,
  text: string,
  // Who speaks the text's quoted lines, as stored with the message.
  spoken: readonly SpokenLine[],
  // The campaign's narration settings, or just the narrator's voice.
  narration: NarrationSettings | string,
  // The person the whole message is spoken as, when the DM said so.
  speaker: Speaker | null = null,
  // A player asked for this passage (the replay button): never skipped.
  options: { onDemand?: boolean } = {},
) {
  const settings: NarrationSettings = typeof narration === "string" ? { ttsVoice: narration } : narration;
  // A companion's set speech is stored in English and shown in the reader's
  // language; the one recording speaks the table's.
  const locale = localeOfTableLanguage(settings.tableLanguage);
  const t = Object.assign((english: string, vars?: TranslateVars) => translate(locale, english, vars), { locale });
  const said = companionSpeechWords(t, { text, lines: spoken });
  const lines = said.lines;
  const speech = speechText(said.text);
  // Narration switched off server-wide is not a failure: nothing is asked
  // for, so nothing is announced.
  if (!speech || ttsBackend().provider === "off") {
    return Promise.resolve();
  }
  publishMediaStatus(campaignId, "tts", messageId, "queued");
  const latest = (globalThis.__odmNarrationLatest ??= new Map());
  const seq = ++narrationSeq;
  latest.set(campaignId, seq);
  // The opening this passage begins with, if the table was read one.
  const waiting = options.onDemand || (speaker && speaker.kind !== "narrator") ? undefined : heardOpenings().get(campaignId);
  const opening = waiting && afterOpening(speech.replace(/\s+/g, " "), waiting.text) ? waiting : undefined;
  if (opening) {
    forgetOpening(campaignId);
  }
  const queuedAt = Date.now();
  return enqueueMediaJob(
    `tts ${messageId}`,
    async () => {
      const newest = latest.get(campaignId) ?? seq;
      if (newest === seq) {
        latest.delete(campaignId);
      }
      const staleMs = globalThis.__odmNarrationStaleMs ?? STALE_NARRATION_MS;
      if (narrationOvertaken(Date.now() - queuedAt, newest > seq, options.onDemand === true, staleMs)) {
        console.warn(`[tts] skipped ${messageId}: narration fell behind and a newer passage is waiting`);
        publishMediaStatus(campaignId, "tts", messageId, "skipped", "Skipped to catch up with the story. Replay it to hear it.");
        return;
      }
      publishMediaStatus(campaignId, "tts", messageId, "generating");
      // Read once per passage, so every clip goes to the same server and
      // model even if the admin saves a change halfway through.
      const backend = await withNarrationModel(ttsBackend());
      const paid = backend.provider === "openai" && backend.apiKey !== "" && !isPrivateBackendHost(backend.v1);
      const version = Date.now();
      const url = narrationAudioUrl(campaignId, messageId, version);
      const live = openLiveNarration(campaignId, messageId);
      let clips: Buffer[];
      // Who is heard when, in the file as it is saved.
      let cues: ReturnType<typeof passageCues>;
      // The table has heard the whole passage already.
      let allHeard = false;
      try {
        let roster: RosterEntry[] = [];
        try {
          roster = voiceRoster(campaignId);
        } catch {
          // No readable roster: the narrator reads it all.
        }
        const lasting = lastingVoices(backend, settings.tableLanguage, settings.ttsVoice);
        let said = lines;
        if (lasting && !speaker) {
          try {
            ({ lines: said, roster } = withStrangers(campaignId, messageId, speech, lines, roster));
          } catch (error) {
            console.warn(`[tts] ${messageId}: strangers' lines stay the narrator's: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (settings.ttsAutoCast && roster.length) {
          const keys = unvoicedSpeakers(said, roster, speaker);
          if (keys.size) {
            await castUnvoiced(campaignId, roster, settings.ttsVoice, { only: keys, backend, language: settings.tableLanguage });
          }
        }
        // OpenAI speech runs on the host's key; the shared-host policy
        // answers before a word is rendered (src/lib/shared-host.ts).
        if (paid && !paidAiAllowedNow()) {
          throw new PaidAiRefusedError("speech");
        }
        // Prose in the narrator's voice, each attributed line in its
        // speaker's own, concatenated into the one file the transcript keys.
        // A passage whose opening the table has heard is past its beginning.
        const bridge = opening?.audio ? "" : sceneBridge(campaignId, messageId, speech, settings.tableLanguage);
        const plan = passagePlan(speech, settings, backend, roster, said, speaker, bridge);
        // The opening the table has heard already is not read to it twice.
        const heard = opening?.audio ? opening : undefined;
        const [begins] = plan;
        const left = heard && begins?.speaker === null && !begins.how ? afterOpening(begins.text, heard.text) : null;
        // Somebody speaking right after the opening leaves the narrator's
        // first part with nothing more to say.
        const toRead = left === null ? plan : [...(left.rest ? [{ ...begins, text: left.rest }] : []), ...plan.slice(1)];
        allHeard = !toRead.length;
        const requests = speechRequests(toRead);
        const keeper = cueKeeper(requests, said, speaker);
        const cue = (soFar: typeof cues) => publishEphemeral(campaignId, "tts_cues", { messageId, cues: soFar });
        clips = await renderSpeech(requests, backend, (audio, index) => {
          const began = keeper.add(audio, index);
          const first = !live.chunks.length;
          pushLiveNarration(live, audio);
          if (first) {
            logTiming("voice_first_sound", { message: messageId, ms: Date.now() - queuedAt });
            // The first words exist: the table may start listening now.
            // "live" tells a client that fetches its audio whole (the apps,
            // which send a token no audio element can) to read this one as
            // it arrives instead.
            publishEphemeral(campaignId, "tts_stream", { messageId, url: `${url}&live=1` });
          }
          if (began) {
            cue(began);
          }
        });
        cues = keeper.finish();
        cue(cues);
        if (heard?.audio && left !== null) {
          // The saved passage says what it says now, not a sentence of the
          // opening that was changed since.
          const before = left.said === heard.text ? [heard.audio] : await renderSpeech(speechRequests([{ ...begins, text: left.said }]), backend);
          clips.unshift(...before);
          cues = passageCues([...before.map(() => ({ ...begins, text: "", speaker: undefined })), ...requests], clips, said, speaker);
        }
      } catch (error) {
        closeLiveNarration(messageId, live, "failed");
        const reason = error instanceof PaidAiRefusedError ? error.message : describeSpeechFailure(error, backend);
        lastFailures.set(messageId, reason);
        publishMediaStatus(campaignId, "tts", messageId, "failed", reason);
        throw error;
      }
      lastFailures.delete(messageId);
      recordUsage({
        kind: "tts",
        role: "narration",
        backend: backend.provider,
        model: backend.model,
        paid,
        units: speech.length,
      });
      // MP3 is plain MPEG frames; the clips concatenate and play cleanly.
      const file = narrationAudioPath(campaignId, messageId);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, Buffer.concat(clips));
      closeLiveNarration(messageId, live, "done");
      logTiming("voice_done", { message: messageId, ms: Date.now() - queuedAt, chars: speech.length });
      narrationLists.delete(campaignId);
      publishPersisted(campaignId, "tts_ready", { messageId, url, cues, ...(allHeard ? { heard: true } : {}) });
    },
    `tts:${campaignId}`,
  );
}

// Why the last render of a message failed, for the caller that awaited it
// (the on-demand narrate route): the media queue swallows job errors by
// design, so the reason has to be left somewhere. Small and self-clearing.
const lastFailures = new Map<string, string>();

export function takeNarrationFailure(messageId: string): string | null {
  const reason = lastFailures.get(messageId) ?? null;
  lastFailures.delete(messageId);
  return reason;
}

// Narration already on disk, keyed by message id. The snapshot carries this
// so a fresh page load knows which messages can actually be replayed: only
// DM turns narrated while TTS was on have a file, and a replay button over a
// message without one fails silently. tts_ready adds to it as takes land.
//
// The folder grows with every narrated turn, so the listing is kept in
// memory per campaign and trusted while the directory's mtime is unchanged:
// one stat per snapshot instead of a readdir. The directory mtime moves on
// every entry added or removed, by this process or any other, so the cache
// is only ever a hint that the file system confirms. The writer above also
// drops it outright the moment a take lands.
const narrationLists = new Map<string, { mtimeMs: number; audio: Record<string, string> }>();

// The takes for the given messages only: what a table snapshot needs for the
// transcript it carries. The whole map grew with every passage ever
// narrated; an older passage's replay asks /narrate, which answers with the
// take already on disk without rendering it again.
export function narrationAudioFor(campaignId: string, messageIds: string[]): Record<string, string> {
  const all = listNarrationAudio(campaignId);
  const out: Record<string, string> = {};
  for (const id of messageIds) {
    if (all[id]) out[id] = all[id];
  }
  return out;
}

export function listNarrationAudio(campaignId: string): Record<string, string> {
  const directory = path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "generated-audio", campaignId);
  let mtimeMs: number;
  try {
    mtimeMs = statSync(directory).mtimeMs;
  } catch {
    narrationLists.delete(campaignId);
    return {};
  }
  const cached = narrationLists.get(campaignId);
  if (cached && cached.mtimeMs === mtimeMs) {
    return { ...cached.audio };
  }
  const audio: Record<string, string> = {};
  for (const file of readdirSync(directory)) {
    if (file.endsWith(".mp3")) {
      // Each take is addressed by when it was written (narrationAudioUrl).
      // One stat per file, paid only when the folder changed.
      let version = 0;
      try {
        version = statSync(path.join(/*turbopackIgnore: true*/ directory, file)).mtimeMs;
      } catch {
        continue;
      }
      const messageId = file.slice(0, -".mp3".length);
      audio[messageId] = narrationAudioUrl(campaignId, messageId, version);
    }
  }
  narrationLists.set(campaignId, { mtimeMs, audio });
  return { ...audio };
}

// Voice previews: speech servers ship no sample clips, but one short line
// renders in about a second, so the first request for a voice generates it and
// every later one is served from disk. Kept off the media queue entirely on
// purpose, so a preview never waits behind narration either; Kokoro runs on
// CPU here and does not contend with the GPU jobs that queue exists to
// serialize.
export const PREVIEW_LINE = "The tavern door creaks open. Roll for initiative, adventurer.";

const previewRenders = new Map<string, Promise<string>>();

// Any voice a server might take: a listed id, a blend, a described voice.
// Printable, one line, and short enough to be a setting rather than a text.
export function isPreviewableVoice(voice: string): boolean {
  return voice.length > 0 && voice.length <= 120 && !/[\u0000-\u001f\u007f]/.test(voice);
}

// The clip is named for the server, model and voice together, so a clip from
// one server is never played as the sample of another's voice, and a custom
// voice string never becomes a file name.
export function voicePreviewName(
  requested: string,
  backend: Pick<TtsBackend, "v1" | "model"> & Partial<Pick<TtsBackend, "provider" | "defaultVoice">>,
  text = PREVIEW_LINE,
): string {
  // Under the voice that is really heard, so a clip of a stock voice made
  // before it was replaced is not played as its sample.
  const asked = speechVoice(requested, backend);
  const voice = isElevenModelId(backend.model) ? replacedVoice(asked) : asked;
  const key = text === PREVIEW_LINE
    ? `${backend.v1}\n${backend.model}\n${voice}`
    : `${backend.v1}\n${backend.model}\n${voice}\n${text}`;
  return `${createHash("sha256").update(key).digest("hex").slice(0, 32)}.mp3`;
}

export function voicePreviewPath(name: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "generated-audio", "previews", name);
}

export function voicePreviewCached(voice: string, text = PREVIEW_LINE): boolean {
  return existsSync(voicePreviewPath(voicePreviewName(voice, ttsBackend(), text)));
}

// Resolves to the clip's file name under generated-audio/previews.
export function renderVoicePreview(voice: string, text = PREVIEW_LINE): Promise<string> {
  if (!isPreviewableVoice(voice)) {
    return Promise.reject(new Error(`Unknown voice: ${voice}`));
  }
  const backend = ttsBackend();
  const name = voicePreviewName(voice, backend, text);
  const file = voicePreviewPath(name);
  if (existsSync(file)) {
    return Promise.resolve(name);
  }
  const inFlight = previewRenders.get(name);
  if (inFlight) {
    return inFlight;
  }
  const render = (async () => {
    const audio = await synthesizeSpeech(text, voice, 1, backend);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, audio);
    return name;
  })().finally(() => {
    previewRenders.delete(name);
  });
  previewRenders.set(name, render);
  return render;
}
