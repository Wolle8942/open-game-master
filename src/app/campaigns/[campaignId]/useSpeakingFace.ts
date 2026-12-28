"use client";

import { useEffect, useRef, useState } from "react";
import { faceTurnsIn, type FaceShown } from "@/app/campaigns/[campaignId]/speaking-face-logic";

// Whose face stands large beside the TV's map: the person the narration
// speaks for now, by the word of the screen that reads it aloud
// (speakingReport.ts), "" while the narrator tells.
export function useSpeakingFace(heard: { messageId: string; id: string } | null): string {
  const [shown, setShown] = useState("");
  const face = useRef<FaceShown>({ id: "", since: 0 });
  const id = heard?.id ?? "";
  useEffect(() => {
    const since = Date.now();
    let timer = 0;
    const turn = (to: string) => {
      face.current = { id: to, since: Date.now() };
      setShown(to);
    };
    const wait = faceTurnsIn(face.current, id, since, since);
    if (wait !== null) {
      timer = window.setTimeout(() => {
        const lost = face.current.id === id;
        turn(lost ? "" : id);
        if (!lost && id) {
          timer = window.setTimeout(() => turn(""), faceTurnsIn(face.current, id, since, Date.now()) ?? 0);
        }
      }, wait);
    }
    return () => window.clearTimeout(timer);
  }, [heard, id]);
  return shown;
}
