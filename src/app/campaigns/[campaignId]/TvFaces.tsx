"use client";

import type { CSSProperties } from "react";
import { TokenFace } from "@/app/campaigns/[campaignId]/BoardChrome";

export type TvFace = { id: string; name: string; faces: string[] };

// As many as can still be made out across a room; the rest are counted.
const MOST = 8;

// The people on one side of the TV's map (TvPlace.tsx). The faces take the
// height they are given between them, so two stand large and six still fit
// (gm-table.css .tv-faces). A face that joins comes up large and settles
// into its place, so the room sees who it is.
export function TvFaces({ label, people }: { label: string; people: TvFace[] }) {
  const shown = people.length > MOST ? people.slice(-(MOST - 1)) : people;
  const cells = shown.length + (people.length > shown.length ? 1 : 0);
  const columns = cells > 4 ? 2 : 1;
  return (
    <aside className="tv-faces" aria-label={label}>
      <ul style={{ "--tv-rows": Math.ceil(cells / columns), "--tv-columns": columns } as CSSProperties}>
        {shown.map((person) => (
          <li key={person.id} className="tv-face" data-tv-face={person.id}>
            {/* Keyed by the picture, so a portrait painted anew comes up too. */}
            <span key={person.faces[0]} className="tv-face-frame">
              <TokenFace candidates={person.faces} name={person.name} className="size-full" width={1024} />
            </span>
            {person.name ? <span className="tv-face-name">{person.name}</span> : null}
          </li>
        ))}
        {people.length > shown.length ? <li className="tv-face-more">+{people.length - shown.length}</li> : null}
      </ul>
    </aside>
  );
}
