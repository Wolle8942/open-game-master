import { currentUser, unauthorized } from "@/lib/auth";
import { openAiSpeechConfig } from "@/lib/openai-images";
import { decodeWav, SPEECH_BYTES_PER_SECOND, SPEECH_SAMPLE_RATE } from "@/lib/speech-wav";
import { currentSttBackend } from "@/lib/stt-backend";
import { whisperModelFor, whisperUrl } from "@/lib/stt";
import { builtinSpeechInstalled, transcribeBuiltin } from "@/lib/stt-builtin";
import { whisperLanguageCode, type SttBackend } from "@/lib/stt-logic";
import { namesAtTable, transcribePaid } from "@/lib/transcription-api";
import { getCampaignById, isCampaignMember } from "@/lib/db/campaigns";
import { isPrivateBackendHost } from "@/lib/backend-host";
import { paidAiAllowedNow, paidAiRefusalResponse } from "@/lib/shared-host";
import { recordUsage } from "@/lib/usage/ledger";
import { enterUsageScope } from "@/lib/usage/scope";
import { logTiming } from "@/lib/timing-log";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

// The clip's form fields (use-dictation.ts). A field the browser left out
// reads as null from FormData, and as missing here.
const clipSchema = z.object({ audio: z.instanceof(File), campaignId: z.string().optional(), preparedMs: z.coerce.number().int().min(0).max(600_000).optional().catch(undefined) });

// Speech to text for push-to-talk and dictation. Whichever engine this
// server has answers (src/lib/stt-logic.ts): the local faster-whisper
// service (odm-stt on :8870, kept off the network behind this route), a paid
// transcription service on the server's key, or the built-in engine. Every path returns
// { text } so the browser never needs to know which one listened.
//
// Each clip leaves one line in the log saying where its wait went, from the
// end of speech to the words: what the browser took to prepare it, the
// upload, choosing the engine, and the engine itself. Times only, no words.
export async function POST(request: Request) {
  const startedAt = performance.now();
  const user = await currentUser();
  if (!user) {
    return unauthorized();
  }

  const form = await request.formData().catch(() => null);
  const parsed = clipSchema.safeParse({ audio: form?.get("audio"), campaignId: form?.get("campaignId") ?? undefined, preparedMs: form?.get("preparedMs") ?? undefined });
  if (!parsed.success) {
    return Response.json({ error: "Send audio as multipart field 'audio'." }, { status: 400 });
  }
  const { audio, campaignId } = parsed.data;
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "Recording too long." }, { status: 413 });
  }

  const receivedAt = performance.now();

  // The campaign the clip was recorded at, honoured only for a member: its
  // table's language is what Whisper listens for, and OpenAI bills to it.
  const campaign = typeof campaignId === "string" && campaignId && isCampaignMember(campaignId, user.id) ? getCampaignById(campaignId) : null;
  const language = campaign ? whisperLanguageCode(campaign.gameSettings.tableLanguage) : null;

  const backend = await currentSttBackend();
  const chosenAt = performance.now();
  const response = await listen(backend, audio, language, campaign?.id ?? null);
  logTiming("dictation", {
    engine: backend,
    status: response.status,
    clipSeconds: audio.name.endsWith(".wav") ? Math.round(audio.size / SPEECH_BYTES_PER_SECOND) : undefined,
    preparedMs: parsed.data.preparedMs,
    uploadMs: Math.round(receivedAt - startedAt),
    chooseMs: Math.round(chosenAt - receivedAt),
    engineMs: Math.round(performance.now() - chosenAt),
  });
  return response;
}

async function listen(backend: SttBackend, audio: File, language: string | null, campaignId: string | null): Promise<Response> {
  if (backend === "builtin") {
    recordUsage({ kind: "stt", role: "dictation", backend: "builtin", paid: false, units: 1 });
    return builtin(audio, language);
  }
  if (backend === "openai") {
    // The paid service listens on the host's key (src/lib/shared-host.ts); the
    // campaign named with the clip decides, else the account itself.
    if (campaignId) {
      enterUsageScope({ campaignId });
    }
    const paid = !isPrivateBackendHost(openAiSpeechConfig().baseUrl);
    const allowed = !paid || paidAiAllowedNow();
    if (allowed) {
      recordUsage({ kind: "stt", role: "dictation", backend: "openai", paid, units: 1 });
    }
    return paidOrBuiltin(audio, language, campaignId, allowed);
  }
  recordUsage({ kind: "stt", role: "dictation", backend: "whisper", paid: false, units: 1 });
  if (backend === "none") {
    return Response.json(
      { error: "This server has no speech-to-text. An admin can install it under Admin > Speech." },
      { status: 503 },
    );
  }

  const upstream = new FormData();
  upstream.set("file", audio, audio.name || "speech.webm");
  upstream.set("model", await whisperModelFor(whisperUrl()));
  if (language) {
    upstream.set("language", language);
  }
  try {
    const response = await fetch(`${whisperUrl()}/v1/audio/transcriptions`, {
      method: "POST",
      body: upstream,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      return Response.json(
        { error: "The speech service could not transcribe that." },
        { status: 502 },
      );
    }
    const data = (await response.json()) as { text?: string };
    return Response.json({ text: (data.text ?? "").trim() });
  } catch {
    return Response.json(
      { error: "Speech service unreachable. Is odm-stt running on this server?" },
      { status: 502 },
    );
  }
}

// The built-in engine reads 16 kHz WAV, which the browser makes when the
// capabilities say so. An older page that sends its raw recording is told
// to reload rather than handed a wrong transcript.
async function builtin(audio: File, language: string | null) {
  const decoded = decodeWav(new Uint8Array(await audio.arrayBuffer()));
  if (!decoded || decoded.sampleRate !== SPEECH_SAMPLE_RATE) {
    return Response.json(
      { error: "This server wants 16 kHz WAV for dictation. Reload the page and try again." },
      { status: 415 },
    );
  }
  try {
    return Response.json({ text: await transcribeBuiltin(decoded.samples, language) });
  } catch (error) {
    console.error("[speech] built-in transcription failed", error);
    return Response.json({ error: "The built-in speech engine could not transcribe that." }, { status: 502 });
  }
}

// The paid service first; should it fail or be refused, the built-in engine
// writes the clip down when it is installed, so a dropped connection costs
// accuracy and not the player's words.
async function paidOrBuiltin(audio: File, language: string | null, campaignId: string | null, allowed: boolean) {
  const heard = allowed ? await transcribePaid(audio, language, campaignId ? namesAtTable(campaignId) : []) : null;
  if (heard && "text" in heard) {
    return Response.json(heard);
  }
  if (builtinSpeechInstalled() && audio.name.endsWith(".wav")) {
    recordUsage({ kind: "stt", role: "dictation", backend: "builtin", paid: false, units: 1 });
    return builtin(audio, language);
  }
  return heard ? Response.json(heard, { status: 502 }) : paidAiRefusalResponse("speech");
}
