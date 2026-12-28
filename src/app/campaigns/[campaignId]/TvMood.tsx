"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { dimmable, startMood } from "@/app/campaigns/[campaignId]/tv-mood-canvas";
import { moodOf, type Wash } from "@/app/campaigns/[campaignId]/tv-mood-logic";
import { cn } from "@/lib/cn";
import { useLowEffects } from "@/lib/effects-mode";
import type { Scenery } from "@/lib/scene/scenery-logic";
import { skyAbove } from "@/lib/scene/sky-above";
import type { SceneState } from "@/lib/scene/state";

const WASHES: Wash[] = ["morning", "dusk", "night", "lamplit", "overcast", "snow", "ground"];

// The hour, the weather and the lights over a place's map on the TV
// (TvPlace.tsx). Stronger than SkyLayer, which has a board to keep readable,
// and unlike it this knows the picture it lies on: no rain under a roof, and
// the painted flames light their surroundings. Laid over the picture alone,
// not the bars beside it.
export function TvMood({ src, scene, kind, scenery }: { src: string; scene: SceneState | null; kind: string | null; scenery: Scenery | null }) {
  const low = useLowEffects();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const running = useRef<ReturnType<typeof startMood> | null>(null);
  const [loaded, setLoaded] = useState<{ src: string; image: HTMLImageElement; dim: number } | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const image = new Image();
    image.onload = () => setLoaded({ src, image, dim: dimmable(image) });
    image.src = src;
    return () => {
      image.onload = null;
    };
  }, [src]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watcher = new ResizeObserver(([entry]) => setRoom({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) }));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  // Nothing is drawn while a new place's picture is on its way.
  const picture = loaded?.src === src ? loaded.image : null;
  // Where object-contain puts it.
  const across = picture ? Math.min(room.width, (room.height * picture.naturalWidth) / picture.naturalHeight) : 0;
  const down = picture ? (across * picture.naturalHeight) / picture.naturalWidth : 0;
  const mood = useMemo(() => moodOf(scene, kind, skyAbove(kind, scenery?.inside)), [scene, kind, scenery]);
  const shown = useMemo(() => ({ mood, scenery }), [mood, scenery]);
  const newest = useRef(shown);

  useEffect(() => {
    newest.current = shown;
    running.current?.show(shown);
  }, [shown]);
  useEffect(() => {
    if (!canvas.current || !picture || across < 1) return;
    const drawn = startMood(canvas.current, picture, across, low);
    running.current = drawn;
    drawn.show(newest.current);
    return () => {
      drawn.stop();
      running.current = null;
    };
  }, [picture, across, low]);

  return (
    <div ref={box} className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden data-tv-mood={mood.falling ?? "dry"}>
      {picture ? (
        <div className="tv-mood relative shrink-0 overflow-hidden" style={{ width: across, height: down, "--tv-dim": loaded?.dim } as CSSProperties}>
          {WASHES.map((wash) => (
            <div key={wash} className={cn("tv-wash", `tv-wash-${wash}`, mood.washes.includes(wash) && "tv-wash-on")} />
          ))}
          <div className="tv-wash tv-wash-edge tv-wash-on" />
          <canvas ref={canvas} className="absolute inset-0 size-full" />
          {mood.falling === "storm" && !low ? <div className="storm-flash absolute inset-0 bg-white" /> : null}
        </div>
      ) : null}
    </div>
  );
}
