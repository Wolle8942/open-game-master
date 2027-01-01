import type { Weather } from "@/lib/scene/state";
import { describeWeather } from "@/lib/srd/weather";

// The sky's sentence at the head of a table line, in the reader's language.
// set_weather stores the engine's English (describeWeather), because the
// storyteller reads the same words, and the reason after it in the table's
// own language: a German table read "Weather: cold, driving rain. Der Sturm
// lässt nach." The sentence is one of a few hundred the engine can build, so
// it is looked up whole, never guessed at from its parts.

type T = (key: string, vars?: Record<string, string | number>) => string;

const SKIES: Weather["sky"][] = ["clear", "overcast", "rain", "storm", "snow", "fog", "wind"];
const TEMPERATURES: Weather["temperature"][] = ["frigid", "cold", "mild", "warm", "hot"];
const WINDS: Weather["wind"][] = ["calm", "breeze", "gale"];
const AMOUNTS: Weather["precipitation"][] = [0, 1, 2, 3];

let built: Set<string> | undefined;
function sentences(): Set<string> {
  if (!built) {
    built = new Set();
    for (const sky of SKIES) {
      for (const temperature of TEMPERATURES) {
        for (const wind of WINDS) {
          for (const precipitation of AMOUNTS) {
            built.add(describeWeather({ sky, temperature, wind, precipitation }));
          }
        }
      }
    }
  }
  return built;
}

const wordsOf = (t: T): Record<string, string> => ({
  "Weather: bitterly cold": t("Weather: bitterly cold"),
  "Weather: cold": t("Weather: cold"),
  "Weather: mild": t("Weather: mild"),
  "Weather: warm": t("Weather: warm"),
  "Weather: hot": t("Weather: hot"),
  "a clear sky": t("a clear sky"),
  "a low grey overcast": t("a low grey overcast"),
  "light rain": t("light rain"),
  "driving rain": t("driving rain"),
  "a storm": t("a storm"),
  "falling snow": t("falling snow"),
  "heavy snow": t("heavy snow"),
  "thick fog": t("thick fog"),
  "a hard wind under a clear sky": t("a hard wind under a clear sky"),
  "a breeze": t("a breeze"),
  "a gale blowing": t("a gale blowing"),
  "visibility is poor": t("visibility is poor"),
  "visibility is very poor": t("visibility is very poor"),
});

// The line with its weather sentence translated and the rest as written. A
// line that opens on no sentence of the engine's comes back untouched.
export function weatherNoteWords(t: T, raw: string): string {
  const end = raw.indexOf(".") + 1;
  const sentence = raw.slice(0, end);
  if (!sentences().has(sentence)) {
    return raw;
  }
  const words = wordsOf(t);
  const said = sentence
    .slice(0, -1)
    .split(/([,;] )/)
    .map((part) => words[part] ?? part)
    .join("");
  return `${said}.${raw.slice(end)}`;
}
