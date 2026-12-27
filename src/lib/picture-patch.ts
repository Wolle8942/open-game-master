// The files behind picture-patch-logic.ts: a painted picture and its edited
// answer in, the first picture with only the changed places out. Saved as
// PNG, so a map changed ten times is not ten times squeezed.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodePicture, encodePng, scheduleImageVariants } from "@/lib/image-variants";
import { recordMediaFile } from "@/lib/media-access";
import { patchPicture } from "@/lib/picture-patch-logic";
import type { GeneratedImage } from "@/lib/types";

function fileOf(url: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", url);
}

// Null when the answer holds no change, or is another picture altogether.
export async function patchedPicture(before: GeneratedImage, after: GeneratedImage, maxShare: number): Promise<GeneratedImage | null> {
  const first = await decodePicture(await readFile(fileOf(before.url)));
  const second = await decodePicture(await readFile(fileOf(after.url)), { width: first.width, height: first.height });
  const patch = patchPicture(first, second, maxShare);
  if (patch.kind !== "patched") {
    console.warn(`[map] an edit was not used: ${patch.kind === "same" ? "nothing in it changed" : `it changed the whole picture (${Math.round(patch.share * 100)}%, noise ${patch.noise.toFixed(1)})`}`);
    return null;
  }
  const id = crypto.randomUUID();
  const url = `/generated/${Date.now()}-patched-${id}.png`;
  await writeFile(fileOf(url), await encodePng(patch.picture));
  scheduleImageVariants(fileOf(url));
  recordMediaFile(url);
  return { ...after, id, url, width: first.width, height: first.height };
}
