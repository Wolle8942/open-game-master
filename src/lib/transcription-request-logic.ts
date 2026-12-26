// One dictation clip as a paid transcription API takes it. OpenAI and most
// servers speak its multipart form. OpenRouter reads that form too, but
// drops the hints in it: only its JSON shape carries a provider's own
// options (https://openrouter.ai/docs/guides/overview/multimodal/stt), and
// the names a table uses travel there. Pure, so the tests hold the shapes.

import { textKey } from "./language/text-logic.ts";

// Far below what the models take (200 terms for the smallest limit
// Microsoft documents), and enough for the people and places in play.
export const MAX_HEARD_NAMES = 150;
const MAX_NAME_LENGTH = 80;

// The names to listen for, each once, in the order given, so the ones that
// matter most come first and the ceiling cuts the rest.
export function namesToHear(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of names) {
    const name = raw.replace(/\s+/g, " ").trim();
    const key = textKey(name);
    if (!key || name.length > MAX_NAME_LENGTH || seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
    if (kept.length === MAX_HEARD_NAMES) break;
  }
  return kept;
}

// How a model behind OpenRouter is told which names to expect. Only
// Microsoft's take a phrase list there as documented; OpenRouter leaves out
// other providers' word lists without saying so, so none is sent.
export function nameHints(model: string, names: readonly string[]): Record<string, unknown> | null {
  return names.length && model.split("/")[0] === "microsoft" ? { azure: { phraseList: { phrases: names } } } : null;
}

export function routedTranscription(input: {
  model: string;
  data: string;
  format: string;
  language: string | null;
  names: readonly string[];
}): Record<string, unknown> {
  const hints = nameHints(input.model, input.names);
  return {
    model: input.model,
    input_audio: { data: input.data, format: input.format },
    ...(input.language ? { language: input.language } : {}),
    ...(hints ? { provider: { options: hints } } : {}),
  };
}

// The container by the name the browser gave the clip (dictationFileName).
export function clipFormat(filename: string): string {
  return filename.split(".").at(-1) ?? "webm";
}
