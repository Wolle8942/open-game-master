// What is over the party on the TV's place view (TvMood.tsx): whether it may
// rain there. Pure and small, since the screen loads it.
import { PLACE_KIND_OF_SCENE } from "../dm/notice-logic.ts";

// Scenes that lie outside but have insides of their own: a shop in a town, a
// cabin on a ship. The storyteller files both under the same scene.
const HAS_INSIDES: ReadonlySet<string> = new Set(["town", "city", "market", "harbour", "ruins", "ship"]);

export type SkyAbove = "open" | "roof" | "ground";

// What is over the party, for a screen that lets it rain. Weather in a
// taproom is worse than none on a street, so whatever is not settled is null
// and gets none. notice-logic.ts placeKindOf leans the other way, since the
// rules need a light to roll in.
export function skyAbove(scene: string | null | undefined, inside: boolean | null | undefined): SkyAbove | null {
  const kind = scene ? PLACE_KIND_OF_SCENE[scene] : null;
  if (kind === "underground") {
    return "ground";
  }
  if (kind === "indoors" || inside === true) {
    return "roof";
  }
  return inside === false || (kind === "outdoors" && !HAS_INSIDES.has(scene!)) ? "open" : null;
}
