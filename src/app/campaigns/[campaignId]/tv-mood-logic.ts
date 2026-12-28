// What moves over a place's map on the TV (TvMood.tsx draws it): read from
// the hour, the weather, the kind of place and what is painted on its map
// (src/lib/scene/scenery-logic.ts). Pure, so scripts/test-tv-mood.mjs loads
// it directly.
import type { SceneState } from "@/lib/scene/state";
import type { Scenery } from "@/lib/scene/scenery-logic";
import type { SkyAbove } from "@/lib/scene/sky-above";

export type Wash = "morning" | "dusk" | "night" | "lamplit" | "overcast" | "snow" | "ground";
export type Falling = "rain" | "storm" | "snow" | "fog";

export type Mood = {
  washes: Wash[];
  falling: Falling | null;
  // The painted flames shine out of the dark.
  lit: boolean;
  // Sparks over open fires: rain puts them out.
  embers: boolean;
  clouds: boolean;
  mist: boolean;
  leaves: number;
  fireflies: boolean;
  gale: boolean;
};

const MISTY: ReadonlySet<string> = new Set(["dungeon", "cave", "seaside_cave", "crypt", "sewer", "mine", "swamp", "graveyard"]);
const WOODED: ReadonlySet<string> = new Set(["forest", "enchanted_forest", "deep_forest"]);
const FIREFLIES: ReadonlySet<string> = new Set([...WOODED, "jungle", "swamp", "river", "camp", "plains", "graveyard"]);

export function moodOf(scene: SceneState | null, kind: string | null, above: SkyAbove | null): Mood {
  const bed = kind ?? "";
  const part = scene?.dayPart ?? "day";
  const sky = scene?.weather?.sky ?? "clear";
  const open = above === "open";
  const falling = open && (sky === "rain" || sky === "storm" || sky === "snow" || sky === "fog") ? sky : null;
  const wet = falling === "rain" || falling === "storm";
  const dark = above === "ground" || part === "dusk" || part === "evening" || part === "night";
  const washes: Wash[] = [];
  if (above === "ground") {
    // No hour reaches down there.
    washes.push("ground");
  } else if (scene) {
    if (part === "dawn" || part === "morning") washes.push("morning");
    // A room is lived in by its lamps after dark: a breath of blue in the
    // corners and no more. The night outside made a taproom black between its
    // candles (reported from play on 2026-12-28). A place not known to lie
    // outside is taken for a room here too, as the lighter mistake.
    if (dark && !open) washes.push("lamplit");
    if (open && part === "dusk") washes.push("dusk");
    if (open && (part === "evening" || part === "night")) washes.push("night");
  }
  if (falling === "snow") {
    washes.push("snow");
  } else if (!dark && (falling || (open && sky === "overcast"))) {
    washes.push("overcast");
  }
  const cold = scene?.season === "winter" || scene?.weather?.temperature === "cold" || scene?.weather?.temperature === "frigid";
  return {
    washes,
    falling,
    lit: dark,
    embers: !wet,
    clouds: open && !dark && (sky === "clear" || sky === "wind"),
    mist: above === "ground" ? MISTY.has(bed) : open && dark && falling !== "fog" && MISTY.has(bed),
    leaves: open && falling !== "snow" && WOODED.has(bed) ? (scene?.season === "autumn" ? 16 : scene?.season === "winter" ? 0 : 6) : 0,
    fireflies: open && dark && !wet && !cold && FIREFLIES.has(bed),
    gale: open && (sky === "storm" || scene?.weather?.wind === "gale"),
  };
}

// Whether anything needs drawing again and again. A screen with nothing on it
// that moves is drawn once: the TV is often a picture sent over the network
// from the computer that also runs the storyteller.
export function moves(mood: Mood, scenery: Scenery | null): boolean {
  return Boolean(
    mood.falling || mood.clouds || mood.mist || mood.leaves || mood.fireflies ||
    (scenery && (scenery.water.length || scenery.glows.length || scenery.chimneys.length || (mood.lit && scenery.lights.length) || (mood.embers && scenery.lights.some((light) => light.kind === "fire")))),
  );
}
