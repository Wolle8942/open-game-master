import { getGlobalConfig } from "@/lib/app-config";
import { comfyModelPicked, generateComfyImage } from "@/lib/comfyui";
import { comfyModel } from "@/lib/image-models/catalog";
import { takesReferences } from "@/lib/image-models/workflow";
import { readFileSync } from "node:fs";
import path from "node:path";
import { editOpenAiImage, generateOpenAiImage, openAiEditsReady, openAiImagesConfigured, openAiImagesPaid } from "@/lib/openai-images";
import { isGeneratedImagePath } from "@/lib/uploads";
import { generateHarnessImage, harnessEditsReady, harnessImagesReady, harnessReferencesMax } from "@/lib/harness/images";
import { PaidAiRefusedError, paidAiAllowedNow } from "@/lib/shared-host";
import { recordUsage } from "@/lib/usage/ledger";
import type { AspectPreset, GeneratedImage, ImageMode, StorySettings } from "@/lib/types";

// The one producer-side door for story images, so every enqueue site
// (narration images, location maps, portraits) honors the campaign's backend
// the same way instead of each hardcoding ComfyUI.
//
// Only ComfyUI and OpenAI have a producer here. The FLUX backends (mflux-hs,
// sdnq-hs) are driven by their own worker process; for them a request is
// recorded and the placeholder tells the table a picture is coming, exactly
// as before.
//
// Takes the campaign's settings rather than the backend alone, because the
// OpenAI backend can run on the key the table already gave its OpenAI text
// model (src/lib/openai-images.ts), and ComfyUI paints with the campaign's
// checkpoint. Either one with no model picked has nothing to paint with.
export function imageProducerReady(
  settings: Pick<StorySettings, "imageBackend" | "customBaseUrl" | "customApiKey" | "comfyCheckpoint">,
): boolean {
  if (settings.imageBackend === "comfyui") {
    return comfyModelPicked(settings.comfyCheckpoint);
  }
  if (settings.imageBackend === "openai") {
    return openAiImagesConfigured(settings);
  }
  if (settings.imageBackend === "harness") {
    return harnessImagesReady();
  }
  return false;
}

// How many pictures of people this campaign's painter can be shown, so the
// heroes in a scene look like their portraits. 0: it reads words alone, and
// whoever asks describes them instead.
const FACES_MAX = 4;

export function imageReferencesMax(
  settings: Pick<StorySettings, "imageBackend" | "customBaseUrl" | "customApiKey" | "comfyCheckpoint">,
): number {
  if (settings.imageBackend === "harness") {
    return Math.min(FACES_MAX, harnessReferencesMax());
  }
  if (settings.imageBackend === "openai") {
    return openAiEditsReady(settings) ? FACES_MAX : 0;
  }
  const model = comfyModel(getGlobalConfig().images.comfyWorkflowPreset);
  return settings.imageBackend === "comfyui" && model ? Math.min(FACES_MAX, takesReferences(model)) : 0;
}

// Whether the painter can be shown a whole picture and paint it over, the
// ground plan of a place or a map with one thing changed: whatever edits
// pictures, and of ComfyUI's models those that take a picture beside the
// words. The others repaint one fixed region (turn-mask.ts), which is not
// where the door is.
export function paintsOverPictures(
  settings: Pick<StorySettings, "imageBackend" | "customBaseUrl" | "customApiKey" | "comfyCheckpoint">,
): boolean {
  return settings.imageBackend === "comfyui" ? imageReferencesMax(settings) > 0 : imageEditsReady(settings);
}

