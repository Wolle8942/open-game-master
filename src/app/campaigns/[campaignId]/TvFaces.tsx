"use client";

import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";
import type { Fallen } from "@/lib/battlemap/fallen";
import type { hpTone } from "@/lib/dm/gm-tracker-logic";
import { useT } from "@/lib/locale";
import { TokenFace } from "@/app/campaigns/[campaignId]/BoardChrome";
import { TvHpBar } from "@/app/campaigns/[campaignId]/TvHpBar";
import { TvLevelUpTag, TvRollingTag } from "@/app/campaigns/[campaignId]/TvRolling";

// How somebody of the party is: only they have it, since how hurt anyone else
// is stays the story's to tell. The conditions are words to show.
export type TvHealth = { current: number; max: number; temp: number; conditions: string[] };
export type TvFace = { id: string; name: string; faces: string[]; health?: TvHealth; rolling?: boolean; fallen?: Fallen | null; level?: number; levelUp?: boolean };

const BAR: Record<ReturnType<typeof hpTone>, string> = {
  full: "bg-emerald-400",
  hurt: "bg-emerald-400",
  bloodied: "bg-amber-400",
  down: "bg-red-500",
};

// As many as can still be made out across a room; the rest are counted.
const MOST = 8;

// How long a name is and its longest word, for the size it is set in
// (gm-table.css .tv-face-name). A hyphen is a place to break.
const nameRoom = (name: string) => ({ "--tv-letters": [...name].length, "--tv-word": Math.max(...name.split(/[\s-]+/u).map((word) => [...word].length)) }) as CSSProperties;

// The people on one side of the TV's map (TvPlace.tsx). The faces take the
// height they are given between them, so two stand large and six still fit
// (gm-table.css .tv-faces). A face that joins comes up large and settles
// into its place, so the room sees who it is.
//
// Whoever the narration speaks for grows in their place while the others on
// their side draw in, so the map between them never moves.
export function TvFaces({ label, people, speaking = "" }: { label: string; people: TvFace[]; speaking?: string }) {
  const t = useT();
  const shown = people.length > MOST ? people.slice(-(MOST - 1)) : people;
  const cells = shown.length + (people.length > shown.length ? 1 : 0);
  const columns = cells > 4 ? 2 : 1;
  return (
    <aside className={cn("tv-faces", people.some((person) => person.health) && "tv-faces-health")} aria-label={label} data-speaking={shown.some((person) => person.id === speaking) ? "" : undefined}>
      <ul style={{ "--tv-rows": Math.ceil(cells / columns), "--tv-columns": columns } as CSSProperties}>
        {shown.map((person) => (
          <li key={person.id} className="tv-face" data-tv-face={person.id} data-speaks={person.id === speaking ? "" : undefined}>
            {/* Keyed by the picture, so a portrait painted anew comes up too. */}
            <span key={person.faces[0]} className="tv-face-frame">
              <TokenFace candidates={person.faces} name={person.name} fallen={person.fallen} className="size-full" width={1024} />
              {person.rolling ? <TvRollingTag /> : person.levelUp ? <TvLevelUpTag /> : null}
            </span>
            {person.level ? <span className="tv-face-level" role="img" aria-label={t("Level {level}", { level: person.level })}><span aria-hidden="true">{person.level}</span></span> : null}
            {person.name ? <span className="tv-face-name" style={nameRoom(person.name)}>{person.name}</span> : null}
            {person.health ? (
              <>
                <TvHpBar health={person.health} tones={BAR} className="tv-face-bar" />
                <span className="tv-face-hp">
                  {person.health.current}
                  {person.health.temp ? <span className="tv-hp-temp"> +{person.health.temp} </span> : null}/{person.health.max} {t("HP")}
                </span>
                {person.health.conditions.length ? <span className="tv-face-conditions">{person.health.conditions.join(" · ")}</span> : null}
              </>
            ) : null}
          </li>
        ))}
        {people.length > shown.length ? <li className="tv-face-more">+{people.length - shown.length}</li> : null}
      </ul>
    </aside>
  );
}
