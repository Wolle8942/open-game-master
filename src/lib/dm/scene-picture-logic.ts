// When the story gets a new picture, and what the painter is told of it
// (scene-picture.ts does the work). The narrator was asked to call a picture
// "sparingly" and, by model, painted every other passage or none all evening;
// a screen that shows the scene needs one at each new place. So the server
// decides, by the table's pace, from the passage the table was told and
// nothing else: a picture can give away what the narrator kept back, and the
// GM's notes never reach the reader that writes its words. Pure.

import { replyJsonObject } from "@/lib/reply-json-logic";
import type { ScenePace, StagedPerson } from "@/lib/types";

// One narration, oldest first in a list of them.
export type Passage = {
  id: string;
  // Where the scene stood as it was told, "" when nothing is on record.
  place: string;
  createdAt: string;
  // It has a picture, or one on its way.
  pictured: boolean;
  // Its picture could not be made.
  failed: boolean;
};

// Passages from one picture to the next, so a busy scene is not repainted
// with every line. A new place waits for nothing.
export const PICTURE_GAP: Record<ScenePace, number> = { rare: 0, normal: 3, often: 2 };

// While the party is split up the scene cuts back and forth, and every cut
// is no new arrival: a picture of the place this recent still stands.
export const SPLIT_LOOKBACK = 12;

// The passages of the visit under way: those told in one run at the place of
// the last one, or while the party is split the recent ones told there.
export function thisVisit<T extends { place: string }>(passages: readonly T[], place: string, split: boolean): T[] {
  if (split) {
    return passages.slice(-SPLIT_LOOKBACK).filter((passage) => passage.place === place);
  }
  const left = passages.findLastIndex((passage) => passage.place !== place);
  return passages.slice(left + 1);
}

// Whether the newest passage gets a picture: "yes", "no", or "ask" when that
// hangs on how much changed in it.
export function pictureDue({
  pace,
  passages,
  split,
  fightEnded,
}: {
  pace: ScenePace;
  // The newest last.
  passages: readonly Passage[];
  split: boolean;
  // When the last fight ended, as an ISO time, or null.
  fightEnded: string | null;
}): "yes" | "no" | "ask" {
  const newest = passages.at(-1);
  if (!newest || newest.pictured) {
    return "no";
  }
  const earlier = passages.slice(0, -1);
  const gap = passages.length - 1 - passages.findLastIndex((passage) => passage.pictured || passage.failed);
  // A painter that just failed is given a rest, whatever there is to paint.
  if (earlier.slice(-PICTURE_GAP.normal).some((passage) => passage.failed)) {
    return "no";
  }
  const last = thisVisit(passages, newest.place, split).findLast((passage) => passage.pictured);
  if (!last || (fightEnded !== null && fightEnded > last.createdAt)) {
    return "yes";
  }
  return pace !== "rare" && gap >= PICTURE_GAP[pace] ? "ask" : "no";
}

// Somebody the reader may put in the picture. `mark` stands for them in its
// answer, so no name ever reaches the painter, which would letter it.
export type SceneFigure = StagedPerson & { mark: string; name: string; looks: string };

export type SceneReading = { change: "none" | "some" | "big"; picture: string };

export const SCENE_READER_START = "You are the illustrator's eye at a tabletop role-playing game";

const SYSTEM = `${SCENE_READER_START}. You read the passage the players were just told, in any language, and answer with exactly one JSON object and nothing else: {"change":"none"|"some"|"big","picture":"..."}.
change: how different the scene looks from the passages before it. big: a turn of the story one would remember (a reveal, a disaster, somebody important appears, the place is transformed). some: a change one would see (new people, another corner, other light or weather). none: talk, or more of the same.
picture: always written, in English, 60 to 120 words: the one moment to paint, as it stands at the end of the passage.
Say what is in the foreground, what is behind it, where each person stands and what they do with their hands, what they look at, the light and where it comes from, the materials and their age, and the mood.
Name only what can be seen. Everything you name is painted, so never say what is missing or what something is not.
Use only what the passages tell. Never add a person, a creature or a secret they do not show.
People: write each one you know by their mark, like [P1], and at the first mention add how they look and what they wear, from their looks, with the colour of their hair as it stays in any light. Show those the moment is about, four at most, each once. Anybody without a mark is seen from behind, far off or in shadow. Give everybody something in the scene to look at.
Write no names, no lettering and no art style.`;

const plain = (text: string) => text.replace(/\[[a-z]+:[^\]]*\]/gi, "").trim();

export function sceneReadMessages({
  place,
  before,
  passage,
  figures,
}: {
  place: string;
  // What was told just before, oldest first.
  before: readonly string[];
  passage: string;
  figures: readonly SceneFigure[];
}) {
  const parts = [
    place ? `Place: ${place}` : "",
    figures.length ? `People:\n${figures.map(({ mark, name, who, looks }) => `[${mark}] ${name || "somebody unnamed"}: ${who}${looks ? `. ${looks}` : ""}`).join("\n")}` : "",
    before.length ? `Told before:\n${before.map((text) => plain(text).slice(-900)).join("\n\n")}` : "",
    `Passage:\n${plain(passage).slice(0, 4000)}`,
  ];
  return [
    { role: "system" as const, content: SYSTEM },
    { role: "user" as const, content: parts.filter(Boolean).join("\n\n") },
  ];
}

export function parseSceneReading(reply: string): SceneReading | null {
  const answer = replyJsonObject(reply) as { change?: unknown; picture?: unknown } | null;
  if (!answer || typeof answer.picture !== "string" || !answer.picture.trim()) {
    return null;
  }
  const change = answer.change === "big" || answer.change === "some" ? answer.change : "none";
  return { change, picture: answer.picture.replace(/\s+/g, " ").trim().slice(0, 1400) };
}

// `hinted`: the narrator asked for a picture of this passage itself.
export function changeEnough(pace: ScenePace, change: SceneReading["change"], hinted: boolean): boolean {
  if (pace === "rare") {
    return false;
  }
  return hinted || change === "big" || (pace === "often" && change === "some");
}

// The reader's words with each mark turned into the person's own, and those
// people in the order they come in: the first are the ones a painter that
// takes only so many portraits is shown.
export function stagedPicture(picture: string, figures: readonly SceneFigure[]): { prompt: string; people: StagedPerson[] } {
  const people: StagedPerson[] = [];
  const prompt = picture.replace(/\[(P\d+)\]/g, (_, mark: string) => {
    const figure = figures.find((each) => each.mark === mark);
    if (!figure) {
      return "somebody";
    }
    if (!people.some((person) => person.who === figure.who)) {
      people.push({ who: figure.who, portrait: figure.portrait });
    }
    return figure.who;
  });
  return { prompt, people };
}

// Two heroes alike in every word still need telling apart.
export function toldApart(words: readonly string[]): string[] {
  const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
  return words.map((word, index) => {
    if (words.filter((each) => each === word).length < 2) {
      return `the ${word}`;
    }
    const nth = words.slice(0, index).filter((each) => each === word).length;
    return `the ${ORDINALS[nth] ?? `${nth + 1}th`} ${word}`;
  });
}

// What goes after the scene's words when its painter is shown portraits.
export function referenceWords(shown: readonly string[]): string {
  if (!shown.length) {
    return "";
  }
  const who = shown.map((words, index) => `Reference picture ${index + 1} is the face of ${words}.`).join(" ");
  return `${who} Paint each of them as that same person, with the same face, age, hair colour and skin, in the pose, clothes and light of this scene.`;
}
