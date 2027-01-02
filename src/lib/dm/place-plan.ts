// Has a place's ground plan written, painted over and laid under its map (the
// why and the pure half are in src/lib/battlemap/place-plan-logic.ts). One
// text call more per new map, and none when a fight starts there: the board
// and its furniture are the plan's. Every step that fails leaves the map to be
// painted from its words, and its board to be read off it (place-board.ts), as
// before there were plans.
import { readFile } from "node:fs/promises";
import { MAP_NEGATIVE } from "@/lib/art-direction";
import { drawPlan, paintedPlanPrompt, parsePlan, shownPlanPrompt, planBoard, planFurniture, planOnPicture, planQuestion, type PlacePlan } from "@/lib/battlemap/place-plan-logic";
import type { PlaceBoard } from "@/lib/battlemap/place-board-logic";
import type { Campaign } from "@/lib/db/campaigns";
import { boardOf, pictureFile } from "@/lib/dm/place-board";
import { requestDmMessage } from "@/lib/dm/model";
import { editStoryImage } from "@/lib/image-generate";
import { decodePicture, encodePng } from "@/lib/image-variants";
import type { GeneratedImage } from "@/lib/types";

// Asked of the storyteller, as a map is read (askOfPicture): a plan is exact
// work. Not asked twice, since the map waits for it.
async function writePlan(campaign: Campaign, place: { name: string; layout: string }): Promise<PlacePlan | null> {
  const result = await requestDmMessage(
    campaign.settings,
    [{ role: "user", content: planQuestion(place) }],
    { meta: { task: "place_plan" }, thinking: false, temperature: 0.4, maxOutputTokens: 8_000 },
  );
  const plan = result.error ? null : parsePlan(String(result.message?.content ?? ""));
  if (!plan) {
    console.warn(`[place-plan] no plan could be read for a map (${result.error ? `the model gave no answer, ${result.error.status}` : "the answer does not hold together"}); it is painted from its words`);
  }
  return plan;
}

// The map painted over its plan, or null where it has to be painted from
// `words` alone.
export async function paintFromPlan(
  campaign: Campaign,
  place: { name: string; layout: string; look: string; people: string },
  words: string,
): Promise<{ image: GeneratedImage; board: PlaceBoard | null } | null> {
  try {
    const plan = await writePlan(campaign, place);
    if (!plan) {
      return null;
    }
    const drawing = Buffer.from(await encodePng(drawPlan(plan)));
    const painted = await editStoryImage(campaign.settings, {
      drawing,
      // ComfyUI's models paint whatever the words name, rules and warnings
      // included; the others follow the long instruction.
      prompt: campaign.settings.imageBackend === "comfyui" ? shownPlanPrompt(plan, place) : paintedPlanPrompt(plan, words),
      mode: campaign.settings.imageMode,
      aspect: "landscape",
      negative: MAP_NEGATIVE,
    });
    // What the map shows, for who compares it with the story (map-read.ts).
    const image = { ...painted, prompt: words };
    const board = await boardFromPlan(plan, image, Boolean(place.people)).catch((error: unknown) => {
      console.error("[place-plan] the map stands, its board does not", error);
      return null;
    });
    return { image, board };
  } catch (error) {
    console.error("[place-plan] the map is painted from its words", error);
    return null;
  }
}

async function boardFromPlan(plan: PlacePlan, image: GeneratedImage, people: boolean): Promise<PlaceBoard | null> {
  const reading = planBoard(plan);
  const grid = reading && planOnPicture(plan, await decodePicture(await readFile(pictureFile(image.url))));
  if (!reading || !grid) {
    console.warn("[place-plan] the painter went its own way; the board is read off the map when a fight starts there");
    return null;
  }
  const board = await boardOf(image.url, grid, reading);
  console.log(`[place-plan] ${reading.width}x${reading.height} squares known from the plan`);
  return {
    ...board,
    furniture: planFurniture(plan, reading),
    ...(people ? { peopled: { grid, column: reading.column, row: reading.row } } : {}),
  };
}
