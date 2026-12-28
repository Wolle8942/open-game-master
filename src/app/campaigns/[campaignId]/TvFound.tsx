"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { findsAfter, type Find } from "@/app/campaigns/[campaignId]/tv-found-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { useToldAloud } from "@/app/campaigns/[campaignId]/useToldAloud";
import { GameIcon } from "@/components/ui/GameIcon";
import { cn } from "@/lib/cn";
import { contentName } from "@/lib/content/names";
import { inventoryItemIcon } from "@/lib/inventory-art-logic";
import { useLocale, useT } from "@/lib/locale";

const HELD_MS = 6_000;
const GOING_MS = 750;
// More than this is loot for the sheet to list.
const MOST = 3;

// What a hero has just been given, large on the TV once the passage that
// tells it has been read, so the screen never gives the find away.
// `busy`: the dice are out, and have the screen first.
export function TvFound({ state, busy }: { state: CampaignState; busy: boolean }) {
  // Only what comes in while this screen is up.
  const [seen, setSeen] = useState(() => state.auditLog.reduce((most, row) => Math.max(most, row.seq), 0));
  const [shown, setShown] = useState<Find | null>(null);
  const told = useToldAloud(state);
  const covered = busy || Boolean(state.curtain || state.handout || state.titleCard);
  const next = !shown && told && !covered ? findsAfter(state.auditLog, seen) : [];
  const waiting = next[0]?.ids.join() ?? "";
  const newest = useRef(next);
  useEffect(() => {
    newest.current = next;
  });
  useEffect(() => {
    if (!waiting) {
      return;
    }
    // A breath after the last word, and time for the rest of what they took.
    const timer = window.setTimeout(() => setShown(newest.current[0] ?? null), 700);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  if (!shown) {
    return null;
  }
  const sheet = state.sheets.find((each) => each.id === shown.characterId);
  return (
    <FoundCard
      key={shown.ids[0]}
      find={shown}
      taker={sheet?.name ?? ""}
      equipment={sheet?.equipment ?? []}
      onDone={() => {
        setSeen((before) => Math.max(before, shown.seq));
        setShown(null);
      }}
    />
  );
}

type Equipment = CampaignState["sheets"][number]["equipment"];

function FoundCard({ find, taker, equipment, onDone }: { find: Find; taker: string; equipment: Equipment; onDone: () => void }) {
  const t = useT();
  const locale = useLocale();
  const card = useRef<HTMLDivElement>(null);
  const [going, setGoing] = useState<CSSProperties | null>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  const { characterId } = find;
  useEffect(() => {
    const go = window.setTimeout(() => {
      const from = card.current?.getBoundingClientRect();
      const face = document.querySelector(`[data-tv-face="${CSS.escape(characterId)}"] .tv-face-frame`)?.getBoundingClientRect();
      const to = from && face ? `translate(${face.x + face.width / 2 - from.x - from.width / 2}px, ${face.y + face.height / 2 - from.y - from.height / 2}px) scale(0.12)` : "none";
      setGoing({ transform: to });
    }, HELD_MS);
    const end = window.setTimeout(() => done.current(), HELD_MS + GOING_MS);
    return () => {
      window.clearTimeout(go);
      window.clearTimeout(end);
    };
  }, [characterId]);
  const items = find.items.slice(0, MOST);
  const more = find.items.length - items.length;
  return (
    <div ref={card} role="status" className={cn("tv-found", going && "tv-found-going")} style={going ?? undefined} data-tv-found>
      <span className="flex shrink-0 -space-x-3">
        {items.map((item, at) => (
          <GameIcon key={at} icon={inventoryItemIcon(equipment.find((row) => row.name === item.name) ?? { name: item.name })} size="size-[clamp(3.5rem,11vh,7.5rem)]" />
        ))}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="tv-found-label">{t("Found")}</span>
        <span className="tv-found-name">
          {items.map((item) => `${contentName("items", item.name, locale)}${item.qty > 1 ? ` × ${item.qty}` : ""}`).join(", ")}
          {more > 0 ? ` ${t("+{count} more", { count: more })}` : ""}
        </span>
        {taker ? <span className="tv-found-taker">{t("{name} takes it", { name: taker })}</span> : null}
      </span>
    </div>
  );
}
