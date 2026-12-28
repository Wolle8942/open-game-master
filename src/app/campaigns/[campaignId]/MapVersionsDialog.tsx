"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useLocale, useT } from "@/lib/locale";
import { variantUrl } from "@/lib/image-variant-url";
import { Dialog } from "@/components/ui/Dialog";
import type { CampaignLocation } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { PanelError } from "./PanelKit";

export type MapVersion = { url: string; at: string | null };

// The maps a place has shown. Read again whenever its map changes, since the
// new one has joined them; none for a seat that may not switch (null).
export function useMapVersions(campaignId: string, locationId: string | null, shownUrl: string | undefined): MapVersion[] {
  const [read, setRead] = useState<{ locationId: string; versions: MapVersion[] } | null>(null);
  useEffect(() => {
    if (!locationId) {
      return;
    }
    let stale = false;
    fetch(`/api/campaigns/${campaignId}/locations/${locationId}/map`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { versions?: MapVersion[] } | null) => {
        if (!stale) {
          setRead({ locationId, versions: data?.versions ?? [] });
        }
      })
      // The button stays away; the next map asks again.
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [campaignId, locationId, shownUrl]);
  return read && read.locationId === locationId ? read.versions : [];
}

// Puts one of them back in front of the table. Nothing is painted or lost by
// it, so a pick asks no question; the panel updates through
// location_map_ready, as after a redraw.
export function MapVersionsDialog({
  campaignId,
  place,
  versions,
  onClose,
}: {
  campaignId: string;
  place: CampaignLocation;
  versions: MapVersion[];
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function show(url: string) {
    if (url === place.mapImage?.url) {
      onClose();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/campaigns/${campaignId}/locations/${place.id}/map`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: url }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? t("Could not set the map."));
        return;
      }
      onClose();
    } catch {
      setError(t("Could not reach the server.", { context: "table.ask.unreachable" }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} title={t("Maps of {name}", { name: place.name })} width="w-[min(94vw,56rem)]">
      <p className="mb-3 text-xs leading-5 text-stone-400">
        {t("Pick the map everyone sees. The others stay here, so you can switch back at any time.")}
      </p>
      {error ? <PanelError className="reveal mb-2">{error}</PanelError> : null}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="map-versions">
        {versions.map((version, index) => {
          const current = version.url === place.mapImage?.url;
          const when = version.at ? new Date(version.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : t("Map {n}", { n: versions.length - index });
          return (
            <li key={version.url}>
              <button
                type="button"
                aria-pressed={current}
                disabled={busy}
                onClick={() => void show(version.url)}
                className={cn(
                  "block w-full overflow-hidden rounded-lg border text-left motion-press focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-60",
                  current ? "border-amber-500/70 bg-amber-400/10" : "border-stone-700/60 hover:border-amber-500/40",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={variantUrl(version.url, 1024)} alt="" loading="lazy" decoding="async" className="aspect-[3/2] w-full bg-stone-900 object-contain" />
                <span className="flex min-h-10 items-center justify-between gap-2 px-2 py-1.5 text-xs text-stone-300">
                  {when}
                  {current ? <span className="rounded-full border border-amber-500/50 px-1.5 py-0.5 text-[10px] text-amber-200">{t("Shown now")}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
