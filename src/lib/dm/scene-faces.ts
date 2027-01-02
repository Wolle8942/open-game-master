// What the painter of a staged scene (scene-picture.ts) needs as its turn
// comes: whether anybody still waits for it, and the portraits it is shown.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { listRecentMessages } from "@/lib/db/messages";
import { SPLIT_LOOKBACK } from "@/lib/dm/scene-picture-logic";
import { imageSize } from "@/lib/image-format";
import { decodePicture, encodePng } from "@/lib/image-variants";
import type { ImageRequest } from "@/lib/types";
import { isGeneratedImagePath, isUploadedImagePath } from "@/lib/uploads";

export { referenceWords } from "@/lib/dm/scene-picture-logic";

// Whether a later scene has been asked for while this one waited for the
// painter: the table has moved on, and the old one would only hold the new
// one up. One somebody asked for by hand is always painted.
export function sceneOvertaken(campaignId: string, messageId: string, request: ImageRequest): boolean {
  if (!request.staged || request.staged.asked) {
    return false;
  }
  const messages = listRecentMessages(campaignId, SPLIT_LOOKBACK * 2);
  const at = messages.findIndex((message) => message.id === messageId);
  return at >= 0 && messages.slice(at + 1).some((message) => message.imageRequest?.staged && message.imageRequest.needed);
}

// A face is sent no larger than a painter looks at it.
const FACE_SIDE = 1024;

// The portraits a painter is shown, and whose they are. One that cannot be
// read leaves its person to the words.
export async function facesOf(request: ImageRequest, most: number): Promise<{ shown: string[]; references: Buffer[] }> {
  const shown: string[] = [];
  const references: Buffer[] = [];
  for (const { who, portrait } of request.staged?.people ?? []) {
    if (references.length >= most) {
      break;
    }
    if (!isUploadedImagePath(portrait) && !isGeneratedImagePath(portrait)) {
      continue;
    }
    try {
      const bytes = await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), "public", portrait));
      const { width, height } = imageSize(bytes);
      const scale = FACE_SIDE / Math.max(width, height, 1);
      const face = scale < 1 ? Buffer.from(await encodePng(await decodePicture(bytes, { width: Math.round(width * scale), height: Math.round(height * scale) }))) : bytes;
      references.push(face);
      shown.push(who);
    } catch (error) {
      console.error("[scene-picture] a portrait could not be read", error);
    }
  }
  return { shown, references };
}