export async function generateStoryImage(
  settings: StorySettings,
  options: {
    prompt: string;
    mode: ImageMode;
    aspect: AspectPreset;
    seed?: number;
    // Pictures of the people in it, at most imageReferencesMax of them. The
    // prompt says who each one is.
    references?: readonly Buffer[];
    // What the picture must leave out, from the table's boundary.
    negative?: string;
    // The admin's test picture (src/lib/harness/picture-test.ts): the agent
    // may paint before its pictures are switched on for the tables.
    verifying?: boolean;
  },
): Promise<GeneratedImage> {
  const { verifying, ...request } = options;
  // OpenAI pictures run on the host's key and the agent program on the
  // admin's plan: the shared-host policy answers for both before anything
  // is painted (src/lib/shared-host.ts). ComfyUI is the host's own GPU.
  const paid =
    settings.imageBackend === "harness" || (settings.imageBackend === "openai" && openAiImagesPaid(settings));
  if (paid && !paidAiAllowedNow()) {
    throw new PaidAiRefusedError("images");
  }
  const started = Date.now();
  const image = await (settings.imageBackend === "openai"
    ? request.references?.length
      ? editOpenAiImage({ ...request, source: request.references[0], references: request.references.slice(1) }, settings)
      : generateOpenAiImage(request, settings)
    : settings.imageBackend === "harness"
      ? generateHarnessImage({ ...request, force: Boolean(verifying) })
      : // Everything else lands on ComfyUI, which was the previous behavior
        // for every producer-side call regardless of the selected backend.
        generateComfyImage({
          url: settings.comfyUrl || undefined,
          checkpoint: settings.comfyCheckpoint || undefined,
          ...request,
        }));
  recordUsage({
    kind: "image",
    role: request.mode,
    backend: settings.imageBackend === "openai" || settings.imageBackend === "harness" ? settings.imageBackend : "comfyui",
    // A catalog model chosen in Admin > Images paints every ComfyUI picture
    // (src/lib/comfyui.ts), whatever checkpoint the campaign kept.
    model:
      settings.imageBackend !== "comfyui"
        ? ""
        : (comfyModel(getGlobalConfig().images.comfyWorkflowPreset)?.label ?? settings.comfyCheckpoint),
    paid,
    units: 1,
    durationMs: Date.now() - started,
  });
  return image;
}

// Whether this campaign's backend can make one picture out of another, the
// same view with something changed: the OpenAI images API's edit endpoint,
// an agent program whose image tool edits (Grok's), or ComfyUI with any
// model, which repaints one region of the picture (issue 1343). The pop
// scare's two stills need it (src/lib/dm/images.ts); a table without it gets
// the one.
export function imageEditsReady(
  settings: Pick<StorySettings, "imageBackend" | "customBaseUrl" | "customApiKey" | "comfyCheckpoint">,
): boolean {
  if (settings.imageBackend === "comfyui") {
    return comfyModelPicked(settings.comfyCheckpoint);
  }
  return settings.imageBackend === "openai" ? openAiEditsReady(settings) : settings.imageBackend === "harness" && harnessEditsReady();
}

// A picture this server painted, changed as the prompt says, or one it drew
// itself for the painter to work from (`drawing`: a place's ground plan,
// src/lib/dm/place-plan.ts). Asks the same
// leave of the shared-host policy as a new picture and is counted the same.
// `whole`: the change may be anywhere in it, where a pop scare's is in the
// one region ComfyUI repaints; asked only of a painter paintsOverPictures names.
export async function editStoryImage(
  settings: StorySettings,
  options: ({ source: Pick<GeneratedImage, "url">; whole?: boolean; drawing?: undefined } | { drawing: Buffer; whole?: undefined; source?: undefined }) & { prompt: string; mode: ImageMode; aspect: AspectPreset; negative?: string },
): Promise<GeneratedImage> {
  if (!imageEditsReady(settings)) {
    throw new Error("This campaign's picture backend cannot change a picture.");
  }
  // Only a picture of our own making is ever sent anywhere.
  if (options.source && !isGeneratedImagePath(options.source.url)) {
    throw new Error("Only a picture this server painted can be changed.");
  }
  const backend = settings.imageBackend === "harness" ? "harness" : settings.imageBackend === "comfyui" ? "comfyui" : "openai";
  // ComfyUI is the host's own GPU, as for a new picture.
  const paid = backend === "harness" || (backend === "openai" && openAiImagesPaid(settings));
  if (paid && !paidAiAllowedNow()) {
    throw new PaidAiRefusedError("images");
  }
  const started = Date.now();
  const source = options.drawing ?? readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), "public", options.source.url));
  const request = { prompt: options.prompt, mode: options.mode, aspect: options.aspect };
  const over = Boolean(options.drawing || options.whole);
  const image = await (backend === "harness"
    ? generateHarnessImage({ ...request, source, negative: options.negative })
    : backend === "comfyui"
      ? generateComfyImage({
          url: settings.comfyUrl || undefined,
          checkpoint: settings.comfyCheckpoint || undefined,
          ...request,
          ...(over ? { over: source } : { source }),
          negative: options.negative,
        })
      : editOpenAiImage({ ...request, source }, settings));
  recordUsage({
    kind: "image",
    role: options.mode,
    backend,
    model: backend === "comfyui" ? (comfyModel(getGlobalConfig().images.comfyWorkflowPreset)?.label ?? settings.comfyCheckpoint) : "",
    paid,
    units: 1,
    durationMs: Date.now() - started,
  });
  return image;
}
