"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/locale";

// "Official content only", the filter every picker of a character's options
// draws where its list holds another publisher's rows (src/lib/content/
// official-logic.ts says which those are). One choice for all of them, kept
// on this device: a player who asks for it at a spell means the subclasses
// and feats too, and is not asked again at the next level. It starts off, so
// nobody misses a book their table plays without having hidden it.
//
// localStorage can be missing or refused (a private window, an app shell
// that blocks it); the choice then lasts as long as the page.

const KEY = "odm:official-only";
const EVENT = "odm-official-only";

let fallback = false;

function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function read(): boolean {
  try {
    const stored = window.localStorage.getItem(KEY);
    return stored === null ? fallback : stored === "1";
  } catch {
    return fallback;
  }
}

function write(on: boolean) {
  fallback = on;
  try {
    window.localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // Storage can be denied; the choice then lasts as long as the page.
  }
  window.dispatchEvent(new Event(EVENT));
}

// Off on the server and on the first paint, then whatever the player set.
export function useOfficialOnly(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function OfficialFilter({ className }: { className?: string }) {
  const t = useT();
  const on = useOfficialOnly();
  return (
    <label
      data-official-filter=""
      title={t("Hides other publishers' books here. What the character already has stays, and so does your homebrew.")}
      className={cn("pk-tap flex w-fit cursor-pointer items-center gap-1.5 text-xs text-stone-300 pointer-coarse:min-h-10", className)}
    >
      <input type="checkbox" checked={on} onChange={(event) => write(event.target.checked)} />
      {t("Official content only")}
    </label>
  );
}
