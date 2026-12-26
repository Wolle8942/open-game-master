// Dictation on a paid transcription API: OpenAI's, or OpenRouter's, on the
// key and address saved for pictures (openAiSpeechConfig). The request
// shapes are transcription-request-logic.ts's.

import { listLocations } from "@/lib/db/locations";
import { listSheets } from "@/lib/db/sheets";
import { knownCast } from "@/lib/dm/cast-logic";
import { wholeCast } from "@/lib/dm/cast";
import { endpointKind } from "@/lib/dm/sampling-logic";
import { openAiSpeechConfig } from "@/lib/openai-images";
import { clipFormat, namesToHear, routedTranscription } from "@/lib/transcription-request-logic";

const TIMEOUT_MS = 60_000;

// The names a player at this table may say: the party, the people it has
// met or heard of, and the places it has stood in. Never the rest of a
// prepared module, whoever speaks: a word misheard as an unmet villain's
// name would write the secret into the message box.
export function namesAtTable(campaignId: string): string[] {
  const places = listLocations(campaignId).filter((place) => place.visited || place.isCurrent);
  return namesToHear([
    ...listSheets(campaignId).map((sheet) => sheet.name),
    ...knownCast(wholeCast(campaignId)).map((member) => member.name),
    ...places.map((place) => place.name),
  ]);
}

export type Transcribed = { text: string } | { error: string };

export async function transcribePaid(audio: File, language: string | null, names: readonly string[]): Promise<Transcribed> {
  const { baseUrl, apiKey, model } = openAiSpeechConfig();
  const url = `${baseUrl}/audio/transcriptions`;
  const authorization = { Authorization: `Bearer ${apiKey}` };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const filename = audio.name || "speech.webm";

  const ask = async (): Promise<Response> => {
    if (endpointKind(baseUrl) !== "openrouter") {
      const form = new FormData();
      form.set("file", audio, filename);
      form.set("model", model);
      if (language) {
        form.set("language", language);
      }
      return fetch(url, { method: "POST", headers: authorization, body: form, signal });
    }
    const data = Buffer.from(await audio.arrayBuffer()).toString("base64");
    const post = (heard: readonly string[]) =>
      fetch(url, {
        method: "POST",
        headers: { ...authorization, "Content-Type": "application/json" },
        body: JSON.stringify(routedTranscription({ model, data, format: clipFormat(filename), language, names: heard })),
        signal,
      });
    const first = await post(names);
    if (first.status !== 400 || !names.length) {
      return first;
    }
    // The names are a help, not the point: a model that refuses them is
    // asked once more without.
    await first.body?.cancel().catch(() => undefined);
    return post([]);
  };

  try {
    const response = await ask();
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(`[speech] paid transcription failed (${response.status}): ${detail.slice(0, 300)}`);
      return {
        error: response.status === 401 ? "The transcription service refused this server's key." : "The transcription service could not transcribe that.",
      };
    }
    const heard = (await response.json()) as { text?: string };
    return { text: (heard.text ?? "").trim() };
  } catch (error) {
    console.error("[speech] paid transcription could not be reached", error);
    return { error: "Could not reach the transcription service." };
  }
}
