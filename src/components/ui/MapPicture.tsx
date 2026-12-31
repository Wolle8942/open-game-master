"use client";

import { useCallback, useState } from "react";
import { cn } from "@/lib/cn";
import { FRAME_ACROSS, FRAME_DOWN, mapFrame, type MapFrame } from "@/lib/scene/map-frame-logic";

export type MeasuredMap = { width: number; height: number; frame: MapFrame | null };

const measured = new Map<string, MeasuredMap>();

// The drawn part of a loaded map, measured once per address. The whole
// picture where its pixels may not be read.
export function measureMap(src: string, picture: HTMLImageElement): MeasuredMap {
  const known = measured.get(src);
  if (known) return known;
  let frame: MapFrame | null = null;
  try {
    const small = document.createElement("canvas");
    small.width = FRAME_ACROSS;
    small.height = FRAME_DOWN;
    const pen = small.getContext("2d", { willReadFrequently: true });
    if (pen) {
      pen.drawImage(picture, 0, 0, FRAME_ACROSS, FRAME_DOWN);
      frame = mapFrame(pen.getImageData(0, 0, FRAME_ACROSS, FRAME_DOWN).data);
    }
  } catch {
    // A picture from another origin: shown whole.
  }
  const found = { width: picture.naturalWidth, height: picture.naturalHeight, frame };
  measured.set(src, found);
  return found;
}

// A place's map without the blank paper kept around it for rooms to come
// (map-frame-logic.ts). Takes the room an <img> of the whole picture would,
// so nothing moves when it closes in, and stays unseen until it is measured
// rather than jump.
export function MapPicture({ src, alt, className, lazy = false }: { src: string; alt: string; className?: string; lazy?: boolean }) {
  const [seen, setSeen] = useState<{ src: string; map: MeasuredMap | null } | null>(null);
  // A picture from the cache can be there before React listens for its load.
  const arrived = useCallback(
    (picture: HTMLImageElement | null) => {
      if (picture?.complete && picture.naturalWidth) setSeen({ src, map: measureMap(src, picture) });
    },
    [src],
  );
  const now = seen?.src === src ? seen : null;
  if (now?.map?.frame) {
    const { width, height, frame } = now.map;
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className={className} role={alt ? "img" : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} data-map-frame="">
        {/* The inner one clips: the outer shows past its viewBox where its box
            has other proportions. */}
        <svg width={width} height={height} viewBox={`${frame.x * width} ${frame.y * height} ${frame.width * width} ${frame.height * height}`}>
          <image href={src} width={width} height={height} />
        </svg>
      </svg>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={src}
      ref={arrived}
      src={src}
      alt={alt}
      loading={lazy ? "lazy" : undefined}
      decoding="async"
      onLoad={(event) => arrived(event.currentTarget)}
      onError={() => setSeen({ src, map: null })}
      className={cn(className, !now && "opacity-0")}
    />
  );
}
