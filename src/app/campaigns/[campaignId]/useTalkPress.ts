"use client";

import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { releaseKeepsTake } from "@/lib/dictation";

// The composer's mic under a finger, a pen or a mouse. Held, it talks until
// let go. Tapped, it goes on listening until the next tap: a phone or an
// iPad takes up to a second to open its microphone, and a tap, or the
// system's permission question taking the finger's place, used to be over
// before that and left nothing at all.
//
// The release is listened for on the window. The button redraws while it is
// held (it spins, turns red, may be switched off as the storyteller's turn
// begins), and a release that only the button hears can be lost with it,
// leaving the microphone open.
export function useTalkPress({
  start,
  stop,
  starting,
  live,
  blocked,
}: {
  start: () => Promise<void> | void;
  stop: () => void;
  // The microphone is being opened.
  starting: boolean;
  // The take is listening.
  live: boolean;
  // No take may begin now. One already going can still be ended.
  blocked: boolean;
}) {
  const latest = useRef({ start, stop, starting });
  useEffect(() => {
    latest.current = { start, stop, starting };
  });
  const letGoRef = useRef<(() => void) | null>(null);
  useEffect(() => () => letGoRef.current?.(), []);
  // Whether the take this button began is still wanted. One let go early
  // goes on opening its microphone for a moment, and a press in that moment
  // is a new take, not the end of the old one.
  const wantedRef = useRef(false);

  function begin() {
    wantedRef.current = true;
    void start();
  }

  // Ends the take that is going, if one is.
  function ended(): boolean {
    if (!live && !(starting && wantedRef.current)) {
      return false;
    }
    wantedRef.current = false;
    stop();
    return true;
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (event.button !== 0 || letGoRef.current) {
      return;
    }
    if (ended() || blocked) {
      return;
    }
    const { pointerId } = event;
    const pressedAt = performance.now();
    const released = (up: globalThis.PointerEvent) => {
      if (up.pointerId !== pointerId) {
        return;
      }
      letGoRef.current?.();
      const kept = releaseKeepsTake({
        heldMs: performance.now() - pressedAt,
        cancelled: up.type === "pointercancel",
        starting: latest.current.starting,
      });
      if (!kept) {
        wantedRef.current = false;
        latest.current.stop();
      }
    };
    window.addEventListener("pointerup", released, true);
    window.addEventListener("pointercancel", released, true);
    letGoRef.current = () => {
      letGoRef.current = null;
      window.removeEventListener("pointerup", released, true);
      window.removeEventListener("pointercancel", released, true);
    };
    begin();
  }

  // A press from the keyboard or a screen reader has no pointer to hold.
  function onClick(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail === 0 && !ended() && !blocked) {
      begin();
    }
  }

  return { onPointerDown, onClick };
}
