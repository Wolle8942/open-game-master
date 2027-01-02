// Which picture of the story the TV shows while it is told (useTvScene.ts):
// the newest one of the place the voice is at, or the map when there is
// none. Only what has been read aloud counts, so a picture never gives away
// how a passage ends. Pure.

import { thisVisit } from "@/lib/dm/scene-picture-logic";

// A narration told out on this screen, oldest first in a list of them.
export type ToldPassage = {
  place: string;
  url: string | null;
  // Its picture is being painted.
  coming: boolean;
};

// A new place keeps the picture before it for this many passages, its own
// being read for and painted meanwhile. After that none is coming.
export const WAIT_PASSAGES = 2;

export function tvScene({
  told,
  place,
  split,
  staged,
}: {
  told: readonly ToldPassage[];
  // The place on the screen.
  place: string;
  // The party is in several places: the picture before may be of the others.
  split: boolean;
  // The server gives every new place a picture at this table.
  staged: boolean;
}): string | null {
  const here = told.at(-1)?.place === place || split ? thisVisit(told, place, split) : [];
  const own = here.findLast((passage) => passage.url)?.url;
  if (own) {
    return own;
  }
  const coming = here.some((passage) => passage.coming) || (staged && here.length <= WAIT_PASSAGES);
  return coming && !split ? (told.findLast((passage) => passage.url)?.url ?? null) : null;
}
