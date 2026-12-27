"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/cn";
import { haptic } from "@/lib/effects-mode";
import { variantUrl } from "@/lib/image-variant-url";
import { useT } from "@/lib/locale";
import { LightboxDialog } from "@/components/ui/ImageLightbox";
import { RepaintFace } from "./RepaintFace";

// The wait and the drift of the cards' own long press (ContextMenu.tsx).
const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;

// A speaker's face in the story log, which opens the portrait at full size:
// a click, a tap, Enter, or a finger held on it. The log draws the small
// copy the server keeps (src/lib/image-variant-url.ts), since a chronicle
// that fetched every speaker's painting took megabytes to open; the enlarged
// view asks for the original, and only once it is opened. It shows nothing
// but the picture and the name already beside the line.
export function FacePortrait({ src, name, onError, className, npcId }: {
  src: string;
  name: string;
  onError: () => void;
  className?: string;
  // Set for an NPC of the cast, whose face the table may have painted again.
  npcId?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // One dialog per line of a long log is not mounted until its face is first
  // opened; it then stays, so a share begun in it outlives its closing.
  const [used, setUsed] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);

  function show() {
    setUsed(true);
    setOpen(true);
  }

  function clearPress() {
    if (press.current) {
      window.clearTimeout(press.current.timer);
      press.current = null;
    }
  }

  useEffect(() => clearPress, []);

  function onPointerDown(event: ReactPointerEvent) {
    if (event.pointerType === "mouse") {
      return;
    }
    // A player's line opens its menu on a long press; on the face the press
    // means the portrait.
    event.stopPropagation();
    clearPress();
    const { clientX: x, clientY: y } = event;
    press.current = {
      x,
      y,
      timer: window.setTimeout(() => {
        press.current = null;
        swallowRelease();
        haptic("tap");
        show();
      }, LONG_PRESS_MS),
    };
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        data-face-portrait=""
        aria-label={t("Enlarge the portrait of {name}", { name })}
        aria-haspopup="dialog"
        className={cn("face-portrait", className)}
        onClick={show}
        onPointerDown={onPointerDown}
        onPointerMove={(event) => {
          const held = press.current;
          if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > MOVE_CANCEL_PX) {
            clearPress();
          }
        }}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onPointerLeave={clearPress}
        onContextMenu={(event) => {
          // A finger's long press raises the browser's picture menu on
          // Android; a mouse's right-click still reaches the line's menu.
          if ((event.nativeEvent as PointerEvent).pointerType === "touch" || press.current) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={variantUrl(src, 256)} alt="" draggable={false} onError={onError} />
      </button>
      {used ? <LightboxDialog src={src} alt={name} caption={name} open={open} onOpenChange={setOpen} returnFocus={button} below={npcId ? <RepaintFace npcId={npcId} src={src} /> : null} /> : null}
    </>
  );
}

// The finger that opened the portrait is still down. Some browsers send a
// click when it lifts, and the enlarged view under it by then would take that
// for a press beside the picture and close again.
function swallowRelease() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const lifted = () => {
    window.removeEventListener("pointerup", lifted, true);
    window.removeEventListener("pointercancel", lifted, true);
    // The click follows the lift at once; a later one is a new press.
    window.setTimeout(() => window.removeEventListener("click", swallow, true), 60);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerup", lifted, true);
  window.addEventListener("pointercancel", lifted, true);
}
