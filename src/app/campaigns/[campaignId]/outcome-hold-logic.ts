// The end of a fight waits for the story to tell it.
//
// The server settles the last blow at once: the foe falls, the fight closes,
// experience and the summary card go out, the music stops. All of it reached
// the table before the narrator had said a word about it, so the screen gave
// the ending away. This holds those events back on each screen from the
// moment the fight is decided until the passage that tells it has been read:
// to the end of its audio where the table has a voice, else until its text
// lands. What the server knows does not change, only when a screen shows it.
//
// It must never strand a table, so every wait has a limit, and anything the
// table has to act on (a roll, a fight that goes on, a halted turn) ends it.
//
// Pure: timers and the clock's units come from outside, so
// scripts/test-outcome-hold.mjs can walk it.

import { isHaltedTurnNotice } from "@/lib/campaign-types";

// Nobody is narrating as the fight ends: how long until it shows anyway.
export const NARRATOR_GRACE_MS = 8_000;
// The narrator is at work: the longest a passage is waited for.
export const PASSAGE_MAX_MS = 300_000;
// The passage landed: how long until the server says it is being voiced.
export const VOICE_ASKED_MS = 4_000;
// It is being voiced: how long until there is something to hear.
export const VOICE_READY_MS = 90_000;
// There is something to hear: how long until a screen says it plays it.
export const LISTENER_MS = 10_000;

// The longest a passage is listened to: slow speech, and time for the
// passages queued ahead of it.
export function listenMaxMs(length: number): number {
  return 90_000 + length * 110;
}

// The events that give the ending away, or follow from it.
const TELLING: ReadonlySet<string> = new Set([
  "encounter_updated",
  "encounter_summary",
  "floor_changed",
  "battle_map_updated",
  "fx",
  "ambience_changed",
  "ambience_sting",
  "title_card",
  "sheet_updated",
  "sheet_deleted",
  "sheet_audit",
  "level_up_available",
  "character_event",
  "turn_changed",
  "item_proposal_added",
  "party_updated",
  "coins",
  "quests_updated",
  "cast_updated",
  "location_updated",
  "location_map_ready",
  "chapter_closed",
]);

type FightLike = {
  status: string;
  enemies: ReadonlyArray<{ id: string; status: string; knockedOut?: boolean }>;
  order?: ReadonlyArray<{ kind: string; id: string }>;
  sides?: Record<string, string>;
};

// Whether anybody still fights the party, as this screen sees the fight: a
// creature the party turned does not, a character who turned on it does.
export function foesStand(fight: FightLike | null | undefined): boolean {
  if (!fight || fight.status !== "active") {
    return false;
  }
  return (
    fight.enemies.some((enemy) => enemy.status === "alive" && !enemy.knockedOut && fight.sides?.[enemy.id] !== "party") ||
    (fight.order ?? []).some((entry) => entry.kind === "pc" && fight.sides?.[entry.id] === "foe")
  );
}

// How far a passage's voice has got on its way to the table.
type Voice = "none" | "coming" | "ready" | "heard" | "over";
type Passage = { id: string; length: number; voice: Voice; here: boolean };
type Held = { seq: number | null; type: string; messageId?: string; run: () => void };

export type OutcomeTable = {
  // An AI narrates and the table plays for real: where a person runs the
  // fight, they end it when they mean to.
  narrated: boolean;
  voiced: boolean;
};

export type OutcomeHoldDeps = {
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  // Tells the other screens this one plays a passage, or is done with it.
  report: (messageId: string, state: "playing" | "done") => void;
};

const BUSY: ReadonlySet<string> = new Set(["thinking", "rolling", "narrating"]);

