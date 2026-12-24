"use client";

import { useSyncExternalStore } from "react";

// A phone or a tablet: the main pointer is a finger. The Hand lays its cards
// side by side for one (hand.css, data-finger) and holds a pressed card up
// large. The main pointer and not any of them: a laptop with a touchscreen is
// a desk with a mouse, and keeps the fan.
const FINGER_QUERY = "(pointer: coarse)";

function subscribeFinger(callback: () => void) {
  const media = window.matchMedia(FINGER_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function useFinger(): boolean {
  return useSyncExternalStore(subscribeFinger, () => window.matchMedia(FINGER_QUERY).matches, () => false);
}
