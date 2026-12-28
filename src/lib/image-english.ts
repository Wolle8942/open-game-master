import type { Campaign } from "@/lib/db/campaigns";
import { requestUtilityMessage } from "@/lib/dm/model";
import type { HarnessErrorKind } from "@/lib/harness/types";
import { IMAGE_ENGLISH_SYSTEM, parseImageEnglish } from "@/lib/image-english-logic";
import { arcTextTimeoutMs } from "@/lib/model-client";
import { stripReasoningArtifacts } from "@/lib/story-prompt";

// What a failed rewrite tells the person who asked for the picture. The map's
// panel shows the sentence in their language, so each is a fixed one with a
// line in the catalogs (src/lib/i18n).
const HARNESS_FAILURE: Partial<Record<HarnessErrorKind, string>> = {
  "signed-out": "The agent program is signed out. Sign it in again on the computer the server runs on.",
  limit: "The agent program has reached its plan's usage limit. Try again once the limit resets.",
  missing: "The agent program was not found on the computer the server runs on.",
  timeout: "The AI storyteller took too long to answer. Try again in a moment.",
};

// The cause goes to the log. An agent program's own words are named there
// too; another backend's may repeat the request, so only its status is.
async function rewriteFailure(campaign: Pick<Campaign, "settings">, error: Response): Promise<string> {
  if (campaign.settings.textProvider === "none") {
    return "This world has no AI storyteller configured.";
  }
  const body = (await error.json().catch(() => null)) as { error?: unknown; harnessError?: HarnessErrorKind } | null;
  const kind = body?.harnessError;
  console.error(
    `[odm] The English rewrite for an image prompt failed (${error.status}${kind ? `, ${kind}: ${String(body?.error).slice(0, 300)}` : ""}).`,
  );
  return (kind && HARNESS_FAILURE[kind]) || "The AI storyteller could not put the picture's description into English. Try again.";
}

// Story text bound for an image prompt, in English
// (src/lib/image-english-logic.ts). Called inside each image job, never
// inside a transaction. An English table makes no call and gets its text
// back as it was. A failed or unreadable rewrite throws, so the job fails
// through its own failed path rather than sending text the image model
// cannot read; the error names no text (PRIVACY: these are story fields).
export async function toEnglishForImage<K extends string>(
  campaign: Pick<Campaign, "settings" | "gameSettings">,
  fields: Record<K, string>,
): Promise<Record<K, string>> {
  if (campaign.gameSettings.tableLanguage === "english") {
    return fields;
  }
  const keys = (Object.keys(fields) as K[]).filter((key) => fields[key].trim());
  if (!keys.length) {
    return fields;
  }
  const { message, error } = await requestUtilityMessage(
    campaign.settings,
    [
      { role: "system", content: IMAGE_ENGLISH_SYSTEM },
      { role: "user", content: JSON.stringify(Object.fromEntries(keys.map((key) => [key, fields[key]]))) },
    ],
    { meta: { task: "image_english" }, timeoutMs: arcTextTimeoutMs(), thinking: false },
  );
  if (error) {
    throw new Error(await rewriteFailure(campaign, error));
  }
  const rewritten = parseImageEnglish(stripReasoningArtifacts(String(message?.content ?? "")), keys);
  if (!rewritten) {
    throw new Error("The English rewrite for the image prompt was unreadable.");
  }
  return { ...fields, ...rewritten };
}
