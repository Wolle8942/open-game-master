"use client";

import { ChevronsUp, Dices, Swords } from "lucide-react";
import { TokenFace } from "@/app/campaigns/[campaignId]/BoardChrome";
import { describeCall, type UtilityCall } from "@/lib/dm/call-tracker-logic";
import { useT } from "@/lib/locale";
import { speakerFaces } from "@/lib/speaker-faces";
import type { CharacterSheet } from "@/lib/schemas/sheet";

// The TV's word on a face that the table waits on its dice.
export function TvRollingTag() {
  const t = useT();
  return (
    <span className="tv-rolling" role="status">
      <Dices className="size-[1.2em] shrink-0" aria-hidden="true" />
      {t("Is rolling")}
    </span>
  );
}

// The hero has earned a level, and its choices are still to be made.
export function TvLevelUpTag() {
  const t = useT();
  return (
    <span className="tv-rolling tv-leveling">
      <ChevronsUp className="size-[1.2em] shrink-0" aria-hidden="true" />
      {t("Level up")}
    </span>
  );
}

// The first fight at a place opens on a plain board: said here, so nobody is
// startled when the painted map takes its place.
export function TvMapComing({ calls }: { calls: readonly UtilityCall[] }) {
  const t = useT();
  return (
    <p className="tv-setting-up" role="status">
      {calls.some((call) => call.kind === "board") ? (
        <span>
          <Swords className="size-[1.1em] shrink-0" aria-hidden="true" />
          {t(describeCall("board"))}
        </span>
      ) : null}
    </p>
  );
}

// Who is rolling, over a board that shows no turn order to say it on: a
// fight's first moments, while everyone rolls initiative.
export function TvRollers({ rolling, sheets }: { rolling: ReadonlySet<string>; sheets: readonly CharacterSheet[] }) {
  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
  const rollers = sheets.filter((sheet) => rolling.has(sheet.id));
  if (!rollers.length) {
    return null;
  }
  return (
    <ul className="tv-rollers">
      {rollers.map((sheet) => (
        <li key={sheet.id} className="tv-roller" data-tv-rolling={sheet.id}>
          <span className="tv-plate-face">
            <TokenFace candidates={speakerFaces({ kind: "pc", id: sheet.id, name: sheet.name }, byId) ?? []} name={sheet.name} className="size-full" />
            <TvRollingTag />
          </span>
          <span className="tv-plate-name">{sheet.name}</span>
        </li>
      ))}
    </ul>
  );
}