export function createOutcomeHold({ setTimer, clearTimer, report }: OutcomeHoldDeps) {
  let table: OutcomeTable = { narrated: false, voiced: false };
  let holding = false;
  let queue: Held[] = [];
  let standing = false;
  let busy = false;
  let paused = false;
  // The last DM passage that landed, and whether it is the one that tells
  // the ending being held.
  let passage: Passage | null = null;
  let told = false;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const release = () => {
    if (!holding) {
      return;
    }
    holding = false;
    told = false;
    stopTimer();
    const due = queue;
    queue = [];
    for (const entry of due) {
      // The blow's flash belongs to the moment it landed.
      if (entry.type !== "fx") {
        try {
          entry.run();
        } catch {
          // One that cannot be applied does not take the rest with it.
        }
      }
    }
  };

  // The wait the hold is in now, with its limit.
  const wait = () => {
    stopTimer();
    if (!holding || paused) {
      return;
    }
    let ms = busy ? PASSAGE_MAX_MS : NARRATOR_GRACE_MS;
    if (told && passage) {
      if (!table.voiced || passage.voice === "over") {
        release();
        return;
      }
      ms = { none: VOICE_ASKED_MS, coming: VOICE_READY_MS, ready: LISTENER_MS, heard: listenMaxMs(passage.length) }[passage.voice];
    }
    timer = setTimer(() => {
      timer = null;
      release();
    }, ms);
  };

  const begin = () => {
    if (holding || !table.narrated) {
      return;
    }
    holding = true;
    // An ending settled just after its passage landed is told by that one,
    // while it is still being voiced.
    told = !busy && table.voiced && passage !== null && passage.voice !== "none" && passage.voice !== "over";
    if (told && passage?.here) {
      report(passage.id, "playing");
    }
    wait();
  };

  // The voice only moves forward: the finished file (tts_ready) arrives while
  // its live stream is already being heard.
  const voiceAt = (messageId: string, voice: Voice) => {
    const order: Voice[] = ["none", "coming", "ready", "heard", "over"];
    if (passage?.id === messageId && order.indexOf(voice) > order.indexOf(passage.voice)) {
      passage.voice = voice;
      if (told) {
        wait();
      }
    }
  };

  const setBusy = (next: boolean) => {
    if (busy !== next) {
      busy = next;
      if (holding && !told) {
        wait();
      }
    }
  };

  // What an event says about the wait itself.
  const read = (type: string, payload: Record<string, unknown>) => {
    switch (type) {
      case "dm_status":
        if (payload.state === "awaiting_rolls") {
          busy = false;
          release();
        } else {
          setBusy(BUSY.has(String(payload.state)));
        }
        return;
      case "dm_delta":
        setBusy(true);
        return;
      case "message_added": {
        const message = payload.message as { id: string; authorType: string; content?: string; dmTurnId?: string | null } | undefined;
        if (message && isHaltedTurnNotice(message as Parameters<typeof isHaltedTurnNotice>[0])) {
          busy = false;
          release();
        } else if (message?.authorType === "dm") {
          busy = false;
          // A passage voiced after the one that tells the ending (a
          // creature's own line) does not start the wait over.
          if (!told) {
            passage = { id: message.id, length: message.content?.length ?? 0, voice: "none", here: false };
            told = holding;
            wait();
          }
        } else if (payload.fightOver === true) {
          begin();
        }
        return;
      }
      case "media_status":
        if (payload.kind === "tts") {
          voiceAt(String(payload.targetId ?? ""), payload.state === "failed" || payload.state === "skipped" ? "over" : "coming");
        }
        return;
      case "tts_stream":
      case "tts_ready":
        voiceAt(String(payload.messageId ?? ""), payload.heard === true ? "over" : "ready");
        return;
      case "narration_heard":
        // A screen that plays it itself goes by its own ears.
        if (!passage?.here) {
          voiceAt(String(payload.messageId ?? ""), payload.state === "done" ? "over" : "heard");
        }
        return;
      case "table_paused":
      case "table_resumed":
        paused = type === "table_paused";
        wait();
        return;
      case "encounter_updated": {
        const fight = (payload.encounter as FightLike | null | undefined) ?? null;
        if (foesStand(fight)) {
          standing = true;
          release();
        } else {
          const decided = standing;
          standing = false;
          if (payload.calledOff === true) {
            release();
          } else if (decided) {
            begin();
          }
        }
        return;
      }
      case "floor_changed": {
        // The initiative moved on: somebody this screen cannot see still
        // fights, so there is no ending to keep.
        const floor = payload.floor as { mode?: string; next?: { mode?: string } } | undefined;
        if (floor?.mode === "initiative" || (floor?.mode === "hold" && floor.next?.mode === "initiative")) {
          release();
        }
        return;
      }
    }
  };

  const messageOf = (payload: Record<string, unknown>) =>
    String((payload.message as { id?: string } | undefined)?.id ?? payload.messageId ?? "");

  const tells = (type: string, payload: Record<string, unknown>) =>
    TELLING.has(type) ||
    // What changes a line that is itself kept (its translation).
    queue.some((entry) => entry.messageId !== undefined && entry.messageId === messageOf(payload)) ||
    // The engine's own lines ("The fight is over"), not what people say.
    (type === "message_added" && (payload.message as { authorType?: string } | undefined)?.authorType === "system");

  return {
    // Hands an event over: runs it now, or keeps it for the end of the wait.
    offer(type: string, seq: number | null, payload: Record<string, unknown>, run: () => void) {
      read(type, payload);
      if (holding && tells(type, payload)) {
        queue.push({ seq, type, ...(type === "message_added" ? { messageId: messageOf(payload) } : {}), run });
      } else {
        run();
      }
    },
    // The same for a view this seat fetched. The answer can overtake the
    // event that says why it changed, so it may be what begins the wait.
    offerFight(fight: FightLike | null, run: () => void) {
      if (foesStand(fight)) {
        standing = true;
      } else if (standing) {
        standing = false;
        begin();
      }
      if (holding) {
        queue.push({ seq: null, type: "fight", run });
      } else {
        run();
      }
    },
    offerBoard(up: boolean, run: () => void) {
      if (!up && standing) {
        standing = false;
        begin();
      }
      if (holding) {
        queue.push({ seq: null, type: "board", run });
      } else {
        run();
      }
    },
    // A snapshot is the whole table as it stands: nothing is left to keep but
    // what happened after it was taken.
    snapshot(next: OutcomeTable & { fight: FightLike | null; dmStatus: string; lastSeq: number; paused: boolean }) {
      table = { narrated: next.narrated, voiced: next.voiced };
      standing = foesStand(next.fight);
      busy = BUSY.has(next.dmStatus);
      paused = next.paused;
      queue = queue.filter((entry) => entry.seq !== null && entry.seq > next.lastSeq);
      release();
    },
    // This screen's own player took up a passage, or is through with it.
    playing(messageId: string) {
      if (passage?.id === messageId) {
        passage.here = true;
        if (told) {
          report(messageId, "playing");
        }
      }
      voiceAt(messageId, "heard");
    },
    done(messageId: string) {
      if (passage?.id === messageId && passage.here) {
        passage.here = false;
        if (told) {
          report(messageId, "done");
        }
        voiceAt(messageId, "over");
      }
    },
    release,
    // The page is leaving the table.
    drop() {
      holding = false;
      told = false;
      queue = [];
      passage = null;
      standing = false;
      stopTimer();
    },
    get holding() {
      return holding;
    },
  };
}

export type OutcomeHold = ReturnType<typeof createOutcomeHold>;
