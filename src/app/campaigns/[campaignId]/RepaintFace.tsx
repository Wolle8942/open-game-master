"use client";

import { Brush, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useT } from "@/lib/locale";
import { useRepaintCampaign } from "./repaint-context";

// "Paint a new portrait" under an NPC's enlarged face, for whoever runs the
// table: a face that does not fit the story is painted again from what the
// party has read. The new one arrives with the cast and takes this one's
// place, so the button only waits for the picture above it to change.
export function RepaintFace({ npcId, src }: { npcId: string; src: string }) {
  const t = useT();
  const campaignId = useRepaintCampaign();
  const [asked, setAsked] = useState("");
  const [error, setError] = useState("");
  if (!campaignId) {
    return null;
  }
  const painting = asked === src;

  async function repaint() {
    setAsked(src);
    setError("");
    try {
      const response = await fetch(`/api/campaigns/${campaignId}/dm/npcs/${npcId}/repaint`, { method: "POST" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.error === "string" ? data.error : "");
      }
    } catch (failure) {
      setAsked("");
      setError((failure instanceof Error && failure.message) || t("Something went wrong."));
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        disabled={painting}
        onClick={() => void repaint()}
        data-testid="repaint-face"
        className="flex min-h-10 items-center gap-2 rounded-md border border-stone-700 bg-stone-950/80 px-3 text-sm text-stone-300 hover:text-stone-100 disabled:opacity-70"
      >
        {painting ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Brush className="size-4" aria-hidden="true" />}
        <span aria-live="polite">{painting ? t("Painting...") : t("Paint a new portrait")}</span>
      </button>
      {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
    </div>
  );
}
