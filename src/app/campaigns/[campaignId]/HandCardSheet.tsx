"use client";

import type { CSSProperties, ReactNode } from "react";
import { GameIcon } from "@/components/ui/GameIcon";
import { Sheet } from "@/components/ui/Sheet";
import { handCardArtwork } from "@/lib/battlemap/card-art";
import { castRefusalLine } from "@/lib/battlemap/cast-refusal-words";
import type { HandCard } from "@/lib/battlemap/hand";
import { cardDisplayName } from "@/lib/battlemap/hand-display";
import { costLabel, type PreviewRow } from "@/lib/battlemap/hand-play";
import { cn } from "@/lib/cn";
import { useLocale, useT } from "@/lib/locale";
import { ui } from "@/lib/ui";
import { HandFullText } from "@/app/campaigns/[campaignId]/HandAimBar";
import { HandPreviewRows, typeLabel, typeTone } from "@/app/campaigns/[campaignId]/HandCardFace";

// A card pressed with a finger, held up large. A finger has no hover, so the
// outcome preview over the fan never opened for it, and the press put a small
// bar where the cards had been with nothing to say that the card was only
// raised, not played. Here the card is read at a size that reads, aimed, and
// played by a button that says so. A mouse keeps the fan, its previews and the
// aim bar (useFinger.ts tells the two apart).
export function HandCardSheet({
  card,
  genre,
  notice,
  onClose,
  children,
}: {
  card: HandCard;
  genre?: string | null;
  // The Hand's own notice line lies under this sheet's dimmed page, so a
  // refusal (out of reach, the floor is held) is said here as well.
  notice: string | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const locale = useLocale();
  const artwork = handCardArtwork(card, genre);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={cardDisplayName(card, locale)}
      className="hand-card-sheet"
    >
      <div className="hand-big-top">
        <span className="hand-type-chip" style={{ "--chip-tone": typeTone(card.type) } as CSSProperties}>
          {typeLabel(t, card.type)}
        </span>
        <span className="hand-cost" data-cost={card.cost}>
          {costLabel(card.cost, t)}
        </span>
        <span className="hand-range ml-auto">{card.range}</span>
      </div>
      <div className="hand-big-art" aria-hidden="true">
        <GameIcon icon={artwork} size={artwork.kind === "action" ? "h-20 w-40" : "size-20"} />
      </div>
      {children}
      {notice ? (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {notice}
        </p>
      ) : null}
    </Sheet>
  );
}

// What the sheet holds for a card that is not aimed: one that cannot be played
// now, with the reason, or a rider, which waits for the next attack. A press
// used to attach a rider at once, so a finger could not read it first.
export function HandCardWords({
  card,
  rows,
  attached,
  onToggle,
  onClose,
}: {
  card: HandCard;
  rows: PreviewRow[];
  attached: boolean;
  // Put the rider on the next attack or take it off; null for a held card.
  onToggle: (() => void) | null;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="hand-read" role="region" aria-label={card.disabled ? t("{name}, cannot be played now", { name: cardDisplayName(card, locale) }) : cardDisplayName(card, locale)}>
      {card.rules ? <p className="hand-aim-rules font-serif leading-snug text-stone-300">{card.rules}</p> : null}
      <HandFullText card={card} />
      {rows.length ? (
        <div className="hand-rows-box mt-2">
          <HandPreviewRows rows={rows} />
        </div>
      ) : null}
      {card.disabled ? <p className="mt-2 text-sm text-amber-300">{castRefusalLine(card.disabled, t, locale)}</p> : null}
      <div className="hand-aim-send">
        <button type="button" onClick={onClose} className={cn(ui.btnSmall, "min-h-12 justify-center")}>
          {t("Close", { context: "action.close" })}
        </button>
        {onToggle ? (
          <button type="button" onClick={onToggle} className={ui.btnPrimary}>
            {attached ? t("Take off the next attack") : t("Add to the next attack")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
